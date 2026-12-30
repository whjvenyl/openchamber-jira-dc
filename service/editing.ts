// Editing issue fields from the Jira panel. The native tracker contract has no
// item-update method yet, so the panel calls these service routes, which use a
// dedicated personal access token stored as a secret setting and read only by
// this service. Reads still use the host tracker account.

import http from 'node:http';
import https from 'node:https';

import { systemCa } from './avatar.ts';
import {
  explainFieldErrors,
  isCustomFieldId,
  jiraFieldNames,
  parseSiteFieldIds,
  type SiteFieldIds,
} from './fields.ts';
import { isRecord, mapStatusCategory, normalizeIssueKey, normalizeProjectKey, textOf, truncate } from './jira.ts';
import { markdownToWiki, wikiToMarkdown } from './wiki.ts';

const TOKEN_SETTING = 'editing-token';
const FIELD_CACHE_TTL_MS = 5 * 60 * 1_000;
const PROJECT_CACHE_TTL_MS = 5 * 60 * 1_000;
const MAX_RESPONSE_BYTES = 8_000_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_ATTACHMENT_BYTES = 4_000_000;

export type JiraJsonResult = { status: number; body: string };
export type JiraJsonRequester = (
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  headers: Record<string, string>,
  body?: string,
) => Promise<JiraJsonResult>;

export type JiraBinaryResult = { status: number; body: Buffer; contentType: string | null };
export type JiraBinaryRequester = (url: string, headers: Record<string, string>) => Promise<JiraBinaryResult>;

export type EditingReply = { status: number; body: unknown };
export type EditingHandler = (path: string, body: string) => Promise<EditingReply>;

export type EditOption = { id: string; name: string };
export type EditProject = { key: string; name: string };
export type EditPerson = { username: string; name: string };
export type EditUser = { username: string; name: string };
export type EditAttachment = { id: string; filename: string; mime: string; size: number; url: string };
export type EditContainer = {
  id: string;
  key: string | null;
  name: string;
  kind: 'project' | 'board' | 'sprint';
  parent?: { id: string; key: string | null; name: string } | null;
};
export type EditTransition = { id: string; name: string; toId: string | null; toName: string; toCategory: string | null };
export type EditMeta = {
  identifier: string;
  summary: string;
  description: string;
  assignee: string;
  assigneeLabel: string | null;
  priority: string;
  priorityOptions: EditOption[];
  labels: string;
  dueDate: string;
  components: { selected: string[]; options: EditOption[] };
  fixVersions: { selected: string[]; options: EditOption[] };
  storyPoints: { label: string; value: string } | null;
  editable: {
    summary: boolean;
    description: boolean;
    assignee: boolean;
    priority: boolean;
    labels: boolean;
    dueDate: boolean;
    components: boolean;
    fixVersions: boolean;
    storyPoints: boolean;
  };
};

export class EditingError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: readonly string[];

  constructor(message: string, status = 400, code = 'EDIT_FAILED', fields: readonly string[] = []) {
    super(message);
    this.name = 'EditingError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

const defaultRequester: JiraJsonRequester = (method, rawUrl, headers, body) => new Promise((resolve, reject) => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    reject(new EditingError('The Jira URL is invalid.', 400, 'BAD_JIRA_URL'));
    return;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    reject(new EditingError('Jira requests must use http or https.', 400, 'BAD_JIRA_URL'));
    return;
  }
  let settled = false;
  const fail = (error: Error) => {
    if (settled) return;
    settled = true;
    reject(error);
  };
  const client = url.protocol === 'https:' ? https : http;
  const request = client.request(url, {
    method,
    headers,
    timeout: REQUEST_TIMEOUT_MS,
    ...(url.protocol === 'https:' ? { ca: systemCa() } : {}),
  }, (response) => {
    const status = response.statusCode ?? 0;
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) {
        response.destroy();
        fail(new EditingError('Jira answered with too much data.', 502, 'JIRA_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', () => {
      if (settled) return;
      settled = true;
      resolve({ status, body: Buffer.concat(chunks).toString('utf8') });
    });
    response.on('error', () => fail(new EditingError('Jira closed the connection.', 502, 'JIRA_UNREACHABLE')));
  });
  request.on('timeout', () => {
    request.destroy();
    fail(new EditingError('Jira did not answer in time.', 504, 'JIRA_TIMEOUT'));
  });
  request.on('error', (error) => {
    const detail = error instanceof Error && error.message ? `: ${error.message}` : '';
    fail(new EditingError(`Jira could not be reached${detail}.`, 502, 'JIRA_UNREACHABLE'));
  });
  if (body !== undefined) request.write(body);
  request.end();
});

const defaultBinaryRequester: JiraBinaryRequester = (rawUrl, headers) => new Promise((resolve, reject) => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    reject(new EditingError('The Jira attachment URL is invalid.', 400, 'BAD_JIRA_URL'));
    return;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    reject(new EditingError('Jira requests must use http or https.', 400, 'BAD_JIRA_URL'));
    return;
  }
  let settled = false;
  const fail = (error: Error) => {
    if (settled) return;
    settled = true;
    reject(error);
  };
  const client = url.protocol === 'https:' ? https : http;
  const request = client.request(url, {
    method: 'GET',
    headers,
    timeout: REQUEST_TIMEOUT_MS,
    ...(url.protocol === 'https:' ? { ca: systemCa() } : {}),
  }, (response) => {
    const status = response.statusCode ?? 0;
    const contentType = typeof response.headers['content-type'] === 'string' ? response.headers['content-type'] : null;
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_ATTACHMENT_BYTES) {
        response.destroy();
        fail(new EditingError('The attachment is too large to preview. Open it in Jira instead.', 413, 'ATTACHMENT_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', () => {
      if (settled) return;
      settled = true;
      resolve({ status, body: Buffer.concat(chunks), contentType });
    });
    response.on('error', () => fail(new EditingError('Jira closed the connection.', 502, 'JIRA_UNREACHABLE')));
  });
  request.on('timeout', () => {
    request.destroy();
    fail(new EditingError('Jira did not answer in time.', 504, 'JIRA_TIMEOUT'));
  });
  request.on('error', (error) => {
    const detail = error instanceof Error && error.message ? `: ${error.message}` : '';
    fail(new EditingError(`Jira could not be reached${detail}.`, 502, 'JIRA_UNREACHABLE'));
  });
  request.end();
});

const instanceFromIssueUrl = (issueUrl: unknown): string | null => {
  if (typeof issueUrl !== 'string' || issueUrl.length > 2_048 || issueUrl.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(issueUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const lower = url.pathname.toLowerCase();
  const marker = '/browse/';
  const index = lower.lastIndexOf(marker);
  if (index < 0) return null;
  const key = url.pathname.slice(index + marker.length).replace(/\/+$/, '');
  if (normalizeIssueKey(key) === null) return null;
  const prefix = url.pathname.slice(0, index).replace(/\/+$/, '');
  return `${url.origin}${prefix}`;
};

const parseJson = (body: string): unknown => {
  if (body.trim() === '') return null;
  try {
    return JSON.parse(body);
  } catch {
    throw new EditingError('Jira answered with something other than JSON.', 502, 'JIRA_MALFORMED');
  }
};

type ParsedFailure = { message: string; fields: string[] };

const parseFailure = (body: string): ParsedFailure => {
  const fields: string[] = [];
  try {
    const parsed = JSON.parse(body) as unknown;
    if (isRecord(parsed)) {
      const messages: string[] = [];
      if (Array.isArray(parsed.errorMessages)) {
        messages.push(...parsed.errorMessages.filter((value): value is string => typeof value === 'string' && value.trim() !== ''));
      }
      if (isRecord(parsed.errors)) {
        for (const [field, value] of Object.entries(parsed.errors)) {
          if (typeof value === 'string' && value.trim() !== '') {
            messages.push(`${field}: ${value}`);
            fields.push(field);
          }
        }
      }
      if (messages.length === 0 && typeof parsed.message === 'string' && parsed.message.trim() !== '') messages.push(parsed.message);
      if (messages.length > 0) return { message: messages.join(' '), fields };
    }
  } catch {
    // fall through to the raw body
  }
  return { message: truncate(body.trim(), 300), fields };
};

const optionOf = (value: unknown): EditOption | null => {
  if (!isRecord(value)) return null;
  const rawId = typeof value.id === 'number' ? String(value.id) : textOf(value.id);
  const name = textOf(value.name)?.trim() ?? textOf(value.value)?.trim() ?? null;
  if (!rawId || !name) return null;
  return { id: rawId.trim(), name: truncate(name, 120) };
};

const optionsOf = (value: unknown): EditOption[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: EditOption[] = [];
  for (const entry of value) {
    const option = optionOf(entry);
    if (!option || seen.has(option.id)) continue;
    seen.add(option.id);
    result.push(option);
  }
  return result;
};

const idsOf = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (isRecord(entry) && entry.id !== undefined && entry.id !== null) return [String(entry.id)];
    if (typeof entry === 'string' || typeof entry === 'number') return [String(entry)];
    return [];
  });
};

const parseLabels = (value: unknown): string[] => {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const entry of values) {
    if (typeof entry !== 'string') continue;
    const label = entry.trim();
    if (label === '' || seen.has(label)) continue;
    seen.add(label);
    labels.push(truncate(label, 255));
    if (labels.length >= 100) break;
  }
  return labels;
};

export type JiraEditingOptions = {
  readSettings: () => Promise<Record<string, string>>;
  request?: JiraJsonRequester;
  binaryRequest?: JiraBinaryRequester;
};

export const createJiraEditing = ({ readSettings, request = defaultRequester, binaryRequest = defaultBinaryRequester }: JiraEditingOptions) => {
  const fieldCache = new Map<string, { ids: SiteFieldIds; names: Map<string, string>; expiresAt: number }>();
  const projectCache = new Map<string, { projects: EditProject[]; expiresAt: number }>();
  const peopleCache = new Map<string, { people: EditPerson[]; expiresAt: number }>();
  const labelCache = new Map<string, { labels: string[]; expiresAt: number }>();
  const meCache = new Map<string, { user: EditUser; expiresAt: number }>();
  const containerCache = new Map<string, { containers: EditContainer[]; expiresAt: number }>();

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

  const meta = async (input: unknown): Promise<EditMeta> => {
    const { key, server } = parseTarget(input);
    const token = await readToken();
    const catalog = await loadFieldCatalog(server, token);
    const fields = [
      'summary', 'description', 'assignee', 'priority', 'labels', 'duedate', 'components', 'fixVersions', 'project',
      ...(catalog.ids.storyPoints ? [catalog.ids.storyPoints] : []),
    ].join(',');
    const [editmetaRaw, issueRaw] = await Promise.all([
      api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}/editmeta`),
      api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}`, { query: { fields } }),
    ]);
    const editFields = isRecord(editmetaRaw) && isRecord(editmetaRaw.fields) ? editmetaRaw.fields : {};
    const issueFields = isRecord(issueRaw) && isRecord(issueRaw.fields) ? issueRaw.fields : {};
    const projectKey = (isRecord(issueFields.project) ? normalizeProjectKey(issueFields.project.key) : null)
      ?? normalizeProjectKey(key.split('-')[0] ?? '');

    const isEditable = (field: string): boolean => isRecord(editFields[field]);
    const allowedOf = (field: string): unknown => {
      const entry = editFields[field];
      return isRecord(entry) ? entry.allowedValues : undefined;
    };
    const fallback = async (path: string): Promise<unknown> => {
      try {
        return await api(server, token, 'GET', path);
      } catch {
        return [];
      }
    };

    let priorityOptions = optionsOf(allowedOf('priority'));
    if (priorityOptions.length === 0) {
      const priorities = await fallback('/rest/api/2/priority');
      priorityOptions = optionsOf(Array.isArray(priorities) ? priorities : []);
    }
    let componentOptions = optionsOf(allowedOf('components'));
    if (componentOptions.length === 0 && projectKey) {
      const components = await fallback(`/rest/api/2/project/${encodeURIComponent(projectKey)}/components`);
      componentOptions = optionsOf(Array.isArray(components) ? components : []);
    }
    let versionOptions = optionsOf(allowedOf('fixVersions'));
    if (versionOptions.length === 0 && projectKey) {
      const versions = await fallback(`/rest/api/2/project/${encodeURIComponent(projectKey)}/versions`);
      versionOptions = optionsOf(Array.isArray(versions) ? versions : []);
    }

    const storyPointsField = catalog.ids.storyPoints;
    const storyPointsEditable = storyPointsField !== null && isRecord(editFields[storyPointsField]);
    const editable = {
      summary: isEditable('summary'),
      description: isEditable('description'),
      assignee: isEditable('assignee'),
      priority: isEditable('priority'),
      labels: isEditable('labels'),
      dueDate: isEditable('duedate'),
      components: isEditable('components'),
      fixVersions: isEditable('fixVersions'),
      storyPoints: storyPointsEditable,
    };
    if (!Object.values(editable).some(Boolean)) {
      throw new EditingError(`Jira does not allow this account to edit issue ${key}.`, 403, 'NO_EDIT_PERMISSION');
    }

    const assigneeRaw = isRecord(issueFields.assignee) ? issueFields.assignee : null;
    const assigneeName = assigneeRaw
      ? textOf(assigneeRaw.name) ?? textOf(assigneeRaw.key) ?? textOf(assigneeRaw.accountId) ?? ''
      : '';
    const assigneeLabel = assigneeRaw
      ? textOf(assigneeRaw.displayName) ?? textOf(assigneeRaw.name) ?? null
      : null;
    const storyRaw = storyPointsField ? issueFields[storyPointsField] : null;
    const storyValue = typeof storyRaw === 'number' && Number.isFinite(storyRaw)
      ? String(storyRaw)
      : textOf(storyRaw) ?? '';

    return {
      identifier: key,
      summary: textOf(issueFields.summary) ?? '',
      description: wikiToMarkdown(textOf(issueFields.description) ?? ''),
      assignee: assigneeName,
      assigneeLabel,
      priority: isRecord(issueFields.priority) && issueFields.priority.id !== undefined ? String(issueFields.priority.id) : '',
      priorityOptions,
      labels: parseLabels(issueFields.labels).join(', '),
      dueDate: textOf(issueFields.duedate) ?? '',
      components: { selected: idsOf(issueFields.components), options: componentOptions },
      fixVersions: { selected: idsOf(issueFields.fixVersions), options: versionOptions },
      storyPoints: storyPointsEditable
        ? { label: catalog.names.get(storyPointsField) ?? 'Story points', value: storyValue }
        : null,
      editable,
    };
  };

  const update = async (input: unknown): Promise<{ identifier: string; updated: true }> => {
    const { key, server } = parseTarget(input);
    const token = await readToken();
    const fields = isRecord(input) && isRecord(input.fields) ? input.fields : null;
    if (!fields) throw new EditingError('The edit payload is missing fields.', 400, 'BAD_REQUEST');

    const [editmetaRaw, catalog] = await Promise.all([
      api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}/editmeta`),
      loadFieldCatalog(server, token),
    ]);
    const editFields = isRecord(editmetaRaw) && isRecord(editmetaRaw.fields) ? editmetaRaw.fields : {};
    const isEditable = (field: string): boolean => isRecord(editFields[field]);
    const payload: Record<string, unknown> = {};

    if ('summary' in fields) {
      if (!isEditable('summary')) throw new EditingError('Summary is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
      const summary = typeof fields.summary === 'string' ? fields.summary.trim() : '';
      if (summary === '') throw new EditingError('Summary cannot be empty.', 400, 'INVALID');
      payload.summary = truncate(summary, 4_096);
    }
    if ('description' in fields) {
      if (!isEditable('description')) throw new EditingError('Description is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
      const description = typeof fields.description === 'string' ? fields.description.trim() : '';
      payload.description = description === '' ? null : markdownToWiki(description);
    }
    if ('assignee' in fields) {
      if (!isEditable('assignee')) throw new EditingError('Assignee is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
      const assignee = typeof fields.assignee === 'string' ? fields.assignee.trim() : '';
      payload.assignee = assignee === '' ? null : { name: assignee };
    }
    if ('priority' in fields) {
      if (!isEditable('priority')) throw new EditingError('Priority is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
      const priority = typeof fields.priority === 'string' ? fields.priority.trim() : '';
      if (priority === '') throw new EditingError('Choose a priority.', 400, 'INVALID');
      payload.priority = { id: priority };
    }
    if ('labels' in fields) {
      if (!isEditable('labels')) throw new EditingError('Labels are not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
      payload.labels = parseLabels(fields.labels);
    }
    if ('dueDate' in fields) {
      if (!isEditable('duedate')) throw new EditingError('Due date is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
      const dueDate = typeof fields.dueDate === 'string' ? fields.dueDate.trim() : '';
      if (dueDate !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
        throw new EditingError('Due date must be YYYY-MM-DD.', 400, 'INVALID');
      }
      payload.duedate = dueDate === '' ? null : dueDate;
    }
    if ('components' in fields) {
      if (!isEditable('components')) throw new EditingError('Components are not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
      const ids = Array.isArray(fields.components) ? fields.components.filter((value): value is string => typeof value === 'string' && value.trim() !== '') : [];
      payload.components = ids.map((id) => ({ id }));
    }
    if ('fixVersions' in fields) {
      if (!isEditable('fixVersions')) throw new EditingError('Fix versions are not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
      const ids = Array.isArray(fields.fixVersions) ? fields.fixVersions.filter((value): value is string => typeof value === 'string' && value.trim() !== '') : [];
      payload.fixVersions = ids.map((id) => ({ id }));
    }
    if ('storyPoints' in fields) {
      const storyPointsField = catalog.ids.storyPoints;
      if (!storyPointsField || !isEditable(storyPointsField)) {
        throw new EditingError('Story points are not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
      }
      const raw = fields.storyPoints;
      if (raw === null || raw === '' || (typeof raw === 'string' && raw.trim() === '')) {
        payload[storyPointsField] = null;
      } else {
        const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
        if (!Number.isFinite(value)) throw new EditingError('Story points must be a number.', 400, 'INVALID');
        payload[storyPointsField] = value;
      }
    }
    if (Object.keys(payload).length === 0) throw new EditingError('No editable fields were sent.', 400, 'INVALID');

    try {
      await api(server, token, 'PUT', `/rest/api/2/issue/${encodeURIComponent(key)}`, { body: { fields: payload } });
    } catch (error) {
      if (error instanceof EditingError && error.code === 'JIRA_REJECTED') {
        const detail = error.message.replace(/^Jira answered \d+: /, '');
        const customIds = [...error.fields].filter(isCustomFieldId);
        if (customIds.length > 0 && catalog.names.size > 0) {
          const explained = explainFieldErrors(detail, customIds, catalog.names);
          throw new EditingError(`Jira rejected the edit: ${explained}`, error.status, error.code);
        }
        throw new EditingError(`Jira rejected the edit: ${detail}`, error.status, error.code);
      }
      throw error;
    }
    return { identifier: key, updated: true };
  };

  const projects = async (input: unknown): Promise<{ projects: EditProject[] }> => {
    const issueUrl = isRecord(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    const cached = projectCache.get(server);
    if (cached && cached.expiresAt > Date.now()) return { projects: cached.projects };
    const token = await readToken();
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
    return { projects: list };
  };

  const people = async (input: unknown): Promise<{ people: EditPerson[] }> => {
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

  const labels = async (input: unknown): Promise<{ labels: string[] }> => {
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

  const me = async (input: unknown): Promise<{ user: EditUser }> => {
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

  const attachments = async (input: unknown): Promise<{ identifier: string; attachments: EditAttachment[] }> => {
    const { key, server } = parseTarget(input);
    const token = await readToken();
    const payload = await api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}`, {
      query: { fields: 'attachment' },
    });
    const fields = isRecord(payload) && isRecord(payload.fields) ? payload.fields : {};
    const rawList = Array.isArray(fields.attachment) ? fields.attachment : [];
    const base = new URL(server.endsWith('/') ? server : `${server}/`);
    const list: EditAttachment[] = [];
    for (const raw of rawList) {
      if (!isRecord(raw)) continue;
      const rawId = typeof raw.id === 'number' ? String(raw.id) : textOf(raw.id);
      const id = rawId?.trim() ?? '';
      const filename = textOf(raw.filename)?.trim() ?? '';
      const content = textOf(raw.content);
      if (!/^\d+$/.test(id) || filename === '' || !content) continue;
      let url: URL;
      try {
        url = new URL(content, base);
      } catch {
        continue;
      }
      if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== base.origin) continue;
      const sizeRaw = typeof raw.size === 'number' ? raw.size : Number(textOf(raw.size) ?? 'NaN');
      const size = Number.isFinite(sizeRaw) && sizeRaw >= 0 ? Math.floor(sizeRaw) : 0;
      list.push({
        id: truncate(id, 64),
        filename: truncate(filename, 256),
        mime: truncate(textOf(raw.mimeType)?.trim() || 'application/octet-stream', 128),
        size,
        url: truncate(url.href, 2_048),
      });
      if (list.length >= 100) break;
    }
    return { identifier: key, attachments: list };
  };

  const attachment = async (input: unknown): Promise<{ id: string; mime: string; size: number; base64: string }> => {
    parseTarget(input);
    const rawId = isRecord(input) ? input.attachmentId ?? input.id : null;
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
    if (!/^\d+$/.test(id)) throw new EditingError('A valid attachment id is required.', 400, 'INVALID');
    const token = await readToken();
    const listed = await attachments(input);
    const found = listed.attachments.find((entry) => entry.id === id);
    if (!found) throw new EditingError('That attachment is not on this issue.', 404, 'NOT_FOUND');
    if (found.size > MAX_ATTACHMENT_BYTES) {
      throw new EditingError('The attachment is too large to preview. Open it in Jira instead.', 413, 'ATTACHMENT_TOO_LARGE');
    }
    const downloaded = await binaryRequest(found.url, {
      accept: found.mime,
      authorization: `Bearer ${token}`,
    });
    if (downloaded.status === 401 || downloaded.status === 403) {
      throw new EditingError(
        'Jira refused the editing token while loading the attachment. Check the Personal access token for editing.',
        downloaded.status,
        'EDIT_AUTH_FAILED',
      );
    }
    if (downloaded.status === 404) throw new EditingError('The attachment is no longer available in Jira.', 404, 'NOT_FOUND');
    if (downloaded.status < 200 || downloaded.status >= 300) {
      throw new EditingError(`Jira answered ${downloaded.status} while loading the attachment.`, downloaded.status, 'JIRA_REJECTED');
    }
    if (downloaded.body.length > MAX_ATTACHMENT_BYTES) {
      throw new EditingError('The attachment is too large to preview. Open it in Jira instead.', 413, 'ATTACHMENT_TOO_LARGE');
    }
    return {
      id,
      mime: found.mime,
      size: found.size || downloaded.body.length,
      base64: downloaded.body.toString('base64'),
    };
  };

  const containers = async (input: unknown): Promise<{ containers: EditContainer[] }> => {
    const issueUrl = isRecord(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    const cached = containerCache.get(server);
    if (cached && cached.expiresAt > Date.now()) return { containers: cached.containers };
    const token = await readToken();
    const projectList = (await projects({ issueUrl })).projects;
    const result: EditContainer[] = projectList.slice(0, 400).map((project) => ({
      id: project.key,
      key: project.key,
      name: project.name,
      kind: 'project' as const,
    }));
    const boards: Array<{ id: string; name: string; type: string; projectKey: string | null; projectName: string | null }> = [];
    for (let startAt = 0; startAt < 100 && boards.length < 100; startAt += 50) {
      let payload: unknown;
      try {
        payload = await api(server, token, 'GET', '/rest/agile/1.0/board', {
          query: { startAt: String(startAt), maxResults: '50' },
        });
      } catch {
        break;
      }
      if (!isRecord(payload) || !Array.isArray(payload.values)) break;
      for (const raw of payload.values) {
        if (!isRecord(raw)) continue;
        const rawId = typeof raw.id === 'number' ? String(raw.id) : textOf(raw.id);
        const id = rawId?.trim() ?? '';
        const name = textOf(raw.name)?.trim() ?? '';
        if (!/^\d+$/.test(id) || name === '') continue;
        const location = isRecord(raw.location) ? raw.location : null;
        boards.push({
          id,
          name: truncate(name, 256),
          type: textOf(raw.type)?.trim() ?? '',
          projectKey: location ? normalizeProjectKey(location.projectKey) : null,
          projectName: location ? textOf(location.projectName)?.trim() ?? null : null,
        });
        if (boards.length >= 100) break;
      }
      if (payload.values.length < 50 || payload.isLast === true) break;
    }
    for (const board of boards) {
      const parent = board.projectKey !== null || board.projectName !== null
        ? {
          id: board.projectKey ?? board.name,
          key: board.projectKey,
          name: board.projectName ?? board.projectKey ?? board.name,
        }
        : null;
      result.push({
        id: `board-${board.id}`,
        key: null,
        name: board.name,
        kind: 'board',
        ...(parent ? { parent } : {}),
      });
    }
    const scrumBoards = boards.filter((board) => board.type !== 'simple' && board.type !== 'kanban').slice(0, 25);
    const sprintLists = await Promise.all(scrumBoards.map(async (board) => {
      try {
        const payload = await api(server, token, 'GET', `/rest/agile/1.0/board/${encodeURIComponent(board.id)}/sprint`, {
          query: { state: 'active', maxResults: '50' },
        });
        if (!isRecord(payload) || !Array.isArray(payload.values)) return [];
        const sprints: Array<{ id: string; name: string }> = [];
        for (const raw of payload.values) {
          if (!isRecord(raw)) continue;
          const rawId = typeof raw.id === 'number' ? String(raw.id) : textOf(raw.id);
          const id = rawId?.trim() ?? '';
          const name = textOf(raw.name)?.trim() ?? '';
          if (!/^\d+$/.test(id) || name === '') continue;
          sprints.push({ id, name: truncate(name, 256) });
          if (sprints.length >= 50) break;
        }
        return sprints;
      } catch {
        return [];
      }
    }));
    for (let index = 0; index < scrumBoards.length; index += 1) {
      const board = scrumBoards[index];
      if (!board) continue;
      for (const sprint of sprintLists[index] ?? []) {
        result.push({
          id: `sprint-${sprint.id}`,
          key: null,
          name: sprint.name,
          kind: 'sprint',
          parent: { id: `board-${board.id}`, key: null, name: board.name },
        });
      }
    }
    const agile = result.filter((container) => container.kind !== 'project');
    const projectsOnly = result.filter((container) => container.kind === 'project').slice(0, 400);
    const containers = [...agile, ...projectsOnly];
    containerCache.set(server, { containers, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return { containers };
  };

  const transitions = async (input: unknown): Promise<{ identifier: string; transitions: EditTransition[] }> => {
    const { key, server } = parseTarget(input);
    const token = await readToken();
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

  const transition = async (input: unknown): Promise<{ identifier: string; transitioned: true }> => {
    const { key, server } = parseTarget(input);
    const rawId = isRecord(input) ? input.transitionId : null;
    const transitionId = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
    if (!/^\d+$/.test(transitionId)) throw new EditingError('A valid transition id is required.', 400, 'INVALID');
    const token = await readToken();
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

  const comment = async (input: unknown): Promise<{ identifier: string; commentId: string }> => {
    const { key, server } = parseTarget(input);
    const token = await readToken();
    const markdown = isRecord(input) && typeof input.body === 'string' ? input.body.trim() : '';
    if (markdown === '') throw new EditingError('A comment cannot be empty.', 400, 'INVALID');
    const body = markdownToWiki(markdown).trim() || markdown;
    const created = await api(server, token, 'POST', `/rest/api/2/issue/${encodeURIComponent(key)}/comment`, {
      body: { body },
    });
    const commentId = isRecord(created) && created.id !== undefined && created.id !== null ? String(created.id) : '';
    if (commentId === '') throw new EditingError('Jira created the comment but answered no id.', 502, 'JIRA_MALFORMED');
    return { identifier: key, commentId };
  };

  const errorReply = (error: unknown): EditingReply => {
    if (error instanceof EditingError) {
      return { status: error.status, body: { ok: false, error: { message: error.message, code: error.code } } };
    }
    return {
      status: 500,
      body: { ok: false, error: { message: error instanceof Error ? error.message : 'The edit failed.', code: 'EDIT_FAILED' } },
    };
  };

  return {
    handle: async (path: string, rawBody: string): Promise<EditingReply> => {
      try {
        if (path === '/edit/meta') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await meta(input) } };
        }
        if (path === '/edit/update') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await update(input) } };
        }
        if (path === '/edit/comment') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await comment(input) } };
        }
        if (path === '/edit/projects') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await projects(input) } };
        }
        if (path === '/edit/people') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await people(input) } };
        }
        if (path === '/edit/labels') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await labels(input) } };
        }
        if (path === '/edit/me') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await me(input) } };
        }
        if (path === '/edit/attachments') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await attachments(input) } };
        }
        if (path === '/edit/attachment') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await attachment(input) } };
        }
        if (path === '/edit/containers') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await containers(input) } };
        }
        if (path === '/edit/transitions') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await transitions(input) } };
        }
        if (path === '/edit/transition') {
          const input = JSON.parse(rawBody) as unknown;
          return { status: 200, body: { ok: true, data: await transition(input) } };
        }
        return { status: 404, body: { ok: false, error: { message: 'Unknown Jira edit route.', code: 'NOT_FOUND' } } };
      } catch (error) {
        if (error instanceof SyntaxError) {
          return { status: 400, body: { ok: false, error: { message: 'The edit request is not valid JSON.', code: 'BAD_REQUEST' } } };
        }
        return errorReply(error);
      }
    },
  };
};
