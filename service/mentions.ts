import { createHash } from 'node:crypto';
import {
  MENTIONS_ITEMS_MAX,
  MENTIONS_RESOLVE_PATH,
  MENTIONS_SEARCH_PATH,
  MENTION_ID_MAX,
  MENTION_TEXT_MAX,
  MENTION_TITLE_MAX,
} from '@openchamber/sdk';

import { TOKENS_SETTING } from './editing/constants.ts';
import { createEditingContext } from './editing/context.ts';
import { EditingError } from './editing/types.ts';
import { normalizeMentionServer, type MentionServers } from './mention-servers.ts';
import { escapeJqlString, isProjectKey, isRecord, normalizeIssueKey, normalizeProjectKey, textOf } from './jira/rules.ts';
import { wikiToMarkdown } from './jira/wiki.ts';
import type { JiraJsonRequester } from './editing/types.ts';

// Rows in OpenChamber's @ menu: search Jira issues through the editing token
// on known servers and resolve a picked issue into the context the agent reads
// with the message.

export type MentionsReply = { status: number; body: unknown };
export type MentionsHandler = (path: string, body: string) => Promise<MentionsReply>;

export type MentionsHandlerOptions = {
  readSettings: () => Promise<Record<string, string>>;
  servers: MentionServers;
  request?: JiraJsonRequester;
  searchTimeoutMs?: number;
  resolveTimeoutMs?: number;
};

type MentionsItem = { id: string; title: string; subtitle?: string; url?: string };

const SEARCH_FIELDS = 'summary,status,priority,assignee,issuetype,project,updated';
const MAX_QUERY_CHARS = 256;

const readJson = (body: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text);
const serverHash = (server: string): string => createHash('sha256').update(server.toLowerCase()).digest('hex').slice(0, 16);
const issueUrlOf = (server: string, key: string): string => `${server.replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}`;

const serversFromSettings = (settings: Record<string, string>): string[] => {
  const raw = settings[TOKENS_SETTING];
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return [];
    const servers: string[] = [];
    for (const key of Object.keys(parsed)) {
      const server = normalizeMentionServer(key);
      if (!server || servers.some((known) => known.toLowerCase() === server.toLowerCase())) continue;
      servers.push(server);
      if (servers.length >= 16) break;
    }
    return servers;
  } catch {
    return [];
  }
};

const readSettingsSafe = async (options: MentionsHandlerOptions): Promise<Record<string, string>> => {
  try {
    const value: unknown = await options.readSettings();
    return isRecord(value) ? value as Record<string, string> : {};
  } catch {
    return {};
  }
};

const knownServers = (options: MentionsHandlerOptions, settings: Record<string, string>): string[] => {
  const servers: string[] = [];
  for (const raw of [...options.servers.list(), ...serversFromSettings(settings)]) {
    const server = normalizeMentionServer(raw);
    if (!server || servers.some((known) => known.toLowerCase() === server.toLowerCase())) continue;
    servers.push(server);
  }
  return servers;
};

type MentionState = 'open' | 'all' | 'done' | 'inprogress';
type MentionQuery = {
  state: MentionState;
  conditions: string[];
  text: string[];
};

const quoted = (value: string): string => `"${escapeJqlString(value)}"`;
const personCondition = (field: 'assignee' | 'reporter', value: string): string => {
  const lowered = value.toLowerCase();
  if (lowered === 'me') return `${field} = currentUser()`;
  if (lowered === 'none' || lowered === 'unassigned') return `${field} is EMPTY`;
  return `${field} = ${quoted(value)}`;
};

const parseMentionQuery = (query: string, scoped: boolean): MentionQuery => {
  const tokens = query.split(/[\s,]+/).map((token) => token.trim()).filter(Boolean).slice(0, 32);
  if (!scoped) return { state: 'open', conditions: [], text: tokens };
  const exactKey = tokens.length === 1 ? normalizeIssueKey(tokens[0]) : null;
  if (exactKey) return { state: 'all', conditions: [`key = ${quoted(exactKey)}`], text: [] };
  const parsed: MentionQuery = { state: 'open', conditions: [], text: [] };
  for (const token of tokens) {
    const colon = token.indexOf(':');
    if (colon > 0) {
      const key = token.slice(0, colon).toLowerCase();
      const value = token.slice(colon + 1).trim();
      const lowered = value.toLowerCase();
      if (value !== '') {
        if ((key === 'is' || key === 'state') && ['open', 'all', 'done', 'closed', 'inprogress', 'in-progress'].includes(lowered)) {
          parsed.state = lowered === 'open' ? 'open'
            : lowered === 'all' ? 'all'
            : lowered === 'done' || lowered === 'closed' ? 'done'
            : 'inprogress';
          continue;
        }
        if (key === 'assignee') {
          parsed.conditions.push(personCondition('assignee', value));
          continue;
        }
        if (key === 'reporter') {
          parsed.conditions.push(personCondition('reporter', value));
          continue;
        }
        if (key === 'project' && isProjectKey(value)) {
          parsed.conditions.push(`project = ${quoted(normalizeProjectKey(value) ?? value)}`);
          continue;
        }
        if (key === 'status') {
          parsed.conditions.push(`status = ${quoted(value)}`);
          continue;
        }
        if (key === 'type' || key === 'issuetype') {
          parsed.conditions.push(`issuetype = ${quoted(value)}`);
          continue;
        }
        if (key === 'priority') {
          parsed.conditions.push(`priority = ${quoted(value)}`);
          continue;
        }
        if (key === 'label' || key === 'labels') {
          parsed.conditions.push(`labels = ${quoted(value)}`);
          continue;
        }
        if (key === 'title' || key === 'summary') {
          parsed.conditions.push(`summary ~ ${quoted(value)}`);
          continue;
        }
        if (key === 'desc' || key === 'description') {
          parsed.conditions.push(`description ~ ${quoted(value)}`);
          continue;
        }
        if (key === 'text') {
          parsed.text.push(value);
          continue;
        }
        if ((key === 'key' || key === 'ticket') && normalizeIssueKey(value)) {
          parsed.conditions.push(`key = ${quoted(normalizeIssueKey(value)!)}`);
          continue;
        }
      }
    }
    const issueKey = normalizeIssueKey(token);
    if (issueKey) parsed.conditions.push(`key = ${quoted(issueKey)}`);
    else parsed.text.push(token);
  }
  return parsed;
};

const jqlFor = (query: string, scoped: boolean): string => {
  const parsed = parseMentionQuery(query.slice(0, MAX_QUERY_CHARS), scoped);
  const conditions = [...parsed.conditions];
  if (parsed.state === 'open') conditions.unshift('statusCategory != Done');
  else if (parsed.state === 'done') conditions.unshift('statusCategory = Done');
  else if (parsed.state === 'inprogress') conditions.unshift('statusCategory = "In Progress"');
  for (const term of parsed.text) conditions.push(`text ~ ${quoted(term)}`);
  return `${conditions.length > 0 ? `${conditions.join(' AND ')} ` : ''}ORDER BY updated DESC`;
};

const itemFromIssue = (server: string, raw: unknown): MentionsItem | null => {
  if (!isRecord(raw)) return null;
  const key = normalizeIssueKey(raw.key);
  if (!key) return null;
  const fields = isRecord(raw.fields) ? raw.fields : {};
  const summary = textOf(fields.summary)?.trim() || '(no summary)';
  const status = isRecord(fields.status) ? textOf(fields.status.name)?.trim() : null;
  const priority = isRecord(fields.priority) ? textOf(fields.priority.name)?.trim() : null;
  const assignee = isRecord(fields.assignee)
    ? (textOf(fields.assignee.displayName) ?? textOf(fields.assignee.name))?.trim() ?? null
    : null;
  const subtitle = [status, priority, assignee].filter(Boolean).join(' · ');
  return {
    id: clip(`jira:${serverHash(server)}:${key}`, MENTION_ID_MAX),
    title: clip(`${key} ${summary}`, MENTION_TITLE_MAX),
    ...(subtitle !== '' ? { subtitle: clip(subtitle, MENTION_TITLE_MAX) } : {}),
    url: clip(issueUrlOf(server, key), 2_000),
  };
};

const search = async (body: string, options: MentionsHandlerOptions): Promise<MentionsReply> => {
  const request = readJson(body);
  if (!request || typeof request.query !== 'string') return { status: 400, body: { error: 'invalid-request' } };
  const rawQuery = request.query.trim();
  const scope = /^(pr|jira):([\s\S]*)$/i.exec(rawQuery);
  if (scope?.[1]?.toLowerCase() === 'pr') return { status: 200, body: { items: [] } };
  const scoped = scope?.[1]?.toLowerCase() === 'jira';
  const settings = await readSettingsSafe(options);
  const servers = knownServers(options, settings);
  if (servers.length === 0) return { status: 200, body: { items: [] } };

  const ctx = createEditingContext({
    readSettings: async () => settings,
    ...(options.request ? { request: options.request } : {}),
  });
  const jql = jqlFor(scoped ? (scope?.[2] ?? '') : rawQuery, scoped);
  const timeoutMs = Math.max(100, options.searchTimeoutMs ?? 1_800);
  const items: MentionsItem[] = [];
  const seen = new Set<string>();

  const settled = await ctx.runWithDeadline(timeoutMs, () => Promise.allSettled(servers.map(async (server) => {
    const token = await ctx.readToken(server);
    const payload = await ctx.api(server, token, 'GET', '/rest/api/2/search', {
      query: {
        jql,
        startAt: '0',
        maxResults: String(MENTIONS_ITEMS_MAX),
        fields: SEARCH_FIELDS,
      },
    });
    if (!isRecord(payload) || !Array.isArray(payload.issues)) return { server, issues: [] as unknown[] };
    return { server, issues: payload.issues };
  })));
  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    for (const issue of result.value.issues) {
      if (items.length >= MENTIONS_ITEMS_MAX) break;
      const item = itemFromIssue(result.value.server, issue);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
    if (items.length >= MENTIONS_ITEMS_MAX) break;
  }
  return { status: 200, body: { items } };
};

const fieldName = (fields: Record<string, unknown>, name: string): string | null => {
  const value = fields[name];
  return isRecord(value) ? textOf(value.name)?.trim() ?? textOf(value.value)?.trim() ?? null : null;
};

const personName = (fields: Record<string, unknown>, name: string): string | null => {
  const value = fields[name];
  if (!isRecord(value)) return null;
  return textOf(value.displayName)?.trim() ?? textOf(value.name)?.trim() ?? null;
};

const resolvedText = (server: string, key: string, raw: unknown): string => {
  const issue = isRecord(raw) ? raw : {};
  const fields = isRecord(issue.fields) ? issue.fields : {};
  const summary = textOf(fields.summary)?.trim() || '(no summary)';
  const url = issueUrlOf(server, key);
  const project = isRecord(fields.project)
    ? [textOf(fields.project.name)?.trim(), textOf(fields.project.key)?.trim() ? `(${textOf(fields.project.key)?.trim()})` : ''].filter(Boolean).join(' ')
    : '';
  const type = fieldName(fields, 'issuetype');
  const status = fieldName(fields, 'status');
  const priority = fieldName(fields, 'priority');
  const assignee = personName(fields, 'assignee');
  const reporter = personName(fields, 'reporter');
  const labels = Array.isArray(fields.labels)
    ? fields.labels.filter((label): label is string => typeof label === 'string' && label.trim() !== '')
    : [];
  const parent = isRecord(fields.parent) ? normalizeIssueKey(fields.parent.key) : null;
  const parentTitle = isRecord(fields.parent) && isRecord(fields.parent.fields) ? textOf(fields.parent.fields.summary)?.trim() : null;

  const lines = [
    `Jira issue ${key}: ${summary}`,
    `URL: ${url}`,
    ...(project ? [`Project: ${project}`] : []),
    ...(type || status || priority ? [`Type: ${type ?? 'unknown'}. Status: ${status ?? 'unknown'}. Priority: ${priority ?? 'unknown'}.`] : []),
    `Assignee: ${assignee ?? 'Unassigned'}. Reporter: ${reporter ?? 'Unknown'}.`,
    ...(labels.length > 0 ? [`Labels: ${labels.join(', ')}`] : []),
    ...(parent ? [`Parent: ${parent}${parentTitle ? ` — ${parentTitle}` : ''}`] : []),
  ];
  const rawDescription = typeof fields.description === 'string'
    ? fields.description.slice(0, MENTION_TEXT_MAX * 4)
    : '';
  const description = rawDescription.trim() === '' ? '' : wikiToMarkdown(rawDescription, { baseUrl: server });
  const header = lines.join('\n');
  return clip(description === '' ? `${header}\n\n(no description)` : `${header}\n\n${description}`, MENTION_TEXT_MAX);
};

const resolve = async (body: string, options: MentionsHandlerOptions): Promise<MentionsReply> => {
  const request = readJson(body);
  const id = request && typeof request.id === 'string' ? request.id.trim() : '';
  if (id === '') return { status: 400, body: { error: 'invalid-request' } };
  const match = /^jira:([0-9a-f]{16}):(.+)$/i.exec(id);
  const key = match?.[2] ? normalizeIssueKey(match[2]) : null;
  if (!match?.[1] || !key) return { status: 404, body: { error: 'not-found' } };
  const settings = await readSettingsSafe(options);
  const servers = knownServers(options, settings);
  const server = servers.find((candidate) => serverHash(candidate) === match[1]!.toLowerCase());
  if (!server) return { status: 404, body: { error: 'not-found' } };

  const ctx = createEditingContext({
    readSettings: async () => settings,
    ...(options.request ? { request: options.request } : {}),
  });
  try {
    const timeoutMs = Math.max(100, options.resolveTimeoutMs ?? 9_000);
    const raw = await ctx.runWithDeadline(timeoutMs, async () => {
      const token = await ctx.readToken(server);
      return ctx.api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}`);
    });
    if (!isRecord(raw) || normalizeIssueKey(raw.key) !== key) {
      throw new EditingError('Jira answered an invalid issue record.', 502, 'JIRA_MALFORMED');
    }
    return { status: 200, body: { text: resolvedText(server, key, raw) } };
  } catch (error) {
    if (error instanceof EditingError) {
      if (error.status === 404) return { status: 404, body: { error: 'not-found' } };
      if (error.code === 'EDIT_TOKEN_MISSING') return { status: 503, body: { error: 'not-configured' } };
    }
    return { status: 502, body: { error: 'request-failed' } };
  }
};

export const createMentionsHandler = (options: MentionsHandlerOptions): MentionsHandler => async (path, body) => {
  if (path === MENTIONS_SEARCH_PATH) return search(body, options);
  if (path === MENTIONS_RESOLVE_PATH) return resolve(body, options);
  return { status: 404, body: { error: 'Not found.' } };
};
