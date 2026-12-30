import { explainFieldErrors, isCustomFieldId } from '../jira/fields.ts';
import { isRecord, mapStatusCategory, textOf, truncate } from '../jira/rules.ts';
import {
  EDIT_ROUTES,
  type EditTransition,
  type EditTransitionResult,
  type EditTransitionsData,
} from '../../src/shared/edit-contract.ts';
import type { EditingContext } from './context.ts';
import { EditingError, type EditHandler } from './types.ts';

export const createWorkflowHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, parseTarget, readToken, loadFieldCatalog } = ctx;

  const transitions = async (input: unknown): Promise<EditTransitionsData> => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const payload = await api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, {
      query: { expand: 'transitions.fields' },
    });
    const raw = isRecord(payload) && Array.isArray(payload.transitions) ? payload.transitions : [];
    const seen = new Set<string>();
    const list: EditTransition[] = [];
    for (const entry of raw) {
      if (!isRecord(entry)) continue;
      const id = entry.id === undefined || entry.id === null ? '' : String(entry.id).trim();
      if (!/^\d+$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      const to = isRecord(entry.to) ? entry.to : null;
      const toId = to && (textOf(to.id) ?? (to.id === undefined || to.id === null ? null : String(to.id)));
      const toName = (to ? textOf(to.name) : null) ?? textOf(entry.name) ?? id;
      const name = textOf(entry.name) ?? toName;
      list.push({
        id,
        name: truncate(name, 256),
        toId: toId ? truncate(toId, 128) : null,
        toName: truncate(toName, 256),
        toCategory: to ? mapStatusCategory(to.statusCategory) : null,
      });
      if (list.length >= 100) break;
    }
    return { identifier: key, transitions: list };
  };

  const transition = async (input: unknown): Promise<EditTransitionResult> => {
    const { key, server } = parseTarget(input);
    const rawId = isRecord(input) ? input.transitionId : null;
    const transitionId = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
    if (!/^\d+$/.test(transitionId)) throw new EditingError('A valid transition id is required.', 400, 'INVALID');
    const token = await readToken(server);
    const catalog = await loadFieldCatalog(server, token);
    try {
      await api(server, token, 'POST', `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, {
        body: { transition: { id: transitionId } },
      });
    } catch (error) {
      if (error instanceof EditingError && error.code === 'JIRA_REJECTED') {
        const detail = error.message.replace(/^Jira answered \d+: /, '');
        const customIds = error.fields.filter(isCustomFieldId);
        const explained = customIds.length > 0 && catalog.names.size > 0
          ? explainFieldErrors(detail, customIds, catalog.names)
          : detail;
        throw new EditingError(`Jira rejected the transition: ${explained}`, error.status, error.code);
      }
      throw error;
    }
    return { identifier: key, transitioned: true };
  };

  return {
    [EDIT_ROUTES.transitions]: transitions,
    [EDIT_ROUTES.transition]: transition,
  };
};
