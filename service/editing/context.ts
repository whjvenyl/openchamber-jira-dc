import { jiraFieldNames, parseSiteFieldIds, type SiteFieldIds } from '../jira/fields.ts';
import { isRecord, normalizeIssueKey, normalizeProjectKey, textOf, truncate } from '../jira/rules.ts';
import type { EditProject } from '../../src/shared/edit-contract.ts';
import { FIELD_CACHE_TTL_MS, PROJECT_CACHE_TTL_MS, TOKEN_SETTING } from './constants.ts';
import { instanceFromIssueUrl, parseFailure, parseJson } from './parsing.ts';
import { defaultBinaryRequester, defaultRequester } from './transport.ts';
import { EditingError, type JiraBinaryRequester, type JiraJsonRequester } from './types.ts';

export type JiraEditingOptions = {
  readSettings: () => Promise<Record<string, string>>;
  request?: JiraJsonRequester;
  binaryRequest?: JiraBinaryRequester;
};

export type EditingContext = {
  readonly request: JiraJsonRequester;
  readonly binaryRequest: JiraBinaryRequester;
  readToken: () => Promise<string>;
  loadFieldCatalog: (server: string, token: string) => Promise<{ ids: SiteFieldIds; names: Map<string, string> }>;
  api: (
    server: string,
    token: string,
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    options?: { query?: Record<string, string>; body?: unknown },
  ) => Promise<unknown>;
  parseTarget: (input: unknown) => { key: string; server: string };
  loadProjects: (server: string, token: string) => Promise<EditProject[]>;
};

export const createEditingContext = ({ readSettings, request = defaultRequester, binaryRequest = defaultBinaryRequester }: JiraEditingOptions): EditingContext => {
  const fieldCache = new Map<string, { ids: SiteFieldIds; names: Map<string, string>; expiresAt: number }>();
  const projectCache = new Map<string, { projects: EditProject[]; expiresAt: number }>();

  const readToken = async (): Promise<string> => {
    let settings: Record<string, string> = {};
    try {
      settings = await readSettings();
    } catch {
      settings = {};
    }
    const token = typeof settings[TOKEN_SETTING] === 'string' ? settings[TOKEN_SETTING].trim() : '';
    if (token === '') {
      throw new EditingError(
        'Add a Jira personal access token under Settings → Extensions → Jira Data Center → Personal access token for editing to edit issues from the panel.',
        400,
        'EDIT_TOKEN_MISSING',
      );
    }
    return token;
  };

  const loadFieldCatalog = async (server: string, token: string): Promise<{ ids: SiteFieldIds; names: Map<string, string> }> => {
    const cached = fieldCache.get(server);
    if (cached && cached.expiresAt > Date.now()) return { ids: cached.ids, names: cached.names };
    try {
      const response = await request('GET', `${server}/rest/api/2/field`, {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
      });
      if (response.status === 200) {
        const payload = parseJson(response.body);
        const entry = {
          ids: parseSiteFieldIds(payload),
          names: jiraFieldNames(payload),
          expiresAt: Date.now() + FIELD_CACHE_TTL_MS,
        };
        fieldCache.set(server, entry);
        return { ids: entry.ids, names: entry.names };
      }
    } catch {
      // Editing still works without custom fields; names fall back to raw ids.
    }
    const empty = { ids: { sprint: null, storyPoints: null, epicLink: null, epicName: null }, names: new Map<string, string>() };
    return empty;
  };

  const api = async (
    server: string,
    token: string,
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    options: { query?: Record<string, string>; body?: unknown } = {},
  ): Promise<unknown> => {
    const query = options.query ? `?${new URLSearchParams(options.query).toString()}` : '';
    const url = `${server.replace(/\/+$/, '')}${path}${query}`;
    const headers: Record<string, string> = {
      accept: 'application/json',
      authorization: `Bearer ${token}`,
    };
    let payload: string | undefined;
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(options.body);
    }
    const response = await request(method, url, headers, payload);
    if (response.status === 401 || response.status === 403) {
      const failure = parseFailure(response.body);
      const detail = failure.message.trim() === '' ? '' : ` ${failure.message.trim()}`;
      throw new EditingError(
        `Jira refused the editing token (${response.status}). Check or replace the Personal access token for editing in Settings → Extensions → Jira Data Center.${detail}`,
        response.status,
        'EDIT_AUTH_FAILED',
      );
    }
    if (response.status < 200 || response.status >= 300) {
      const failure = parseFailure(response.body);
      throw new EditingError(`Jira answered ${response.status}: ${failure.message}`, response.status, 'JIRA_REJECTED', failure.fields);
    }
    return parseJson(response.body);
  };

  const parseTarget = (input: unknown): { key: string; server: string } => {
    if (!isRecord(input)) throw new EditingError('Invalid edit request.', 400, 'BAD_REQUEST');
    const key = normalizeIssueKey(input.identifier);
    if (!key) throw new EditingError('A valid Jira issue key is required.', 400, 'INVALID');
    const server = instanceFromIssueUrl(input.issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    return { key, server };
  };

  const loadProjects = async (server: string, token: string): Promise<EditProject[]> => {
    const cached = projectCache.get(server);
    if (cached && cached.expiresAt > Date.now()) return cached.projects;
    const payload = await api(server, token, 'GET', '/rest/api/2/project');
    const values = Array.isArray(payload)
      ? payload
      : isRecord(payload) && Array.isArray(payload.values)
        ? payload.values
        : null;
    if (!values) throw new EditingError('Jira answered an invalid project list.', 502, 'JIRA_MALFORMED');
    const seen = new Set<string>();
    const list: EditProject[] = [];
    for (const entry of values) {
      if (!isRecord(entry)) continue;
      const key = normalizeProjectKey(entry.key);
      const name = textOf(entry.name)?.trim() ?? '';
      if (!key || name === '' || seen.has(key)) continue;
      seen.add(key);
      list.push({ key, name: truncate(name, 256) });
      if (list.length >= 500) break;
    }
    list.sort((left, right) => left.key.localeCompare(right.key));
    projectCache.set(server, { projects: list, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return list;
  };

  return { request, binaryRequest, readToken, loadFieldCatalog, api, parseTarget, loadProjects };
};
