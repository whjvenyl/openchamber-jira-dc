import { describe, expect, test } from 'bun:test';
import { TrackerOutboundError, type SourceControlOutboundRequest, type SourceControlOutboundResponse, type TrackerOutbound, type TrackerProviderRequest, type TrackerProviderResult } from '@openchamber/sdk';
import { trackerProviderSchemasV1 } from '@openchamber/sdk/schemas';

import { createJiraTrackerProvider } from './provider.ts';

const instance = 'https://jira.example.com';
const session = { instance, handle: 'call-handle', account: { id: 'JIRAUSER1000', login: 'mona' } };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): SourceControlOutboundResponse => ({
  status,
  headers,
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const setup = (handler: (request: SourceControlOutboundRequest) => SourceControlOutboundResponse | Promise<SourceControlOutboundResponse>) => {
  const calls: SourceControlOutboundRequest[] = [];
  const outbound: TrackerOutbound = {
    request: async (_handle, request) => {
      calls.push(request);
      return handler(request);
    },
  };
  const provider = createJiraTrackerProvider({ outbound });
  const ask = async (method: string, input: Record<string, unknown> = {}, callSession: Record<string, unknown> = session): Promise<TrackerProviderResult> => {
    const raw = await provider.handle(JSON.stringify({
      v: 1,
      requestId: 'req-1',
      provider: 'ext-jira-datacenter',
      method,
      session: callSession,
      input,
    } as unknown as TrackerProviderRequest));
    if (!raw) throw new Error('request was not accepted');
    return raw;
  };
  return { calls, provider, ask };
};

const assertShape = <M extends keyof typeof trackerProviderSchemasV1.data>(method: M, result: TrackerProviderResult) => {
  expect(result.ok).toBe(true);
  expect(result.ok ? trackerProviderSchemasV1.data[method].safeParse((result as { data: unknown }).data).success : false).toBe(true);
};

const issueFixture = (overrides: Record<string, unknown> = {}) => ({
  id: '10001',
  key: 'PROJ-1',
  fields: {
    summary: 'Fix login timeout',
    description: 'Steps to reproduce',
    status: { id: '1', name: 'Open', statusCategory: { key: 'new', name: 'To Do' } },
    priority: { name: 'High' },
    labels: ['backend', 'urgent'],
    assignee: { displayName: 'Mona Lisa', avatarUrls: { '48x48': `${instance}/avatar.png` } },
    project: { id: '10', key: 'PROJ', name: 'Project One' },
    updated: '2026-01-02T03:04:05.000+0000',
    parent: {
      id: '10000',
      key: 'PROJ-0',
      fields: {
        summary: 'Parent task',
        status: { id: '1', name: 'Open', statusCategory: { key: 'new', name: 'To Do' } },
        project: { id: '10', key: 'PROJ', name: 'Project One' },
      },
    },
    subtasks: [
      {
        id: '10002',
        key: 'PROJ-2',
        fields: {
          summary: 'Add tests',
          status: { id: '2', name: 'Done', statusCategory: { key: 'done', name: 'Done' } },
          project: { id: '10', key: 'PROJ', name: 'Project One' },
        },
      },
      {
        id: '10003',
        key: 'PROJ-3',
        fields: {
          summary: 'Update docs',
          status: { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate', name: 'In Progress' } },
          project: { id: '10', key: 'PROJ', name: 'Project One' },
        },
      },
    ],
  },
  ...overrides,
});

describe('Jira Data Center tracker provider', () => {
  test('probes Jira DC and refuses Jira Cloud', async () => {
    const server = setup(() => json({ version: '9.12.0', deploymentType: 'Server' }));
    const probe = await server.ask('auth.probe');
    assertShape('auth.probe', probe);
    expect(probe).toEqual({ ok: true, data: { supported: true, version: '9.12.0' } });
    expect(server.calls[0]).toMatchObject({ method: 'GET', path: '/rest/api/2/serverInfo' });

    const cloud = setup(() => json({ version: '1001.0.0', deploymentType: 'Cloud' }));
    const cloudProbe = await cloud.ask('auth.probe');
    expect(cloudProbe).toMatchObject({ ok: true, data: { supported: false } });
    expect(cloudProbe.ok && cloudProbe.data).toMatchObject({ message: expect.stringContaining('Jira Cloud') });

    const authRequired = setup(() => json({}, 401));
    expect(await authRequired.ask('auth.probe')).toEqual({
      ok: true,
      data: { supported: true, message: 'Jira is reachable; connect the account.' },
    });

    const unreachable = setup(() => { throw new TrackerOutboundError('offline', 'HOST_UNAVAILABLE', 0); });
    expect(await unreachable.ask('auth.probe')).toMatchObject({ ok: true, data: { supported: false } });
  });

  test('verifies the account and requires browseable projects', async () => {
    const ok = setup((request) => {
      if (request.path === '/rest/api/2/serverInfo') return json({ version: '9.12.0', deploymentType: 'Server' });
      if (request.path === '/rest/api/2/myself') {
        return json({
          key: 'JIRAUSER1000',
          name: 'mona',
          displayName: 'Mona Lisa',
          emailAddress: 'mona@example.com',
          avatarUrls: { '48x48': `${instance}/avatar.png` },
        });
      }
      if (request.path === '/rest/api/2/project/search') return json({ values: [{ key: 'PROJ' }] });
      return json({ message: 'unexpected' }, 500);
    });
    const result = await ok.ask('auth.verify');
    assertShape('auth.verify', result);
    expect(result).toEqual({
      ok: true,
      data: {
        account: {
          id: 'JIRAUSER1000',
          login: 'mona',
          name: 'Mona Lisa',
          avatarUrl: `${instance}/avatar.png`,
        },
      },
    });

    const noProjects = setup((request) => {
      if (request.path === '/rest/api/2/serverInfo') return json({ version: '9.12.0' });
      if (request.path === '/rest/api/2/myself') return json({ key: 'JIRAUSER1000', name: 'mona' });
      if (request.path === '/rest/api/2/project/search') return json({ values: [] });
      return json({ message: 'unexpected' }, 500);
    });
    expect(await noProjects.ask('auth.verify')).toMatchObject({
      ok: false,
      error: { status: 403, code: 'NO_PROJECT_ACCESS' },
    });

    const cloud = setup((request) => request.path === '/rest/api/2/serverInfo' ? json({ deploymentType: 'Cloud' }) : json({}, 500));
    expect(await cloud.ask('auth.verify')).toMatchObject({ ok: false, error: { status: 400, code: 'UNSUPPORTED_SITE' } });
  });

  test('lists issues with JQL filters, priorities and cursor pagination', async () => {
    const app = setup((request) => {
      if (request.path === '/rest/api/2/priority') return json([{ name: 'High' }, { name: 'Major' }, { name: 'Low' }]);
      if (request.path === '/rest/api/2/search') {
        if (request.query?.startAt === '1') return json({ issues: [], total: 1, startAt: 1, maxResults: 50 });
        return json({ issues: [issueFixture()], total: 2, startAt: 0, maxResults: 50 });
      }
      return json({ message: 'unexpected' }, 500);
    });
    const first = await app.ask('items.list', {
      state: 'open',
      people: 'me',
      priority: 'high',
      containerId: 'proj',
      query: 'login',
    });
    assertShape('items.list', first);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstData = first.data as { items: any[]; cursor: string | null; hasMore: boolean };
    expect(firstData.items[0]).toMatchObject({
      id: 'PROJ-1',
      identifier: 'PROJ-1',
      title: 'Fix login timeout',
      url: `${instance}/browse/PROJ-1`,
      state: { id: '1', name: 'Open', category: 'todo' },
      priority: 'high',
      labels: [{ id: 'backend', name: 'backend', color: null }, { id: 'urgent', name: 'urgent', color: null }],
      assignee: { name: 'Mona Lisa', avatarUrl: `${instance}/avatar.png` },
      container: { id: 'PROJ', key: 'PROJ', name: 'Project One', kind: 'project' },
      updatedAt: '2026-01-02T03:04:05.000+0000',
    });
    expect(firstData.cursor).toBe('1');
    expect(firstData.hasMore).toBe(true);
    const search = app.calls.find((call) => call.path === '/rest/api/2/search');
    expect(search?.query?.jql).toContain('project = "PROJ"');
    expect(search?.query?.jql).toContain('statusCategory != Done');
    expect(search?.query?.jql).toContain('assignee = currentUser()');
    expect(search?.query?.jql).toContain('priority in ("High", "Major")');
    expect(search?.query?.jql).toContain('summary ~ "login"');

    const second = await app.ask('items.list', {
      state: 'open', people: 'me', priority: 'high', containerId: 'proj', query: 'login', cursor: '1',
    });
    expect(second).toEqual({ ok: true, data: { items: [], cursor: null, hasMore: false } });
    expect(app.calls.filter((call) => call.path === '/rest/api/2/priority')).toHaveLength(1);

    const invalid = await app.ask('items.list', { state: 'bogus', people: 'any', priority: 'all', containerId: null });
    expect(invalid).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });
  });

  test('reads issue details with parent, children, progress and comments', async () => {
    const app = setup((request) => {
      if (request.path === '/rest/api/2/issue/PROJ-1') return json(issueFixture());
      if (request.path === '/rest/api/2/issue/PROJ-1/comment') {
        return json({ comments: [{ id: 7, body: 'Looks good', author: { displayName: 'Linus' }, created: '2026-01-03T00:00:00.000+0000' }] });
      }
      return json({ message: 'not found' }, 404);
    });
    const result = await app.ask('items.get', { id: 'proj-1' });
    assertShape('items.get', result);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const item = (result.data as { item: any }).item;
    expect(item).toMatchObject({
      id: 'PROJ-1',
      description: 'Steps to reproduce',
      parent: { id: 'PROJ-0', identifier: 'PROJ-0', title: 'Parent task' },
      children: [
        { id: 'PROJ-2', title: 'Add tests', state: { category: 'done' } },
        { id: 'PROJ-3', title: 'Update docs', state: { category: 'in-progress' } },
      ],
      progress: { total: 2, done: 1, more: false },
      comments: [{ id: '7', body: 'Looks good', author: { name: 'Linus', avatarUrl: null } }],
    });
    expect(await app.ask('items.get', { id: 'PROJ-404' })).toEqual({ ok: true, data: { item: null } });
    expect(await app.ask('items.get', { id: 'not-a-key' })).toEqual({ ok: true, data: { item: null } });
  });

  test('updates state through workflow transitions', async () => {
    let status = { id: '1', name: 'Open', statusCategory: { key: 'new', name: 'To Do' } };
    const app = setup((request) => {
      if (request.path === '/rest/api/2/issue/PROJ-1' && request.method === 'GET') {
        return json({ ...issueFixture(), fields: { ...issueFixture().fields, status } });
      }
      if (request.path === '/rest/api/2/issue/PROJ-1/transitions' && request.method === 'GET') {
        return json({
          transitions: [
            { id: '21', name: 'Start progress', to: { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
          ],
        });
      }
      if (request.path === '/rest/api/2/issue/PROJ-1/transitions' && request.method === 'POST') {
        status = { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate', name: 'In Progress' } };
        return { status: 204, headers: {}, body: '' };
      }
      if (request.path === '/rest/api/2/issue/PROJ-1/comment') return json({ comments: [] });
      return json({ message: 'unexpected' }, 500);
    });
    const updated = await app.ask('items.updateState', { id: 'PROJ-1', stateId: '3' });
    assertShape('items.updateState', updated);
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect((updated.data as { item: any }).item.state).toMatchObject({ id: '3', name: 'In Progress', category: 'in-progress' });
    expect(app.calls.find((call) => call.method === 'POST')?.body).toBe(JSON.stringify({ transition: { id: '21' } }));

    const noopBefore = app.calls.length;
    const noop = await app.ask('items.updateState', { id: 'PROJ-1', stateId: '3' });
    expect(noop.ok).toBe(true);
    expect(app.calls.slice(noopBefore).some((call) => call.method === 'POST')).toBe(false);

    const unavailable = await app.ask('items.updateState', { id: 'PROJ-1', stateId: '99' });
    expect(unavailable).toMatchObject({ ok: false, error: { status: 409, code: 'TRANSITION_NOT_FOUND' } });
  });

  test('lists containers, states and live summaries, and creates comments', async () => {
    const app = setup((request) => {
      if (request.path === '/rest/api/2/project') return json([
        { id: '10', key: 'PROJ', name: 'Project One' },
        { id: '20', key: 'ABC', name: 'Alpha' },
      ]);
      if (request.path === '/rest/api/2/project/PROJ/statuses') {
        return json([
          { id: '1', name: 'Bug', statuses: [{ id: '1', name: 'Open', statusCategory: { key: 'new' } }] },
          { id: '2', name: 'Task', statuses: [{ id: '1', name: 'Open', statusCategory: { key: 'new' } }, { id: '2', name: 'Done', statusCategory: { key: 'done' } }] },
        ]);
      }
      if (request.path === '/rest/api/2/search') {
        return json({
          issues: [
            { ...issueFixture(), fields: { ...issueFixture().fields, status: { id: '2', name: 'Done', statusCategory: { key: 'done' } } } },
          ],
        });
      }
      if (request.path === '/rest/api/2/issue/PROJ-1/comment' && request.method === 'POST') return json({ id: '55' });
      if (request.path === '/rest/api/2/issue/PROJ-2/comment' && request.method === 'POST') return json({ message: 'gone' }, 404);
      if (request.path === '/rest/api/2/issue/PROJ-1/comment' && request.method === 'GET') return json({ comments: [] });
      return json({ message: 'unexpected' }, 500);
    });

    const containers = await app.ask('containers.list');
    assertShape('containers.list', containers);
    expect(containers).toEqual({
      ok: true,
      data: {
        containers: [
          { id: 'ABC', key: 'ABC', name: 'Alpha', kind: 'project' },
          { id: 'PROJ', key: 'PROJ', name: 'Project One', kind: 'project' },
        ],
      },
    });

    const states = await app.ask('states.list', { containerId: 'proj' });
    assertShape('states.list', states);
    expect(states).toEqual({
      ok: true,
      data: {
        states: [
          { id: '1', name: 'Open', category: 'todo', position: 0 },
          { id: '2', name: 'Done', category: 'done', position: 1 },
        ],
      },
    });

    const live = await app.ask('items.liveSummaries', { identifiers: ['PROJ-1', 'PROJ-404', 'bad'] });
    assertShape('items.liveSummaries', live);
    expect(live).toEqual({
      ok: true,
      data: { items: [{ identifier: 'PROJ-1', title: 'Fix login timeout', state: { name: 'Done', category: 'done' } }] },
    });

    const comment = await app.ask('comments.create', { identifier: 'PROJ-1', body: 'Hello' });
    assertShape('comments.create', comment);
    expect(comment).toEqual({ ok: true, data: { comment: { id: '55' } } });
    expect(app.calls.find((call) => call.method === 'POST' && call.path.includes('/comment'))?.body).toBe(JSON.stringify({ body: 'Hello' }));
    expect(await app.ask('comments.create', { identifier: 'PROJ-2', body: 'Hello' })).toEqual({ ok: true, data: { comment: null } });
    expect(await app.ask('comments.create', { identifier: 'PROJ-1', body: '   ' })).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });

    expect(await app.ask('filters.list')).toEqual({ ok: true, data: { filters: [] } });
    expect(await app.ask('auth.status', {}, { instance: null, handle: 'h', account: null })).toEqual({ ok: true, data: { account: null } });
  });

  test('returns malformed-answer and outbound failures as tracker errors', async () => {
    const malformed = setup((request) => request.path === '/rest/api/2/project' ? json('<html>') : json({}, 500));
    expect(await malformed.ask('containers.list')).toEqual({
      ok: false,
      error: { message: 'Jira answered with something other than JSON.', status: 502, code: 'JIRA_MALFORMED' },
    });

    const wrongShape = setup(() => json(null));
    expect(await wrongShape.ask('containers.list')).toMatchObject({ ok: false, error: { status: 502, code: 'JIRA_MALFORMED' } });

    const refused = setup(() => json({ errorMessages: ['Permission denied'], errors: { project: 'Cannot browse' } }, 403));
    expect(await refused.ask('containers.list')).toMatchObject({
      ok: false,
      error: { status: 403, code: 'JIRA_FORBIDDEN', message: expect.stringContaining('Permission denied project: Cannot browse') },
    });

    const offline = setup(() => { throw new TrackerOutboundError('Host refused', 'OUTBOUND_REFUSED', 403); });
    expect(await offline.ask('containers.list')).toMatchObject({
      ok: false,
      error: { status: 403, code: 'OUTBOUND_REFUSED', message: 'Host refused' },
    });
    expect(await offline.provider.handle('not json')).toBeNull();
  });
});
