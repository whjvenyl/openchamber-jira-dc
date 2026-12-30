import { isRecord, normalizeIssueKey, normalizeProjectKey, textOf, truncate } from '../jira/rules.ts';
import {
  EDIT_ROUTES,
  type EditLabelsData,
  type EditMeData,
  type EditPeopleData,
  type EditPerson,
  type EditUser,
} from '../../src/shared/edit-contract.ts';
import { PROJECT_CACHE_TTL_MS } from './constants.ts';
import type { EditingContext } from './context.ts';
import { instanceFromIssueUrl } from './parsing.ts';
import { EditingError, type EditHandler } from './types.ts';

export const createCatalogHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, readToken, loadProjects } = ctx;
  const peopleCache = new Map<string, { people: EditPerson[]; expiresAt: number }>();
  const labelCache = new Map<string, { labels: string[]; expiresAt: number }>();
  const meCache = new Map<string, { user: EditUser; expiresAt: number }>();

  const projects = async (input: unknown) => {
    const issueUrl = isRecord(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    const token = await readToken();
    return { projects: await loadProjects(server, token) };
  };

  const people = async (input: unknown): Promise<EditPeopleData> => {
    const issueUrl = isRecord(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    const projectKey = isRecord(input) ? normalizeProjectKey(input.project) : null;
    const query = isRecord(input) && typeof input.query === 'string' ? input.query.trim().slice(0, 128) : '';
    const cacheKey = `${server}\0${projectKey ?? '*'}\0${query.toLowerCase()}`;
    const cached = peopleCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { people: cached.people };
    const token = await readToken();
    const limit = query === '' ? 100 : 25;
    const maxResults = String(limit);
    const attempts: Array<{ path: string; query: Record<string, string> }> = [];
    if (query !== '') {
      if (projectKey) {
        attempts.push({ path: '/rest/api/2/user/assignable/search', query: { project: projectKey, username: query, maxResults } });
      }
      attempts.push({ path: '/rest/api/2/user/search', query: { username: query, maxResults } });
      if (!projectKey) {
        attempts.push({ path: '/rest/api/2/user/assignable/search', query: { username: query, maxResults } });
      }
      attempts.push({ path: '/rest/api/2/user/picker', query: { query, maxResults } });
    } else {
      if (projectKey) {
        attempts.push({ path: '/rest/api/2/user/assignable/search', query: { project: projectKey, maxResults } });
      }
      attempts.push({ path: '/rest/api/2/user/search', query: { username: '.', maxResults } });
      if (projectKey) {
        attempts.push({ path: '/rest/api/2/user/assignable/search', query: { username: '.', project: projectKey, maxResults } });
      }
      attempts.push({ path: '/rest/api/2/user/picker', query: { query: '.', maxResults } });
    }
    let values: unknown[] | null = null;
    let foundAny = false;
    let lastError: unknown = null;
    for (const attempt of attempts) {
      try {
        const payload = await api(server, token, 'GET', attempt.path, { query: attempt.query });
        const found = Array.isArray(payload)
          ? payload
          : isRecord(payload) && Array.isArray(payload.users)
            ? payload.users
            : null;
        if (found) {
          foundAny = true;
          values = found;
          if (found.length > 0) break;
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (!values && !foundAny) {
      throw lastError instanceof EditingError
        ? lastError
        : new EditingError('Jira did not return people for filtering.', 502, 'JIRA_MALFORMED');
    }
    const seen = new Set<string>();
    const list: EditPerson[] = [];
    for (const entry of values ?? []) {
      if (!isRecord(entry) || entry.active === false) continue;
      const username = textOf(entry.name) ?? textOf(entry.key) ?? textOf(entry.accountId) ?? '';
      const name = textOf(entry.displayName)?.trim() ?? textOf(entry.emailAddress)?.trim() ?? username;
      if (username.trim() === '') continue;
      const dedupe = username.trim().toLowerCase();
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      list.push({ username: truncate(username.trim(), 128), name: truncate(name || username.trim(), 256) });
      if (list.length >= limit) break;
    }
    list.sort((left, right) => left.name.localeCompare(right.name) || left.username.localeCompare(right.username));
    if (peopleCache.size >= 120) {
      const oldest = peopleCache.keys().next().value;
      if (oldest !== undefined) peopleCache.delete(oldest);
    }
    peopleCache.set(cacheKey, { people: list, expiresAt: Date.now() + (query === '' ? PROJECT_CACHE_TTL_MS : 60_000) });
    return { people: list };
  };

  const labels = async (input: unknown): Promise<EditLabelsData> => {
    const issueUrl = isRecord(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    const query = isRecord(input) && typeof input.query === 'string' ? input.query.trim().slice(0, 128) : '';
    const key = isRecord(input) ? normalizeIssueKey(input.identifier) : null;
    const cacheKey = `${server}\0${query.toLowerCase()}`;
    const cached = labelCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { labels: cached.labels };
    const token = await readToken();
    const attempts: Array<{ path: string; query?: Record<string, string> }> = [];
    if (key) {
      try {
        const meta = await api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}/editmeta`);
        const fields = isRecord(meta) && isRecord(meta.fields) ? meta.fields : {};
        const field = isRecord(fields.labels) ? fields.labels : null;
        const auto = field ? textOf(field.autoCompleteUrl) : null;
        if (auto) {
          const filled = auto.replace('{query}', encodeURIComponent(query));
          const withQuery = filled.includes('?')
            ? filled
            : (query === '' ? filled : `${filled}${filled.endsWith('?') ? '' : '?'}query=${encodeURIComponent(query)}`);
          const resolved = new URL(withQuery, server.endsWith('/') ? server : `${server}/`);
          const serverUrl = new URL(server);
          if (resolved.origin === serverUrl.origin) {
            const basePath = serverUrl.pathname.replace(/\/+$/, '');
            let path = resolved.pathname + resolved.search;
            if (basePath !== '' && path.startsWith(`${basePath}/`)) path = path.slice(basePath.length);
            attempts.push({ path });
          }
        }
      } catch {
        // Fall back to the label endpoint below.
      }
    }
    attempts.push({ path: '/rest/api/2/label', query: query === '' ? {} : { query } });
    attempts.push({ path: '/rest/api/2/label' });
    let values: unknown[] | null = null;
    let foundAny = false;
    let lastError: unknown = null;
    for (const attempt of attempts) {
      try {
        const payload = await api(server, token, 'GET', attempt.path, attempt.query ? { query: attempt.query } : {});
        const found = Array.isArray(payload)
          ? payload
          : isRecord(payload) && Array.isArray(payload.values)
            ? payload.values
            : isRecord(payload) && Array.isArray(payload.labels)
              ? payload.labels
              : null;
        if (found) {
          foundAny = true;
          values = found;
          if (found.length > 0) break;
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (!values && !foundAny) {
      throw lastError instanceof EditingError
        ? lastError
        : new EditingError('Jira did not return label suggestions.', 502, 'JIRA_MALFORMED');
    }
    const seen = new Set<string>();
    const list: string[] = [];
    for (const entry of values ?? []) {
      const raw = typeof entry === 'string'
        ? entry
        : isRecord(entry)
          ? textOf(entry.label) ?? textOf(entry.name) ?? textOf(entry.value) ?? ''
          : '';
      const label = raw.trim();
      if (label === '') continue;
      const dedupe = label.toLowerCase();
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      list.push(truncate(label, 255));
      if (list.length >= 200) break;
    }
    list.sort((left, right) => left.localeCompare(right));
    if (labelCache.size >= 120) {
      const oldest = labelCache.keys().next().value;
      if (oldest !== undefined) labelCache.delete(oldest);
    }
    labelCache.set(cacheKey, { labels: list, expiresAt: Date.now() + (query === '' ? PROJECT_CACHE_TTL_MS : 60_000) });
    return { labels: list };
  };

  const me = async (input: unknown): Promise<EditMeData> => {
    const issueUrl = isRecord(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    const cached = meCache.get(server);
    if (cached && cached.expiresAt > Date.now()) return { user: cached.user };
    const token = await readToken();
    const payload = await api(server, token, 'GET', '/rest/api/2/myself');
    if (!isRecord(payload)) throw new EditingError('Jira answered an invalid user record.', 502, 'JIRA_MALFORMED');
    const username = (textOf(payload.name) ?? textOf(payload.key) ?? textOf(payload.accountId) ?? '').trim();
    if (username === '') throw new EditingError('Jira answered a user without a username.', 502, 'JIRA_MALFORMED');
    const name = (textOf(payload.displayName)?.trim() ?? textOf(payload.emailAddress)?.trim() ?? username) || username;
    const user: EditUser = { username: truncate(username, 128), name: truncate(name, 256) };
    meCache.set(server, { user, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return { user };
  };

  return {
    [EDIT_ROUTES.projects]: projects,
    [EDIT_ROUTES.people]: people,
    [EDIT_ROUTES.labels]: labels,
    [EDIT_ROUTES.me]: me,
  };
};
