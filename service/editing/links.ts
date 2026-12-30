import { isRecord, mapStatusCategory, normalizeIssueKey, textOf, truncate } from '../jira/rules.ts';
import { EDIT_ROUTES, type EditIssueLink, type EditLinksData } from '../../src/shared/edit-contract.ts';
import type { EditingContext } from './context.ts';
import type { EditHandler } from './types.ts';

export const createLinkHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, readToken, parseTarget } = ctx;

  const links = async (input: unknown): Promise<EditLinksData> => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const payload = await api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}`, {
      query: { fields: 'issuelinks' },
    });
    const fields = isRecord(payload) && isRecord(payload.fields) ? payload.fields : {};
    const rawLinks = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
    const base = server.replace(/\/+$/, '');
    const list: EditIssueLink[] = [];
    for (const raw of rawLinks) {
      if (!isRecord(raw)) continue;
      const rawId = raw.id === undefined || raw.id === null ? '' : String(raw.id).trim();
      if (rawId === '') continue;
      const type = isRecord(raw.type) ? raw.type : {};
      const typeName = textOf(type.name)?.trim() ?? 'Link';
      const inward = isRecord(raw.inwardIssue) ? raw.inwardIssue : null;
      const outward = isRecord(raw.outwardIssue) ? raw.outwardIssue : null;
      const linked = outward ?? inward;
      const direction: 'inward' | 'outward' = outward ? 'outward' : 'inward';
      if (!linked) continue;
      const issueKey = normalizeIssueKey(linked.key);
      if (!issueKey) continue;
      const linkedFields = isRecord(linked.fields) ? linked.fields : {};
      const stateRaw = isRecord(linkedFields.status) ? linkedFields.status : null;
      const stateName = stateRaw ? textOf(stateRaw.name) : null;
      const state = stateName
        ? { name: truncate(stateName, 256), category: stateRaw ? mapStatusCategory(stateRaw.statusCategory) : null }
        : null;
      const title = textOf(linkedFields.summary)?.trim() ?? issueKey;
      const priorityName = isRecord(linkedFields.priority) ? textOf(linkedFields.priority.name) : null;
      const relation = textOf(direction === 'outward' ? type.outward : type.inward)?.trim()
        ?? (direction === 'outward' ? typeName : `is ${typeName.toLowerCase()} by`);
      list.push({
        id: truncate(rawId, 64),
        type: truncate(typeName, 128),
        relation: truncate(relation, 256),
        direction,
        issue: {
          identifier: issueKey,
          title: truncate(title, 1_024),
          url: `${base}/browse/${encodeURIComponent(issueKey)}`,
          state,
          priority: priorityName ? truncate(priorityName, 128) : null,
        },
      });
      if (list.length >= 100) break;
    }
    return { identifier: key, links: list };
  };

  return { [EDIT_ROUTES.links]: links };
};

