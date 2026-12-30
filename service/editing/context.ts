import { AsyncLocalStorage } from 'node:async_hooks';

import { jiraFieldNames, parseSiteFieldIds, type SiteFieldIds } from '../jira/fields.ts';
import { isRecord, normalizeIssueKey, normalizeProjectKey, textOf, truncate } from '../jira/rules.ts';
import type { EditProject } from '../../src/shared/edit-contract.ts';
import { rememberCapped } from './cache.ts';
import { FIELD_CACHE_TTL_MS, PROJECT_CACHE_TTL_MS, TOKENS_SETTING, TOKEN_SETTING } from './constants.ts';
import { instanceFromIssueUrl, parseFailure, parseJson } from './parsing.ts';
import { defaultBinaryRequester, defaultRequester, defaultUploadRequester } from './transport.ts';
import { EditingError, type JiraBinaryRequester, type JiraJsonRequester, type JiraUploadRequester } from './types.ts';

export type JiraEditingOptions = {
  readSettings: () => Promise<Record<string, string>>;
  request?: JiraJsonRequester;
  binaryRequest?: JiraBinaryRequester;
  uploadRequest?: JiraUploadRequester;
  /** Remember a Jira server origin for the mentions service. */
  rememberServer?: (server: string) => void;
  /** Overall route deadline override; defaults to 18 seconds, under the host's 20 second limit. */
  timeoutMs?: number;
};

export type EditingContext = {
  readonly request: JiraJsonRequester;
  readonly binaryRequest: JiraBinaryRequester;
  readonly uploadRequest: JiraUploadRequester;
  readonly runWithDeadline: <T>(timeoutMs: number, work: () => Promise<T>) => Promise<T>;
  readToken: (server?: string) => Promise<string>;
  loadFieldCatalog: (server: string, token: string) => Promise<{ ids: SiteFieldIds; names: Map<string, string> }>;
  api: (
    server: string,
    token: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    options?: { query?: Record<string, string>; body?: unknown },
  ) => Promise<unknown>;
  parseTarget: (input: unknown) => { key: string; server: string };
  parseServer: (input: unknown) => string;
  loadProjects: (server: string, token: string) => Promise<EditProject[]>;
};

const normalizeServer = (value: string): string => {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return '';
  }
};

const perServerToken = (raw: unknown, server: string): string => {
  if (typeof raw !== 'string' || raw.trim() === '' || raw.length > 100_000 || server === '') return '';
  const wanted = normalizeServer(server);
  if (wanted === '') return '';
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return '';
    let checked = 0;
    for (const [key, value] of Object.entries(parsed)) {
      checked += 1;
      if (checked > 100) break;
      if (typeof value !== 'string' || value.trim() === '') continue;
      if (normalizeServer(key) === wanted) return value.trim();
    }
  } catch {
    // Ignore malformed per-server maps and fall back to the single token.
  }
  return '';
};

export const createEditingContext = ({
  readSettings,
  request: requestImpl = defaultRequester,
  binaryRequest: binaryImpl = defaultBinaryRequester,
  uploadRequest: uploadImpl = defaultUploadRequester,
  rememberServer,
}: JiraEditingOptions): EditingContext => {
  const deadlines = new AsyncLocalStorage<number>();
  const fieldCache = new Map<string, { ids: SiteFieldIds; names: Map<string, string>; expiresAt: number }>();
  const projectCache = new Map<string, { projects: EditProject[]; expiresAt: number }>();

  const remainingTimeout = (): number | undefined => {
    const deadline = deadlines.getStore();
    if (deadline === undefined) return undefined;
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new EditingError('Jira did not answer in time.', 504, 'JIRA_TIMEOUT');
    }
    return remaining;
  };

  const request: JiraJsonRequester = async (method, url, headers, body) => {
    const remaining = remainingTimeout();
    return requestImpl(
      method,
      url,
      headers,
      body,
      remaining === undefined ? undefined : { timeoutMs: remaining },
    );
  };

  const binaryRequest: JiraBinaryRequester = async (url, headers) => {
    const remaining = remainingTimeout();
    return binaryImpl(
      url,
      headers,
      remaining === undefined ? undefined : { timeoutMs: remaining },
    );
  };

  const uploadRequest: JiraUploadRequester = async (url, headers, body) => {
    const remaining = remainingTimeout();
    return uploadImpl(
      url,
      headers,
      body,
      remaining === undefined ? undefined : { timeoutMs: remaining },
    );
  };

  const runWithDeadline = <T>(timeoutMs: number, work: () => Promise<T>): Promise<T> =>
    deadlines.run(Date.now() + Math.max(1, timeoutMs), work);

  const readToken = async (server = ''): Promise<string> => {
    if (server.trim() !== '') rememberServer?.(server);
    let settings: Record<string, string> = {};
    try {
      settings = await readSettings();
    } catch {
      settings = {};
    }
    const specific = perServerToken(settings[TOKENS_SETTING], server);
    const token = specific !== ''
      ? specific
      : (typeof settings[TOKEN_SETTING] === 'string' ? settings[TOKEN_SETTING].trim() : '');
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
        rememberCapped(fieldCache, server, entry);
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
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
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

  const parseServer = (input: unknown): string => {
    if (!isRecord(input)) throw new EditingError('Invalid edit request.', 400, 'BAD_REQUEST');
    const server = instanceFromIssueUrl(input.issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    return server;
  };

  const parseTarget = (input: unknown): { key: string; server: string } => {
    if (!isRecord(input)) throw new EditingError('Invalid edit request.', 400, 'BAD_REQUEST');
    const key = normalizeIssueKey(input.identifier);
    if (!key) throw new EditingError('A valid Jira issue key is required.', 400, 'INVALID');
    const server = parseServer(input);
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
      if (list.length >= 2_000) break;
    }
    list.sort((left, right) => left.key.localeCompare(right.key));
    rememberCapped(projectCache, server, { projects: list, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return list;
  };

  return {
    request,
    binaryRequest,
    uploadRequest,
    runWithDeadline,
    readToken,
    loadFieldCatalog,
    api,
    parseTarget,
    parseServer,
    loadProjects,
  };
};
