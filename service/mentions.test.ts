import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MENTIONS_RESOLVE_PATH, MENTIONS_SEARCH_PATH, MENTION_TEXT_MAX } from '@openchamber/sdk';

import type { JiraJsonRequester } from './editing.ts';
import { createMentionServers, normalizeMentionServer } from './mention-servers.ts';
import { createMentionsHandler, type MentionsHandlerOptions } from './mentions.ts';

const origin = 'https://jira.example.com/jira';
const issue = {
  key: 'PROJ-7',
  fields: {
    summary: 'Fix login flow',
    description: 'h1. Heading\n\n* First step\n* Second step',
    status: { name: 'In Progress' },
    priority: { name: 'High' },
    assignee: { displayName: 'Mona Lisa' },
    reporter: { displayName: 'Ada Lovelace' },
    issuetype: { name: 'Bug' },
    project: { key: 'PROJ', name: 'Project One' },
    labels: ['backend', 'auth'],
    parent: { key: 'PROJ-1', fields: { summary: 'Login epic' } },
  },
};

const json = (body: unknown, status = 200) => ({
  status,
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const build = (options: {
  servers?: string[];
  settings?: Record<string, string> | null;
  request?: JiraJsonRequester;
  searchTimeoutMs?: number;
  resolveTimeoutMs?: number;
} = {}) => {
  const calls: Array<{ method: string; url: string; headers: Record<string, string> }> = [];
  const request: JiraJsonRequester = options.request ?? (async (method, url, headers) => {
    calls.push({ method, url, headers });
    const path = new URL(url).pathname;
    if (path.endsWith('/rest/api/2/search')) return json({ issues: [issue] });
    if (path.endsWith('/rest/api/2/issue/PROJ-7')) return json(issue);
    if (path.endsWith('/rest/api/2/issue/PROJ-404')) return json({ errorMessages: ['missing'] }, 404);
    if (path.endsWith('/rest/api/2/issue/PROJ-500')) return json({ errorMessages: ['boom'] }, 500);
    return json({ errorMessages: ['unexpected'] }, 500);
  });
  const handlerOptions: MentionsHandlerOptions = {
    readSettings: async () => (options.settings === undefined ? { 'editing-token': 'tok' } : options.settings) as Record<string, string>,
    servers: {
      list: () => options.servers ?? [origin],
      remember: () => {},
    },
    request,
    ...(options.searchTimeoutMs !== undefined ? { searchTimeoutMs: options.searchTimeoutMs } : {}),
    ...(options.resolveTimeoutMs !== undefined ? { resolveTimeoutMs: options.resolveTimeoutMs } : {}),
  };
  return { handler: createMentionsHandler(handlerOptions), calls };
};

const call = async (handler: ReturnType<typeof createMentionsHandler>, path: string, body: unknown) => {
  const reply = await handler(path, JSON.stringify(body));
  return reply as { status: number; body: any };
};

describe('Jira issue mentions', () => {
  test('searches issues through the editing token and maps picker rows', async () => {
    const app = build();
    const reply = await call(app.handler, MENTIONS_SEARCH_PATH, { query: 'login', directory: '/workspace/repo' });
    expect(reply.status).toBe(200);
    expect(reply.body.items).toEqual([{
      id: expect.stringMatching(/^jira:[0-9a-f]{16}:PROJ-7$/),
      title: 'PROJ-7 Fix login flow',
      subtitle: 'In Progress · High · Mona Lisa',
      url: `${origin}/browse/PROJ-7`,
    }]);
    expect(app.calls).toHaveLength(1);
    expect(app.calls[0]?.method).toBe('GET');
    expect(app.calls[0]?.headers.authorization).toBe('Bearer tok');
    const query = new URL(app.calls[0]!.url).searchParams;
    expect(query.get('jql')).toBe('statusCategory != Done AND text ~ "login" ORDER BY updated DESC');
    expect(query.get('maxResults')).toBe('20');
  });

  test('uses recent issues for an empty query and limits merged rows to 20', async () => {
    const calls: string[] = [];
    const app = build({
      servers: ['https://jira-one.example.com', 'https://jira-two.example.com/jira'],
      request: async (_method, url) => {
        calls.push(url);
        if (new URL(url).host === 'jira-one.example.com') {
          return json({ issues: Array.from({ length: 15 }, (_, index) => ({ ...issue, key: `PROJ-${index + 1}` })) });
        }
        return json({ issues: Array.from({ length: 15 }, (_, index) => ({ ...issue, key: `OPS-${index + 1}` })) });
      },
    });
    const reply = await call(app.handler, MENTIONS_SEARCH_PATH, { query: '', directory: null });
    expect(reply.status).toBe(200);
    expect(reply.body.items).toHaveLength(20);
    expect(reply.body.items[0].title).toBe('PROJ-1 Fix login flow');
    expect(reply.body.items[19].title).toBe('OPS-5 Fix login flow');
    expect(new URL(calls[0]!).searchParams.get('jql')).toBe('statusCategory != Done ORDER BY updated DESC');
  });

  test('applies the shared @ scope contract with comma-separated Jira filters', async () => {
    const searchJql = async (query: string): Promise<{ jql: string; items: any[]; calls: number }> => {
      const app = build();
      const reply = await call(app.handler, MENTIONS_SEARCH_PATH, { query });
      return {
        jql: app.calls.length > 0 ? new URL(app.calls[0]!.url).searchParams.get('jql') ?? '' : '',
        items: reply.body.items,
        calls: app.calls.length,
      };
    };
    const other = await searchJql('pr:is:open,blubber');
    expect(other).toEqual({ jql: '', items: [], calls: 0 });
    expect((await searchJql('PR:85')).calls).toBe(0);

    expect((await searchJql('jira:is:open,ee')).jql)
      .toBe('statusCategory != Done AND text ~ "ee" ORDER BY updated DESC');
    expect((await searchJql('JIRA:PROJ-123')).jql)
      .toBe('key = "PROJ-123" ORDER BY updated DESC');
    expect((await searchJql('jira:is:all,project:orbit,assignee:me,ee')).jql)
      .toBe('project = "ORBIT" AND assignee = currentUser() AND text ~ "ee" ORDER BY updated DESC');
    expect((await searchJql('jira:assignee:unassigned,reporter:ada,status:Open,type:Bug,priority:High,label:auth,title:login,desc:flow')).jql)
      .toBe('statusCategory != Done AND assignee is EMPTY AND reporter = "ada" AND status = "Open" AND issuetype = "Bug" AND priority = "High" AND labels = "auth" AND summary ~ "login" AND description ~ "flow" ORDER BY updated DESC');
    expect((await searchJql('jira:is:done,key:OPS-9')).jql)
      .toBe('statusCategory = Done AND key = "OPS-9" ORDER BY updated DESC');
    expect((await searchJql('jira:is:inprogress,ee')).jql)
      .toBe('statusCategory = "In Progress" AND text ~ "ee" ORDER BY updated DESC');
    expect((await searchJql('is:open,login')).jql)
      .toBe('statusCategory != Done AND text ~ "is:open" AND text ~ "login" ORDER BY updated DESC');
  });

  test('discovers servers from the per-server token map and ignores malformed searches', async () => {
    const servers = ['https://jira-one.example.com', 'https://jira-two.example.com/jira'];
    const app = build({
      servers: [],
      settings: { 'editing-tokens': JSON.stringify({ [servers[0]!]: 'one', [servers[1]!]: 'two' }) },
      request: async (_method, url) => json({ issues: [{ ...issue, key: new URL(url).host.includes('two') ? 'TWO-1' : 'ONE-1' }] }),
    });
    const reply = await call(app.handler, MENTIONS_SEARCH_PATH, { query: 'login' });
    expect(reply.body.items.map((item: any) => item.title)).toEqual(['ONE-1 Fix login flow', 'TWO-1 Fix login flow']);
    expect((await app.handler(MENTIONS_SEARCH_PATH, '{bad')).status).toBe(400);
    expect((await call(app.handler, MENTIONS_SEARCH_PATH, { query: 7 })).status).toBe(400);
  });

  test('returns no rows when no server or token is available and tolerates invalid settings', async () => {
    const noServer = build({ servers: [] });
    expect((await call(noServer.handler, MENTIONS_SEARCH_PATH, { query: 'login' })).body).toEqual({ items: [] });
    const noToken = build({ settings: {} });
    expect((await call(noToken.handler, MENTIONS_SEARCH_PATH, { query: 'login' })).body).toEqual({ items: [] });
    const invalidSettings = build({ settings: null as unknown as Record<string, string> });
    expect((await call(invalidSettings.handler, MENTIONS_SEARCH_PATH, { query: 'login' })).body).toEqual({ items: [] });
    const search = await call(build().handler, MENTIONS_SEARCH_PATH, { query: 'login' });
    const id = search.body.items[0].id as string;
    expect((await call(invalidSettings.handler, MENTIONS_RESOLVE_PATH, { id })).status).toBe(503);
  });

  test('shows the priority in picker rows even when it is the default Medium value', async () => {
    const medium = { ...issue, fields: { ...issue.fields, priority: { name: 'Medium' } } };
    const app = build({ request: async () => json({ issues: [medium] }) });
    const reply = await call(app.handler, MENTIONS_SEARCH_PATH, { query: 'login' });
    expect(reply.body.items[0].subtitle).toBe('In Progress · Medium · Mona Lisa');
  });

  test('resolves a picked issue into metadata and converted description text', async () => {
    const app = build();
    const search = await call(app.handler, MENTIONS_SEARCH_PATH, { query: 'login' });
    const id = search.body.items[0].id as string;
    const resolved = await call(app.handler, MENTIONS_RESOLVE_PATH, { id });
    expect(resolved.status).toBe(200);
    const text = resolved.body.text as string;
    expect(text).toContain('Jira issue PROJ-7: Fix login flow');
    expect(text).toContain(`URL: ${origin}/browse/PROJ-7`);
    expect(text).toContain('Project: Project One (PROJ)');
    expect(text).toContain('Type: Bug. Status: In Progress. Priority: High.');
    expect(text).toContain('Assignee: Mona Lisa. Reporter: Ada Lovelace.');
    expect(text).toContain('Labels: backend, auth');
    expect(text).toContain('Parent: PROJ-1 — Login epic');
    expect(text).toContain('# Heading');
    expect(text).toContain('- First step');
  });

  test('clips long mention text without losing the issue header and reports resolve failures', async () => {
    const longIssue = { ...issue, fields: { ...issue.fields, description: 'x'.repeat(30_000) } };
    const app = build({
      request: async (_method, url) => {
        if (url.endsWith('/rest/api/2/issue/PROJ-7')) return json(longIssue);
        if (url.endsWith('/rest/api/2/issue/PROJ-8')) return json({ key: 'OTHER-9', fields: {} });
        if (url.endsWith('/rest/api/2/issue/PROJ-9')) return json([]);
        if (url.endsWith('/rest/api/2/issue/PROJ-404')) return json({ errorMessages: ['missing'] }, 404);
        if (url.endsWith('/rest/api/2/issue/PROJ-500')) return json({ errorMessages: ['boom'] }, 500);
        return json({ issues: [issue] });
      },
    });
    const search = await call(app.handler, MENTIONS_SEARCH_PATH, { query: 'login' });
    const id = search.body.items[0].id as string;
    const hash = id.split(':')[1];
    const resolved = await call(app.handler, MENTIONS_RESOLVE_PATH, { id });
    expect(resolved.status).toBe(200);
    expect(resolved.body.text.length).toBeLessThanOrEqual(MENTION_TEXT_MAX);
    expect(resolved.body.text).toContain('Jira issue PROJ-7: Fix login flow');
    expect(resolved.body.text).toContain('…');
    expect((await call(app.handler, MENTIONS_RESOLVE_PATH, { id: `jira:${hash}:PROJ-404` })).status).toBe(404);
    expect((await call(app.handler, MENTIONS_RESOLVE_PATH, { id: `jira:${hash}:PROJ-500` })).status).toBe(502);
    expect((await call(app.handler, MENTIONS_RESOLVE_PATH, { id: `jira:${hash}:PROJ-8` })).status).toBe(502);
    expect((await call(app.handler, MENTIONS_RESOLVE_PATH, { id: `jira:${hash}:PROJ-9` })).status).toBe(502);
    expect((await call(app.handler, MENTIONS_RESOLVE_PATH, { id: 'jira:0000000000000000:PROJ-7' })).status).toBe(404);
    expect((await call(app.handler, MENTIONS_RESOLVE_PATH, { id: 'bad' })).status).toBe(404);
    expect((await app.handler(MENTIONS_RESOLVE_PATH, '{bad')).status).toBe(400);
    expect((await call(app.handler, MENTIONS_RESOLVE_PATH, {})).status).toBe(400);
    const noToken = build({ settings: {} });
    expect((await call(noToken.handler, MENTIONS_RESOLVE_PATH, { id })).status).toBe(503);
  });
});

describe('Jira mention server memory', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  test('normalizes and persists HTTPS Jira servers, newest first', () => {
    dir = mkdtempSync(join(tmpdir(), 'jira-mentions-'));
    expect(normalizeMentionServer('https://jira.example.com/jira/')).toBe('https://jira.example.com/jira');
    expect(normalizeMentionServer('http://jira.example.com')).toBeNull();
    expect(normalizeMentionServer('https://user:pass@jira.example.com')).toBeNull();
    const store = createMentionServers(dir);
    store.remember('https://jira-one.example.com/jira/');
    store.remember('https://jira-two.example.com');
    store.remember('https://jira-one.example.com/jira');
    expect(store.list()).toEqual(['https://jira-one.example.com/jira', 'https://jira-two.example.com']);
    expect(createMentionServers(dir).list()).toEqual(['https://jira-one.example.com/jira', 'https://jira-two.example.com']);
    for (let index = 3; index <= 10; index += 1) store.remember(`https://jira-${index}.example.com`);
    expect(store.list()).toHaveLength(8);
    expect(store.list()[0]).toBe('https://jira-10.example.com');
    expect(store.list()).not.toContain('https://jira-one.example.com/jira');
    writeFileSync(join(dir, 'jira-mention-servers.json'), '{bad');
    expect(createMentionServers(dir).list()).toEqual([]);
  });
});
