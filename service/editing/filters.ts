import { isRecord, textOf, truncate } from '../jira/rules.ts';
import { EDIT_ROUTES, type EditFilter, type EditFiltersData } from '../../src/shared/edit-contract.ts';
import type { EditingContext } from './context.ts';
import { EditingError, type EditHandler } from './types.ts';

export const createFilterHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, readToken, parseServer } = ctx;

  const filters = async (input: unknown): Promise<EditFiltersData> => {
    const server = parseServer(input);
    const token = await readToken(server);
    let payload: unknown;
    try {
      payload = await api(server, token, 'GET', '/rest/api/2/filter/favourite');
    } catch (error) {
      if (!(error instanceof EditingError) || error.status !== 404) throw error;
      payload = await api(server, token, 'GET', '/rest/api/2/filter/my');
    }
    const values = Array.isArray(payload)
      ? payload
      : isRecord(payload) && Array.isArray(payload.values)
        ? payload.values
        : [];
    const list: EditFilter[] = [];
    const seen = new Set<string>();
    for (const value of values.filter(isRecord)) {
      const rawId = typeof value.id === 'number' ? String(value.id) : textOf(value.id);
      const name = textOf(value.name)?.trim() ?? '';
      const id = rawId?.trim() ?? '';
      if (!/^\d+$/.test(id) || name === '' || seen.has(id)) continue;
      seen.add(id);
      const jql = textOf(value.jql)?.trim() ?? null;
      list.push({ id: truncate(id, 64), name: truncate(name, 256), jql: jql ? truncate(jql, 4_000) : null });
      if (list.length >= 100) break;
    }
    list.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
    return { filters: list };
  };

  return { [EDIT_ROUTES.filters]: filters };
};
