import { describe, expect, test } from 'bun:test';
import { TRACKER_PROVIDER_RESPONSE_MAX, TrackerOutboundError, type SourceControlOutboundRequest, type SourceControlOutboundResponse, type TrackerOutbound, type TrackerProviderRequest, type TrackerProviderResult } from '@openchamber/sdk';
import { trackerProviderSchemasV1 } from '@openchamber/sdk/schemas';

import { createJiraTrackerProvider } from '../provider.ts';
import type { AvatarFetcher } from '../jira/avatar.ts';

const instance = 'https://jira.example.com';
const session = { instance, handle: 'call-handle', account: { id: 'JIRAUSER1000', login: 'mona' } };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): SourceControlOutboundResponse => ({
  status,
  headers,
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const setup = (
  handler: (request: SourceControlOutboundRequest) => SourceControlOutboundResponse | Promise<SourceControlOutboundResponse>,
  options: { avatarFetch?: AvatarFetcher; readSettings?: () => Promise<Record<string, string>>; rememberServer?: (server: string) => void; timeoutMs?: number } = {},
) => {
  const calls: SourceControlOutboundRequest[] = [];
  const outbound: TrackerOutbound = {
    request: async (_handle, request) => {
      calls.push(request);
      return handler(request);
    },
  };
  const provider = createJiraTrackerProvider({
    outbound,
    avatarFetch: options.avatarFetch ?? (async () => null),
    ...(options.readSettings ? { readSettings: options.readSettings } : {}),
    ...(options.rememberServer ? { rememberServer: options.rememberServer } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });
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
  test('remembers the Jira instance seen on tracker calls', async () => {
    const seen: string[] = [];
    const { ask } = setup(() => json({}), { rememberServer: (server) => seen.push(server) });
    const result = await ask('items.get', { id: 'not-a-key' });
    expect(result.ok).toBe(true);
    expect(seen).toEqual([instance]);
  });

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
          avatarUrls: { '48x48': '/secure/useravatar?size=small&ownerId=mona&avatarId=1' },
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
          avatarUrl: expect.stringMatching(/^data:image\/svg\+xml;base64,/),
        },
      },
    });
    if (result.ok) {
      expect((result.data as { account: { avatarUrl: string } }).account.avatarUrl.length).toBeLessThanOrEqual(2_048);
    }
    const withImage = setup((request) => {
      if (request.path === '/rest/api/2/serverInfo') return json({ version: '9.12.0', deploymentType: 'Server' });
      if (request.path === '/rest/api/2/myself') {
        return json({
          key: 'JIRAUSER1000', name: 'mona', displayName: 'Mona Lisa',
          avatarUrls: { '48x48': '/secure/useravatar?ownerId=mona&avatarId=1' },
        });
      }
      if (request.path === '/rest/api/2/project/search') return json({ values: [{ key: 'PROJ' }] });
      return json({}, 500);
    }, {
      avatarFetch: async () => ({ bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]), contentType: 'image/png' }),
    });
    expect(await withImage.ask('auth.verify')).toMatchObject({
      ok: true,
      data: { account: { avatarUrl: 'data:image/png;base64,iVBORw==' } },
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
      assignee: { name: 'Mona Lisa', avatarUrl: expect.stringMatching(/^data:image\/svg\+xml;base64,/) },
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
    expect(search?.query?.jql).toContain('text ~ "login"');

    const second = await app.ask('items.list', {
      state: 'open', people: 'me', priority: 'high', containerId: 'proj', query: 'login', cursor: '1',
    });
    expect(second).toEqual({ ok: true, data: { items: [], cursor: null, hasMore: false } });
    expect(app.calls.filter((call) => call.path === '/rest/api/2/priority')).toHaveLength(1);

    const invalid = await app.ask('items.list', { state: 'bogus', people: 'any', priority: 'all', containerId: null });
    expect(invalid).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });
  });

  test('applies an explicit assignee clause from the panel query', async () => {
    const jql: string[] = [];
    const app = setup((request) => {
      if (request.path === '/rest/api/2/search') {
        jql.push(request.query?.jql ?? '');
        return json({ issues: [], total: 0, startAt: 0, maxResults: 50 });
      }
      return json({ message: 'unexpected' }, 500);
    });
    const plain = await app.ask('items.list', {
      state: 'all', people: 'any', priority: 'all', containerId: null,
      query: 'login assignee = "mona"',
    });
    expect(plain.ok).toBe(true);
    expect(jql[0]).toContain('assignee = "mona"');
    expect(jql[0]).toContain('text ~ "login"');

    const natural = await app.ask('items.list', {
      state: 'open', people: 'any', priority: 'all', containerId: null,
      query: 'my open bugs assignee = "mona"',
    });
    expect(natural.ok).toBe(true);
    expect(jql[1]).toContain('assignee = "mona"');
    expect(jql[1]).not.toContain('currentUser()');
    expect(jql[1]).toContain('issuetype = Bug');
    expect(jql[1]).toContain('statusCategory != Done');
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
      comments: [{ id: '7', body: 'Looks good', author: { name: 'Linus', avatarUrl: expect.stringMatching(/^data:image\/svg\+xml;base64,/) } }],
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
    expect((unavailable as { error: { message: string } }).error.message).toContain('Allowed from the current status: In Progress.');
  });

  test('lists containers, states and live summaries, and creates comments', async () => {
    const app = setup((request) => {
      if (request.path === '/rest/api/2/project/search') return json({
        startAt: 0,
        maxResults: 100,
        total: 7,
        isLast: true,
        values: [
          { id: '10', key: 'PROJ', name: 'Project One' },
          { id: '20', key: 'ABC', name: 'Alpha' },
          { id: '30', key: 'ARC', name: 'Archived One', archived: true },
          { id: '40', key: 'MINE', name: ' My Project ', lead: { name: 'mona' } },
          { id: '50', key: 'SPACE', name: ' Zeta' },
          { id: '60', key: 'REC', name: 'Recent One' },
          { id: '70', key: 'ORBIT', name: 'Orbit Platform' },
        ],
      });
      if (request.path === '/rest/api/2/project/recent') return json([
        { id: '60', key: 'REC', name: 'Recent One' },
      ]);
      if (request.path === '/rest/api/2/search') {
        if (request.query?.jql?.includes('assignee = currentUser()')) {
          return json({ issues: [{ fields: { project: { id: '70', key: 'ORBIT', name: 'Orbit Platform' } } }] });
        }
        if (request.query?.jql?.includes('lastViewed')) {
          return json({ issues: [{ fields: { project: { id: '50', key: 'SPACE', name: ' Zeta' } } }] });
        }
        return json({
          issues: [
            { ...issueFixture(), fields: { ...issueFixture().fields, status: { id: '2', name: 'Done', statusCategory: { key: 'done' } } } },
          ],
        });
      }
      if (request.path === '/rest/api/2/project/PROJ/statuses') {
        return json([
          { id: '1', name: 'Bug', statuses: [{ id: '1', name: 'Open', statusCategory: { key: 'new' } }] },
          { id: '2', name: 'Task', statuses: [{ id: '1', name: 'Open', statusCategory: { key: 'new' } }, { id: '2', name: 'Done', statusCategory: { key: 'done' } }] },
        ]);
      }
      if (request.path === '/rest/api/2/issue/PROJ-1/comment' && request.method === 'POST') return json({ id: '55' });
      if (request.path === '/rest/api/2/issue/PROJ-2/comment' && request.method === 'POST') return json({ message: 'gone' }, 404);
      if (request.path === '/rest/api/2/issue/PROJ-1/comment' && request.method === 'GET') return json({ comments: [] });
      if (request.path === '/rest/api/2/filter/favourite') return json([]);
      return json({ message: 'unexpected' }, 500);
    });

    const containers = await app.ask('containers.list');
    assertShape('containers.list', containers);
    expect(containers).toEqual({
      ok: true,
      data: {
        containers: [
          { id: 'REC', key: 'REC', name: 'Recent One', kind: 'project' },
          { id: 'SPACE', key: 'SPACE', name: 'Zeta', kind: 'project' },
          { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform', kind: 'project' },
          { id: 'MINE', key: 'MINE', name: 'My Project', kind: 'project' },
          { id: 'ABC', key: 'ABC', name: 'Alpha', kind: 'project' },
          { id: 'PROJ', key: 'PROJ', name: 'Project One', kind: 'project' },
          { id: 'ARC', key: 'ARC', name: 'Archived One', kind: 'project' },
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

  test('lists saved filters and applies a saved filter scope', async () => {
    const app = setup((request) => {
      if (request.path === '/rest/api/2/filter/favourite') {
        return json([
          { id: 10001, name: 'My open' },
          { id: '10002', name: ' Team ' },
          { id: 10001, name: 'Duplicate' },
          { id: 10003, name: '' },
        ]);
      }
      if (request.path === '/rest/api/2/search') return json({ issues: [], total: 0 });
      return json({}, 500);
    });
    const filters = await app.ask('filters.list');
    assertShape('filters.list', filters);
    expect(filters).toEqual({
      ok: true,
      data: { filters: [{ id: '10001', name: 'My open' }, { id: '10002', name: 'Team' }] },
    });

    const listed = await app.ask('items.list', {
      state: 'all', people: 'any', priority: 'all', containerId: null, savedFilter: '10001',
    });
    assertShape('items.list', listed);
    expect(listed.ok).toBe(true);
    const search = app.calls.find((call) => call.path === '/rest/api/2/search');
    expect(search?.query?.jql).toContain('filter = "10001"');

    const invalid = await app.ask('items.list', {
      state: 'all', people: 'any', priority: 'all', containerId: null, savedFilter: 'not-a-number',
    });
    expect(invalid).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });

    const legacy = setup((request) => {
      if (request.path === '/rest/api/2/filter/favourite') return json({}, 404);
      if (request.path === '/rest/api/2/filter/my') return json([{ id: 7, name: 'Mine' }]);
      return json({}, 500);
    });
    expect(await legacy.ask('filters.list')).toEqual({ ok: true, data: { filters: [{ id: '7', name: 'Mine' }] } });
  });

  test('renders custom field rows and converts wiki markup for descriptions and comments', async () => {
    const fields = {
      ...issueFixture().fields,
      description: 'h3. Steps\n*bold* [link|https://example.com]',
      customfield_10005: ['Sprint 4'],
      customfield_10002: 5,
      duedate: '2026-02-01',
      components: [{ name: 'API' }],
      fixVersions: [{ name: '1.0' }],
    };
    const app = setup((request) => {
      if (request.path === '/rest/api/2/field') {
        return json([
          { id: 'customfield_10005', name: 'Sprint', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint', type: 'array' } },
          { id: 'customfield_10002', name: 'Story Points', schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float', type: 'number' } },
          { id: 'customfield_10006', name: 'Epic Link', schema: { custom: 'com.pyxis.greenhopper.jira:gh-epic-link', type: 'any' } },
        ]);
      }
      if (request.path === '/rest/api/2/search') return json({ issues: [{ ...issueFixture(), fields }], total: 1 });
      if (request.path === '/rest/api/2/issue/PROJ-1') return json({ ...issueFixture(), fields });
      if (request.path === '/rest/api/2/issue/PROJ-1/comment') {
        if (request.method === 'POST') return json({ id: '55' });
        return json({
          comments: [{
            id: 7,
            body: 'h2. Notes\n*[OpenChamber|https://example.com]*',
            author: { displayName: 'Linus' },
            created: '2026-01-03T00:00:00.000+0000',
          }],
        });
      }
      return json({}, 500);
    });
    const expectedRows = [
      { id: 'sprint', label: 'Sprint', value: 'Sprint 4' },
      { id: 'story-points', label: 'Story points', value: '5' },
      { id: 'due-date', label: 'Due date', value: '2026-02-01' },
      { id: 'components', label: 'Components', value: 'API' },
      { id: 'fix-version', label: 'Fix version', value: '1.0' },
    ];

    const listed = await app.ask('items.list', { state: 'open', people: 'any', priority: 'all', containerId: null });
    assertShape('items.list', listed);
    expect(listed.ok && (listed.data as { items: any[] }).items[0].fields).toEqual(expectedRows);
    const search = app.calls.find((call) => call.path === '/rest/api/2/search');
    expect(search?.query?.fields).toContain('customfield_10005');
    expect(search?.query?.fields).toContain('customfield_10002');
    expect(search?.query?.fields).toContain('duedate');

    const detail = await app.ask('items.get', { id: 'PROJ-1' });
    assertShape('items.get', detail);
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    const item = (detail.data as { item: any }).item;
    expect(item.fields).toEqual(expectedRows);
    expect(item.description).toBe('### Steps\n**bold** [link](https://example.com)');
    expect(item.comments[0].body).toBe('## Notes\n**[OpenChamber](https://example.com)**');

    const comment = await app.ask('comments.create', { identifier: 'PROJ-1', body: '**Bold** [link](https://example.com)' });
    expect(comment).toEqual({ ok: true, data: { comment: { id: '55' } } });
    expect(app.calls.find((call) => call.method === 'POST' && call.path.includes('/comment'))?.body)
      .toBe(JSON.stringify({ body: '*Bold* [link|https://example.com]' }));
  });

  test('lists agile boards and active sprints and scopes issues and states by them', async () => {
    const app = setup((request) => {
      if (request.path === '/rest/api/2/project/search') return json({ message: 'not found' }, 404);
      if (request.path === '/rest/api/2/project') return json([{ id: '10', key: 'PROJ', name: 'Project One' }]);
      if (request.path === '/rest/api/2/search') return json({ issues: [], total: 0, startAt: 0, maxResults: 50 });
      if (request.path === '/rest/api/2/field') return json([]);
      if (request.path === '/rest/agile/1.0/board') {
        return json({
          values: [
            { id: 11, name: 'Scrum Board', type: 'scrum', location: { projectKey: 'PROJ', projectName: 'Project One' } },
            { id: 12, name: 'Kanban Board', type: 'kanban', location: { projectKey: 'PROJ', projectName: 'Project One' } },
            { id: 13, name: 'Simple Board', type: 'simple', location: {} },
          ],
          isLast: true,
        });
      }
      if (request.path === '/rest/agile/1.0/board/11/sprint') {
        return json({ values: [{ id: 501, name: 'Sprint 42', state: 'active' }], isLast: true });
      }
      if (request.path === '/rest/agile/1.0/board/11/configuration') {
        return json({ id: 11, name: 'Scrum Board', filter: { id: 777 } });
      }
      if (request.path === '/rest/agile/1.0/board/12/configuration') {
        return json({ id: 12, name: 'Kanban Board', filter: { id: null } });
      }
      if (request.path === '/rest/agile/1.0/board/13') {
        return json({ id: 13, name: 'Simple Board', type: 'simple', location: {} });
      }
      if (request.path === '/rest/agile/1.0/board/11') {
        return json({ id: 11, name: 'Scrum Board', type: 'scrum', location: { projectKey: 'PROJ', projectName: 'Project One' } });
      }
      if (request.path === '/rest/agile/1.0/sprint/501') return json({ id: 501, name: 'Sprint 42', originBoardId: 11 });
      if (request.path === '/rest/api/2/project/PROJ/statuses') {
        return json([{ id: '1', name: 'Task', statuses: [{ id: '1', name: 'Open', statusCategory: { key: 'new' } }] }]);
      }
      return json({ message: 'unexpected' }, 500);
    });

    const containers = await app.ask('containers.list');
    assertShape('containers.list', containers);
    expect(containers).toEqual({
      ok: true,
      data: {
        containers: [
          { id: 'PROJ', key: 'PROJ', name: 'Project One', kind: 'project' },
          {
            id: 'board-11', key: null, name: 'Scrum Board', kind: 'board',
            parent: { id: 'PROJ', key: 'PROJ', name: 'Project One' },
          },
          {
            id: 'board-12', key: null, name: 'Kanban Board', kind: 'board',
            parent: { id: 'PROJ', key: 'PROJ', name: 'Project One' },
          },
          { id: 'board-13', key: null, name: 'Simple Board', kind: 'board' },
          {
            id: 'sprint-501', key: null, name: 'Sprint 42', kind: 'sprint',
            parent: { id: 'board-11', key: null, name: 'Scrum Board' },
          },
        ],
      },
    });
    expect(app.calls.some((call) => call.path === '/rest/agile/1.0/board/12/sprint')).toBe(false);
    expect(app.calls.some((call) => call.path === '/rest/agile/1.0/board/13/sprint')).toBe(false);

    const byBoard = await app.ask('items.list', {
      state: 'open', people: 'any', priority: 'all', containerId: 'board-11',
    });
    assertShape('items.list', byBoard);
    expect(byBoard.ok).toBe(true);
    const boardSearch = app.calls.filter((call) => call.path === '/rest/api/2/search').at(-1);
    expect(boardSearch?.query?.jql).toContain('filter = "777"');
    expect(boardSearch?.query?.jql).not.toContain('project =');

    const bySprint = await app.ask('items.list', {
      state: 'open', people: 'any', priority: 'all', containerId: 'sprint-501',
    });
    assertShape('items.list', bySprint);
    const sprintSearch = app.calls.filter((call) => call.path === '/rest/api/2/search').at(-1);
    expect(sprintSearch?.query?.jql).toContain('sprint = 501');

    const noFilter = await app.ask('items.list', {
      state: 'open', people: 'any', priority: 'all', containerId: 'board-12',
    });
    expect(noFilter).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });

    const states = await app.ask('states.list', { containerId: 'sprint-501' });
    assertShape('states.list', states);
    expect(states).toEqual({
      ok: true,
      data: { states: [{ id: '1', name: 'Open', category: 'todo', position: 0 }] },
    });
    const projectless = await app.ask('states.list', { containerId: 'board-13' });
    expect(projectless).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });

    const withoutAgile = setup((request) => {
      if (request.path === '/rest/api/2/project/search') return json({ values: [{ id: '10', key: 'PROJ', name: 'Project One' }], isLast: true });
      if (request.path === '/rest/agile/1.0/board') return json({}, 404);
      if (request.path === '/rest/project/recent') return json({}, 404);
      if (request.path === '/rest/api/2/project/recent') return json({}, 404);
      if (request.path === '/rest/api/2/search') return json({ issues: [] });
      return json({}, 404);
    });
    expect(await withoutAgile.ask('containers.list')).toEqual({
      ok: true,
      data: { containers: [{ id: 'PROJ', key: 'PROJ', name: 'Project One', kind: 'project' }] },
    });
  });

  test('explains custom field ids in transition screen errors', async () => {
    const app = setup((request) => {
      if (request.path === '/rest/api/2/issue/PROJ-1' && request.method === 'GET') return json(issueFixture());
      if (request.path === '/rest/api/2/issue/PROJ-1/transitions' && request.method === 'GET') {
        return json({
          transitions: [
            { id: '21', name: 'Start progress', to: { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
          ],
        });
      }
      if (request.path === '/rest/api/2/issue/PROJ-1/transitions' && request.method === 'POST') {
        return json({ errorMessages: [], errors: { customfield_10010: 'Field is required' } }, 400);
      }
      if (request.path === '/rest/api/2/field') {
        return json([{ id: 'customfield_10010', name: 'Old Points', schema: { type: 'number' } }]);
      }
      if (request.path === '/rest/api/2/field/search') {
        return json({ values: [{ id: 'customfield_10010', name: 'Story Points' }] });
      }
      return json({}, 404);
    });
    const failed = await app.ask('items.updateState', { id: 'PROJ-1', stateId: '3' });
    expect(failed).toMatchObject({ ok: false, error: { status: 400 } });
    if (failed.ok) return;
    expect(failed.error.message).toContain('Story Points (customfield_10010): Field is required');
    expect(failed.error.message).not.toContain('customfield_10010: Field');
    expect(app.calls.some((call) => call.path === '/rest/api/2/field/search' && call.query?.query === 'customfield_10010')).toBe(true);
  });

  test('reports refused writes as account health on the next read and clears it after a write succeeds', async () => {
    let allowWrite = false;
    const app = setup((request) => {
      if (request.path === '/rest/api/2/issue/PROJ-1' && request.method === 'GET') return json(issueFixture());
      if (request.path === '/rest/api/2/issue/PROJ-1/transitions' && request.method === 'GET') {
        return json({
          transitions: [
            { id: '21', name: 'Start progress', to: { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
          ],
        });
      }
      if (request.path === '/rest/api/2/issue/PROJ-1/transitions' && request.method === 'POST') {
        if (!allowWrite) return json({ errorMessages: ['No permission to transition this issue'] }, 403);
        return { status: 204, headers: {}, body: '' };
      }
      if (request.path === '/rest/api/2/issue/PROJ-1/comment' && request.method === 'GET') return json({ comments: [] });
      if (request.path === '/rest/api/2/search') return json({ issues: [], total: 0, startAt: 0, maxResults: 50 });
      if (request.path === '/rest/api/2/field') return json([]);
      return json({}, 404);
    });

    const refused = await app.ask('items.updateState', { id: 'PROJ-1', stateId: '3' });
    expect(refused).toMatchObject({ ok: false, error: { status: 403 } });

    const read = await app.ask('items.list', { state: 'open', people: 'any', priority: 'all', containerId: null });
    expect(read).toMatchObject({ ok: true, health: { state: 'needs-attention', reason: expect.stringContaining('No permission to transition this issue') } });

    allowWrite = true;
    const wrote = await app.ask('items.updateState', { id: 'PROJ-1', stateId: '3' });
    expect(wrote).toMatchObject({ ok: true, health: { state: 'ok' } });

    const after = await app.ask('items.list', { state: 'open', people: 'any', priority: 'all', containerId: null });
    expect(after.ok).toBe(true);
    expect(after.ok && 'health' in after).toBe(false);

    const readRefused = setup((request) => {
      if (request.path !== '/rest/api/2/search') return json({ issues: [] });
      if (request.query?.jql?.startsWith('key in')) return json({ issues: [] });
      return json({ errorMessages: ['Forbidden'] }, 403);
    });
    expect(await readRefused.ask('items.list', { state: 'open', people: 'any', priority: 'all', containerId: null }))
      .toMatchObject({ ok: false, error: { status: 403 } });
    const live = await readRefused.ask('items.liveSummaries', { identifiers: ['PROJ-1'] });
    expect(live.ok).toBe(true);
    expect(live.ok && 'health' in live).toBe(false);
  });

  test('resolves Epic Link parent and epic children and converts attachments', async () => {
    const fieldCatalog = [
      { id: 'customfield_10006', name: 'Epic Link', schema: { custom: 'com.pyxis.greenhopper.jira:gh-epic-link', type: 'any' } },
      { id: 'customfield_10007', name: 'Epic Name', schema: { custom: 'com.pyxis.greenhopper.jira:gh-epic-label', type: 'string' } },
    ];
    const epicFields = {
      ...issueFixture().fields,
      summary: 'Epic title',
      subtasks: [],
      issuetype: { id: '10000', name: 'Epic' },
      customfield_10007: 'Epic name',
      description: 'h2. Epic description\n!log.png!',
      attachment: [{ id: '1', filename: 'log.png', content: `${instance}/secure/attachment/1/log.png` }],
    };
    const childFields = {
      ...issueFixture().fields,
      summary: 'Child task',
      parent: null,
    };
    const app = setup((request) => {
      if (request.path === '/rest/api/2/field') return json(fieldCatalog);
      if (request.path === '/rest/api/2/issue/PROJ-9') return json({ id: '10010', key: 'PROJ-9', fields: epicFields });
      if (request.path === '/rest/api/2/issue/PROJ-10') {
        return json({ id: '10011', key: 'PROJ-10', fields: { ...childFields, customfield_10006: 'PROJ-9' } });
      }
      if (request.path === '/rest/api/2/issue/PROJ-10/comment') return json({ comments: [] });
      if (request.path === '/rest/api/2/issue/PROJ-9/comment') {
        return json({ comments: [{ id: 8, body: 'See [^log.png]', author: { displayName: 'Linus' } }] });
      }
      if (request.path === '/rest/api/2/search') {
        return json({ issues: [{ id: '10011', key: 'PROJ-10', fields: childFields }], total: 1, startAt: 0, maxResults: 100 });
      }
      return json({}, 404);
    });

    const epic = await app.ask('items.get', { id: 'PROJ-9' });
    assertShape('items.get', epic);
    expect(epic.ok).toBe(true);
    if (!epic.ok) return;
    const epicItem = (epic.data as { item: any }).item;
    expect(epicItem.description).toContain('## Epic description');
    expect(epicItem.description).toContain(`[log.png](${instance}/secure/attachment/1/log.png)`);
    expect(epicItem.comments[0].body).toBe(`See [log.png](${instance}/secure/attachment/1/log.png)`);
    expect(epicItem.children).toEqual([
      expect.objectContaining({ id: 'PROJ-10', title: 'Child task' }),
    ]);
    expect(epicItem.progress).toEqual({ total: 1, done: 0, more: false });
    const childrenSearch = app.calls.find((call) => call.path === '/rest/api/2/search');
    expect(childrenSearch?.query?.jql).toContain('cf[10006] = "PROJ-9"');
    expect(childrenSearch?.query?.jql).toContain('parent = "PROJ-9"');

    const child = await app.ask('items.get', { id: 'PROJ-10' });
    assertShape('items.get', child);
    expect(child.ok).toBe(true);
    if (!child.ok) return;
    const childItem = (child.data as { item: any }).item;
    expect(childItem.parent).toMatchObject({ id: 'PROJ-9', identifier: 'PROJ-9', title: 'Epic title' });
  });

  test('trims huge issue comments to stay inside the tracker response budget', async () => {
    const comments = Array.from({ length: 40 }, (_, index) => ({
      id: String(40 - index),
      body: 'x'.repeat(80_000),
      author: { displayName: 'Mona Lisa' },
      created: '2026-01-03T00:00:00.000+0000',
    }));
    const app = setup((request) => {
      if (request.path === '/rest/api/2/issue/PROJ-1') return json(issueFixture());
      if (request.path === '/rest/api/2/issue/PROJ-1/comment') return json({ comments });
      return json({}, 404);
    });
    const result = await app.ask('items.get', { id: 'PROJ-1' });
    assertShape('items.get', result);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Buffer.byteLength(JSON.stringify({ ok: true, data: result.data }), 'utf8')).toBeLessThanOrEqual(TRACKER_PROVIDER_RESPONSE_MAX);
    const item = (result.data as { item: any }).item;
    expect(item.comments.length).toBeGreaterThan(0);
    expect(item.comments.length).toBeLessThan(40);
    expect(item.comments.at(-1).id).toBe('40');
    expect(item.comments[0].id).not.toBe('1');
  });

  test('puts pinned projects first in containers from the extension settings', async () => {
    const app = setup((request) => {
      if (request.path === '/rest/api/2/project/search') {
        return json({
          startAt: 0, maxResults: 100, total: 3, isLast: true,
          values: [
            { id: '1', key: 'PROJ', name: 'Project One' },
            { id: '2', key: 'ABC', name: 'Alpha' },
            { id: '3', key: 'ORBIT', name: 'Orbit Platform' },
          ],
        });
      }
      if (request.path === '/rest/api/2/project/recent') return json([{ id: '1', key: 'PROJ', name: 'Project One' }]);
      if (request.path === '/rest/api/2/search') return json({ issues: [] });
      if (request.path === '/rest/agile/1.0/board') return json({}, 404);
      return json({}, 404);
    }, {
      readSettings: async () => ({ 'pinned-projects': 'orbit, abc' }),
    });
    const containers = await app.ask('containers.list');
    assertShape('containers.list', containers);
    expect(containers.ok && (containers.data as { containers: Array<{ id: string }> }).containers.map((c) => c.id))
      .toEqual(['ORBIT', 'ABC', 'PROJ']);
  });

  test('returns malformed-answer and outbound failures as tracker errors', async () => {
    const malformed = setup((request) => request.path === '/rest/api/2/project/search' ? json('<html>') : json({}, 500));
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

  test('passes raw jql through untouched and accepts filter-N scopes', async () => {
    const app = setup((request) => {
      if (request.path === '/rest/api/2/search') return json({ issues: [], total: 0 });
      if (request.path === '/rest/api/2/field') return json([]);
      return json({}, 404);
    });
    const raw = await app.ask('items.list', {
      state: 'open', people: 'me', priority: 'high', containerId: 'ORBIT',
      query: 'jql: project = ORBIT AND labels = "frontend" ORDER BY created DESC',
    });
    assertShape('items.list', raw);
    expect(app.calls.find((call) => call.path === '/rest/api/2/search')?.query?.jql)
      .toBe('project = ORBIT AND labels = "frontend" ORDER BY created DESC');
    const filtered = await app.ask('items.list', {
      state: 'all', people: 'any', priority: 'all', containerId: 'filter-10001',
    });
    assertShape('items.list', filtered);
    const jql = app.calls.filter((call) => call.path === '/rest/api/2/search').at(-1)?.query?.jql ?? '';
    expect(jql).toContain('filter = "10001"');
    const invalid = await app.ask('items.list', {
      state: 'all', people: 'any', priority: 'all', containerId: 'filter-abc',
    });
    expect(invalid).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });
  });

  test('settles a hung outbound request at its operation deadline', async () => {
    const app = setup(() => new Promise<SourceControlOutboundResponse>(() => {}), { timeoutMs: 20 });
    const result = await app.ask('items.list', {
      state: 'open',
      people: 'any',
      priority: 'all',
      containerId: null,
    });
    expect(result).toEqual({
      ok: false,
      error: { message: 'Jira did not answer in time.', status: 504, code: 'JIRA_TIMEOUT' },
    });
    expect(app.calls).toHaveLength(1);
  });
});
