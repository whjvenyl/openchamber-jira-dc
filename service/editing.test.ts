import { describe, expect, test } from 'bun:test';

import { createJiraEditing, type JiraJsonRequester, type JiraJsonResult } from './editing.ts';

const issueUrl = 'https://jira.example.com/jira/browse/PROJ-1';
const fieldCatalog = [
  { id: 'customfield_10002', name: 'Story Points', schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float', type: 'number' } },
];
const editmeta = {
  fields: {
    summary: { required: true, name: 'Summary' },
    description: { required: false, name: 'Description' },
    assignee: { required: false, name: 'Assignee' },
    priority: { required: true, name: 'Priority', allowedValues: [{ id: '2', name: 'High' }, { id: '3', name: 'Medium' }] },
    labels: { required: false, name: 'Labels' },
    duedate: { required: false, name: 'Due Date' },
    components: { required: false, name: 'Components', allowedValues: [{ id: 'c1', name: 'API' }] },
    fixVersions: { required: false, name: 'Fix Version/s', allowedValues: [{ id: 'v1', name: '1.0' }] },
    customfield_10002: { required: false, name: 'Story Points' },
  },
};

const issue = {
  key: 'PROJ-1',
  fields: {
    summary: 'Old summary',
    description: 'h1. Old *description*',
    assignee: { name: 'mona', displayName: 'Mona Lisa' },
    priority: { id: '2', name: 'High' },
    labels: ['backend'],
    duedate: '2026-02-01',
    components: [{ id: 'c1', name: 'API' }],
    fixVersions: [{ id: 'v1', name: '1.0' }],
    project: { key: 'PROJ', name: 'Project One' },
    customfield_10002: 5,
  },
};

const json = (body: unknown, status = 200): JiraJsonResult => ({ status, body: status === 204 ? '' : JSON.stringify(body) });

const fakeJira = (options: { updateStatus?: number; updateBody?: unknown } = {}) => {
  const calls: Array<{ method: string; url: string; headers: Record<string, string>; body?: string }> = [];
  const request: JiraJsonRequester = async (method, url, headers, body) => {
    calls.push({ method, url, headers, ...(body !== undefined ? { body } : {}) });
    const path = new URL(url).pathname;
    if (method === 'GET' && path.endsWith('/rest/api/2/field')) return json(fieldCatalog);
    if (method === 'GET' && path.endsWith('/rest/api/2/project')) {
      return json([{ id: '10001', key: 'PROJ', name: 'Project One' }, { id: '10002', key: 'ENG', name: 'Engineering' }, { key: '' }]);
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/user/assignable/search')) {
      const username = new URL(url).searchParams.get('username') ?? '';
      if (username === 'x2') return json([{ name: 'x2', displayName: 'X Two', active: true }]);
      return json([
        { name: 'mona', displayName: 'Mona Lisa', active: true },
        { name: 'zoe', displayName: 'Zoe', active: false },
        { name: 'alan', displayName: 'Alan', active: true },
        { name: '', displayName: 'No username' },
      ]);
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/user/search')) {
      return json([{ name: 'x2', displayName: 'X Two', active: true }]);
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/user/picker')) {
      return json({ users: [{ name: 'picked', displayName: 'Picked User', active: true }], groups: [] });
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/label')) {
      const query = (new URL(url).searchParams.get('query') ?? '').toLowerCase();
      return json(['backend', 'Frontend', 'frontend', 'Bug'].filter((label) => query === '' || label.toLowerCase().includes(query)));
    }
    if (method === 'GET' && path.endsWith('/editmeta')) return json(editmeta);
    if (method === 'GET' && path.endsWith('/issue/PROJ-1')) return json(issue);
    if (method === 'PUT' && path.endsWith('/issue/PROJ-1')) {
      return json(options.updateBody ?? {}, options.updateStatus ?? 204);
    }
    if (method === 'POST' && path.endsWith('/issue/PROJ-1/comment')) {
      return json(options.updateBody ?? { id: '10001' }, options.updateStatus ?? 201);
    }
    return json({ message: 'unexpected' }, 500);
  };
  const editing = createJiraEditing({
    readSettings: async () => ({ 'editing-token': 'tok' }),
    request,
  });
  return { calls, editing };
};

describe('Jira panel editing service', () => {
  test('loads editable fields and current values', async () => {
    const { calls, editing } = fakeJira();
    const reply = await editing.handle('/edit/meta', JSON.stringify({ identifier: 'PROJ-1', issueUrl }));
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      ok: true,
      data: {
        identifier: 'PROJ-1',
        summary: 'Old summary',
        description: '# Old **description**',
        assignee: 'mona',
        assigneeLabel: 'Mona Lisa',
        priority: '2',
        priorityOptions: [{ id: '2', name: 'High' }, { id: '3', name: 'Medium' }],
        labels: 'backend',
        dueDate: '2026-02-01',
        components: { selected: ['c1'], options: [{ id: 'c1', name: 'API' }] },
        fixVersions: { selected: ['v1'], options: [{ id: 'v1', name: '1.0' }] },
        storyPoints: { label: 'Story Points', value: '5' },
        editable: {
          summary: true, description: true, assignee: true, priority: true, labels: true,
          dueDate: true, components: true, fixVersions: true, storyPoints: true,
        },
      },
    });
    expect(calls.every((call) => call.url.startsWith('https://jira.example.com/jira/rest/api/2/'))).toBe(true);
    expect(calls.every((call) => call.headers.authorization === 'Bearer tok')).toBe(true);
  });

  test('updates standard and custom fields with Markdown description conversion', async () => {
    const { calls, editing } = fakeJira();
    const reply = await editing.handle('/edit/update', JSON.stringify({
      identifier: 'PROJ-1',
      issueUrl,
      fields: {
        summary: ' New summary ',
        description: '**Bold** [link](https://example.com)',
        assignee: 'mona',
        priority: '3',
        labels: 'one, two, one',
        dueDate: '2026-03-01',
        components: ['c1'],
        fixVersions: ['v1'],
        storyPoints: '8',
      },
    }));
    expect(reply).toEqual({ status: 200, body: { ok: true, data: { identifier: 'PROJ-1', updated: true } } });
    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.url).toBe('https://jira.example.com/jira/rest/api/2/issue/PROJ-1');
    expect(put?.headers.authorization).toBe('Bearer tok');
    expect(JSON.parse(put?.body ?? '{}')).toEqual({
      fields: {
        summary: 'New summary',
        description: '*Bold* [link|https://example.com]',
        assignee: { name: 'mona' },
        priority: { id: '3' },
        labels: ['one', 'two'],
        duedate: '2026-03-01',
        components: [{ id: 'c1' }],
        fixVersions: [{ id: 'v1' }],
        customfield_10002: 8,
      },
    });
  });

  test('clears optional fields and maps Jira field errors', async () => {
    const cleared = fakeJira();
    await cleared.editing.handle('/edit/update', JSON.stringify({
      identifier: 'PROJ-1', issueUrl,
      fields: { assignee: '', dueDate: '', storyPoints: '', components: [], fixVersions: [] },
    }));
    expect(JSON.parse(cleared.calls.find((call) => call.method === 'PUT')?.body ?? '{}')).toEqual({
      fields: { assignee: null, duedate: null, customfield_10002: null, components: [], fixVersions: [] },
    });

    const rejected = fakeJira({
      updateStatus: 400,
      updateBody: { errorMessages: [], errors: { customfield_10002: 'must be a number' } },
    });
    const reply = await rejected.editing.handle('/edit/update', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, fields: { storyPoints: '8' },
    }));
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ ok: false, error: { code: 'JIRA_REJECTED' } });
    expect((reply.body as { error: { message: string } }).error.message).toContain('Story Points (customfield_10002): must be a number');
  });

  test('posts Markdown comments converted to Jira wiki markup', async () => {
    const { calls, editing } = fakeJira();
    const reply = await editing.handle('/edit/comment', JSON.stringify({
      identifier: 'PROJ-1',
      issueUrl,
      body: ' **Looks good** [link](https://example.com) ',
    }));
    expect(reply).toEqual({ status: 200, body: { ok: true, data: { identifier: 'PROJ-1', commentId: '10001' } } });
    const post = calls.find((call) => call.method === 'POST');
    expect(post?.url).toBe('https://jira.example.com/jira/rest/api/2/issue/PROJ-1/comment');
    expect(JSON.parse(post?.body ?? '{}')).toEqual({ body: '*Looks good* [link|https://example.com]' });
    expect(post?.headers.authorization).toBe('Bearer tok');

    const empty = await editing.handle('/edit/comment', JSON.stringify({ identifier: 'PROJ-1', issueUrl, body: '   ' }));
    expect(empty.status).toBe(400);
    expect(empty.body).toMatchObject({ ok: false, error: { code: 'INVALID' } });
  });

  test('lists project filter options from Jira and caches them', async () => {
    const { calls, editing } = fakeJira();
    const first = await editing.handle('/edit/projects', JSON.stringify({ issueUrl }));
    expect(first).toEqual({
      status: 200,
      body: { ok: true, data: { projects: [
        { key: 'ENG', name: 'Engineering' },
        { key: 'PROJ', name: 'Project One' },
      ] } },
    });
    const second = await editing.handle('/edit/projects', JSON.stringify({ issueUrl }));
    expect(second.status).toBe(200);
    expect(calls.filter((call) => call.url.endsWith('/rest/api/2/project')).length).toBe(1);
  });

  test('lists assignable people for the person filter and caches per project', async () => {
    const { calls, editing } = fakeJira();
    const first = await editing.handle('/edit/people', JSON.stringify({ issueUrl, project: 'PROJ' }));
    expect(first).toEqual({
      status: 200,
      body: { ok: true, data: { people: [
        { username: 'alan', name: 'Alan' },
        { username: 'mona', name: 'Mona Lisa' },
      ] } },
    });
    const request = calls.find((call) => call.url.includes('/user/assignable/search'));
    expect(new URL(request?.url ?? 'https://x').searchParams.get('project')).toBe('PROJ');
    const second = await editing.handle('/edit/people', JSON.stringify({ issueUrl, project: 'PROJ' }));
    expect(second.status).toBe(200);
    expect(calls.filter((call) => call.url.includes('/user/')).length).toBe(1);

    const searched = await editing.handle('/edit/people', JSON.stringify({ issueUrl, project: 'PROJ', query: 'x2' }));
    expect(searched).toEqual({
      status: 200,
      body: { ok: true, data: { people: [{ username: 'x2', name: 'X Two' }] } },
    });
    const queryCall = calls.find((call) => call.url.includes('username=x2'));
    expect(queryCall?.url).toContain('project=PROJ');
    const picker = await editing.handle('/edit/people', JSON.stringify({ issueUrl: '/not-a-url', query: 'x2' }));
    expect(picker.status).toBe(400);
  });

  test('lists label suggestions and dedupes them case-insensitively', async () => {
    const { calls, editing } = fakeJira();
    const searched = await editing.handle('/edit/labels', JSON.stringify({ issueUrl, identifier: 'PROJ-1', query: 'back' }));
    expect(searched).toEqual({ status: 200, body: { ok: true, data: { labels: ['backend'] } } });
    const all = await editing.handle('/edit/labels', JSON.stringify({ issueUrl, identifier: 'PROJ-1', query: '' }));
    expect(all).toEqual({ status: 200, body: { ok: true, data: { labels: ['backend', 'Bug', 'Frontend'] } } });
    expect(calls.some((call) => call.url.includes('/rest/api/2/label'))).toBe(true);
  });

  test('requires the editing token and a valid Jira issue URL', async () => {
    const editing = createJiraEditing({
      readSettings: async () => ({}),
      request: async () => json({}, 500),
    });
    const missing = await editing.handle('/edit/meta', JSON.stringify({ identifier: 'PROJ-1', issueUrl }));
    expect(missing.status).toBe(400);
    expect(missing.body).toMatchObject({ ok: false, error: { code: 'EDIT_TOKEN_MISSING' } });

    const bad = await createJiraEditing({
      readSettings: async () => ({ 'editing-token': 'tok' }),
      request: async () => json({}, 500),
    }).handle('/edit/meta', JSON.stringify({ identifier: 'PROJ-1', issueUrl: 'https://evil.example.com/other/PROJ-1' }));
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ ok: false, error: { code: 'INVALID' } });
  });
});
