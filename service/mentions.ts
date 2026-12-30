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
import { buildJql, escapeJqlString, isRecord, normalizeIssueKey, textOf } from './jira/rules.ts';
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

const knownServers = async (options: MentionsHandlerOptions): Promise<string[]> => {
  let settings: Record<string, string> = {};
  try {
    settings = await options.readSettings();
  } catch {
    settings = {};
  }
  const servers: string[] = [];
  for (const raw of [...options.servers.list(), ...serversFromSettings(settings)]) {
    const server = normalizeMentionServer(raw);
    if (!server || servers.some((known) => known.toLowerCase() === server.toLowerCase())) continue;
    servers.push(server);
  }
  return servers;
};

const jqlFor = (query: string): string => {
  const trimmed = query.trim().slice(0, MAX_QUERY_CHARS);
  if (trimmed === '') return 'ORDER BY updated DESC';
  try {
    const built = buildJql({ state: 'all', people: 'any', priority: 'all', containerId: null, query: trimmed }, []);
    if (!built.matchesNothing && built.jql.trim() !== '') return built.jql;
  } catch {
    // Fall back to a plain text search when the query is not a usable JQL expression.
  }
  return `text ~ "${escapeJqlString(trimmed)}" ORDER BY updated DESC`;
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
  const subtitle = [status, priority && priority.toLowerCase() !== 'medium' ? priority : null, assignee].filter(Boolean).join(' · ');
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
  const servers = await knownServers(options);
  if (servers.length === 0) return { status: 200, body: { items: [] } };

  const ctx = createEditingContext({ readSettings: options.readSettings, ...(options.request ? { request: options.request } : {}) });
  const jql = jqlFor(request.query.slice(0, MAX_QUERY_CHARS));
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
  const rawDescription = typeof fields.description === 'string' ? fields.description : '';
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
  const servers = await knownServers(options);
  const server = servers.find((candidate) => serverHash(candidate) === match[1]!.toLowerCase());
  if (!server) return { status: 404, body: { error: 'not-found' } };

  const ctx = createEditingContext({ readSettings: options.readSettings, ...(options.request ? { request: options.request } : {}) });
  try {
    const timeoutMs = Math.max(100, options.resolveTimeoutMs ?? 9_000);
    const raw = await ctx.runWithDeadline(timeoutMs, async () => {
      const token = await ctx.readToken(server);
      return ctx.api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}`);
    });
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
