import { describe, expect, test } from 'bun:test';

import { createJiraEditing, type JiraBinaryRequester, type JiraJsonRequester, type JiraJsonResult } from '../editing.ts';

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
    labels: { required: false, name: 'Labels', autoCompleteUrl: 'rest/api/2/label?query={query}' },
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
    attachment: [
      { id: '9', filename: 'diagram.png', mimeType: 'image/png', size: 4, content: 'https://jira.example.com/jira/secure/attachment/9/diagram.png' },
      { id: '10', filename: 'big.png', mimeType: 'image/png', size: 9_000_000, content: 'https://jira.example.com/jira/secure/attachment/10/big.png' },
      { id: '11', filename: 'evil.png', mimeType: 'image/png', size: 10, content: 'https://evil.example.com/steal' },
    ],
  },
};

const json = (body: unknown, status = 200): JiraJsonResult => ({ status, body: status === 204 ? '' : JSON.stringify(body) });

const fakeJira = (options: { updateStatus?: number; updateBody?: unknown; editmeta?: unknown } = {}) => {
  const calls: Array<{ method: string; url: string; headers: Record<string, string>; body?: string }> = [];
  const binaryCalls: Array<{ url: string; headers: Record<string, string> }> = [];
  const binaryRequest: JiraBinaryRequester = async (url, headers) => {
    binaryCalls.push({ url, headers });
    return { status: 200, body: Buffer.from([1, 2, 3, 4]), contentType: 'image/png' };
  };
  const request: JiraJsonRequester = async (method, url, headers, body) => {
    calls.push({ method, url, headers, ...(body !== undefined ? { body } : {}) });
    const path = new URL(url).pathname;
    if (method === 'GET' && path.endsWith('/rest/api/2/field')) return json(fieldCatalog);
    if (method === 'GET' && path.endsWith('/rest/api/2/myself')) return json({ name: 'arivera', displayName: 'Rivera Alex' });
    if (method === 'GET' && path.endsWith('/rest/api/2/project')) {
      return json([{ id: '10001', key: 'PROJ', name: 'Project One' }, { id: '10002', key: 'ENG', name: 'Engineering' }, { key: '' }]);
    }
    if (method === 'GET' && path.endsWith('/rest/agile/1.0/board')) {
      return json({
        values: [
          { id: 11, name: 'Orbit Scrum', type: 'scrum', location: { projectKey: 'PROJ', projectName: 'Project One' } },
          { id: 12, name: 'Orbit Kanban', type: 'kanban', location: { projectKey: 'PROJ', projectName: 'Project One' } },
        ],
        isLast: true,
      });
    }
    if (method === 'GET' && path.endsWith('/rest/agile/1.0/board/11/sprint')) {
      return json({ values: [{ id: 501, name: 'Sprint 1' }] });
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
    if (method === 'GET' && path.endsWith('/editmeta')) return json(options.editmeta ?? editmeta);
    if (method === 'GET' && path.endsWith('/issue/PROJ-1')) return json(issue);
    if (method === 'PUT' && path.endsWith('/issue/PROJ-1')) {
      return json(options.updateBody ?? {}, options.updateStatus ?? 204);
    }
    if (method === 'GET' && path.endsWith('/issue/PROJ-1/transitions')) {
      return json({
        transitions: [
          { id: '31', name: 'Start progress', to: { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate', name: 'In Progress' } } },
          { id: '41', name: 'Resolve', to: { id: '5', name: 'Done', statusCategory: { key: 'done', name: 'Done' } } },
        ],
      });
    }
    if (method === 'POST' && path.endsWith('/issue/PROJ-1/transitions')) {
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
    binaryRequest,
  });
  return { calls, binaryCalls, editing };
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
    expect(calls.some((call) => call.url.endsWith('/editmeta'))).toBe(true);
  });

  test('rejects invalid field values and empty payloads before calling Jira', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ fields: { summary: '   ' } }, 'INVALID'],
      [{ fields: { dueDate: '31-12-2026' } }, 'INVALID'],
      [{ fields: { storyPoints: 'many' } }, 'INVALID'],
      [{ fields: {} }, 'INVALID'],
      [{}, 'BAD_REQUEST'],
    ];
    for (const [extra, code] of cases) {
      const { calls, editing } = fakeJira();
      const reply = await editing.handle('/edit/update', JSON.stringify({ identifier: 'PROJ-1', issueUrl, ...extra }));
      expect(reply.status).toBe(400);
      expect(reply.body).toMatchObject({ ok: false, error: { code } });
      expect(calls.some((call) => call.method === 'PUT')).toBe(false);
    }
  });

  test('refuses fields that the issue editmeta marks non-editable', async () => {
    const noFields = await fakeJira({ editmeta: { fields: {} } }).editing.handle('/edit/meta', JSON.stringify({ identifier: 'PROJ-1', issueUrl }));
    expect(noFields.status).toBe(403);
    expect(noFields.body).toMatchObject({ ok: false, error: { code: 'NO_EDIT_PERMISSION' } });

    const { calls, editing } = fakeJira({
      editmeta: { fields: { priority: { required: true, name: 'Priority', allowedValues: [{ id: '2', name: 'High' }] } } },
    });
    const update = await editing.handle('/edit/update', JSON.stringify({ identifier: 'PROJ-1', issueUrl, fields: { summary: 'Nope' } }));
    expect(update.status).toBe(400);
    expect(update.body).toMatchObject({ ok: false, error: { code: 'FIELD_NOT_EDITABLE' } });
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  test('maps 401/403 from Jira to an editing-token message', async () => {
    for (const status of [401, 403]) {
      const editing = createJiraEditing({
        readSettings: async () => ({ 'editing-token': 'bad-token' }),
        request: async () => json({ errorMessages: ['Token expired'] }, status),
      });
      const reply = await editing.handle('/edit/update', JSON.stringify({
        identifier: 'PROJ-1', issueUrl, fields: { summary: 'New' },
      }));
      expect(reply.status).toBe(status);
      expect(reply.body).toMatchObject({ ok: false, error: { code: 'EDIT_AUTH_FAILED' } });
      expect((reply.body as { error: { message: string } }).error.message).toContain('editing token');
      expect((reply.body as { error: { message: string } }).error.message).toContain('Token expired');
    }
  });

  test('returns clear errors for unknown routes and malformed JSON', async () => {
    const { editing } = fakeJira();
    const unknown = await editing.handle('/edit/nope', '{}');
    expect(unknown.status).toBe(404);
    expect(unknown.body).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const malformed = await editing.handle('/edit/update', '{not json');
    expect(malformed.status).toBe(400);
    expect(malformed.body).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  test('reads the current user for the pinned Assigned to me option and caches it', async () => {
    const { calls, editing } = fakeJira();
    const first = await editing.handle('/edit/me', JSON.stringify({ issueUrl }));
    expect(first).toEqual({ status: 200, body: { ok: true, data: { user: { username: 'arivera', name: 'Rivera Alex' } } } });
    const second = await editing.handle('/edit/me', JSON.stringify({ issueUrl }));
    expect(second.status).toBe(200);
    expect(calls.filter((call) => call.url.endsWith('/rest/api/2/myself'))).toHaveLength(1);
  });

  test('lists issue attachments and downloads images on the Jira origin only', async () => {
    const { binaryCalls, editing } = fakeJira();
    const listed = await editing.handle('/edit/attachments', JSON.stringify({ identifier: 'PROJ-1', issueUrl }));
    expect(listed).toEqual({
      status: 200,
      body: { ok: true, data: { identifier: 'PROJ-1', attachments: [
        { id: '9', filename: 'diagram.png', mime: 'image/png', size: 4, url: 'https://jira.example.com/jira/secure/attachment/9/diagram.png' },
        { id: '10', filename: 'big.png', mime: 'image/png', size: 9_000_000, url: 'https://jira.example.com/jira/secure/attachment/10/big.png' },
      ] } },
    });
    const downloaded = await editing.handle('/edit/attachment', JSON.stringify({ identifier: 'PROJ-1', issueUrl, attachmentId: '9' }));
    expect(downloaded).toEqual({
      status: 200,
      body: { ok: true, data: { id: '9', mime: 'image/png', size: 4, base64: Buffer.from([1, 2, 3, 4]).toString('base64') } },
    });
    expect(binaryCalls).toEqual([{
      url: 'https://jira.example.com/jira/secure/attachment/9/diagram.png',
      headers: { accept: 'image/png', authorization: 'Bearer tok' },
    }]);
    const tooBig = await editing.handle('/edit/attachment', JSON.stringify({ identifier: 'PROJ-1', issueUrl, attachmentId: '10' }));
    expect(tooBig.status).toBe(413);
    expect(tooBig.body).toMatchObject({ ok: false, error: { code: 'ATTACHMENT_TOO_LARGE' } });
    const notOnIssue = await editing.handle('/edit/attachment', JSON.stringify({ identifier: 'PROJ-1', issueUrl, attachmentId: '11' }));
    expect(notOnIssue.status).toBe(404);
    expect(binaryCalls).toHaveLength(1);
  });

  test('keeps boards and sprints when a Jira site has hundreds of projects', async () => {
    const manyProjects = Array.from({ length: 450 }, (_, index) => ({
      key: `P${String(index + 1).padStart(3, '0')}`,
      name: `Project ${index + 1}`,
    }));
    const calls: Array<{ method: string; url: string }> = [];
    const request: JiraJsonRequester = async (method, url) => {
      calls.push({ method, url });
      const path = new URL(url).pathname;
      if (path.endsWith('/rest/api/2/project')) return json(manyProjects);
      if (path.endsWith('/rest/agile/1.0/board')) {
        return json({ values: [{ id: 11, name: 'Orbit Scrum', type: 'scrum', location: { projectKey: 'P001', projectName: 'Project 1' } }], isLast: true });
      }
      if (path.endsWith('/rest/agile/1.0/board/11/sprint')) return json({ values: [{ id: 501, name: 'Sprint 1' }] });
      return json({}, 404);
    };
    const editing = createJiraEditing({
      readSettings: async () => ({ 'editing-token': 'tok' }),
      request,
      binaryRequest: async () => ({ status: 200, body: Buffer.alloc(0), contentType: null }),
    });
    const reply = await editing.handle('/edit/containers', JSON.stringify({ issueUrl }));
    expect(reply.status).toBe(200);
    const containers = (reply.body as { ok: true; data: { containers: Array<{ id: string; kind: string }> } }).data.containers;
    expect(containers.some((entry) => entry.id === 'board-11' && entry.kind === 'board')).toBe(true);
    expect(containers.some((entry) => entry.id === 'sprint-501' && entry.kind === 'sprint')).toBe(true);
    expect(containers.filter((entry) => entry.kind === 'project')).toHaveLength(451);
    expect(containers.some((entry) => entry.id === 'PROJ')).toBe(true);
    expect(containers.length).toBe(453);
  });

  test('includes the issue project and its boards even when the project list omits them', async () => {
    const request: JiraJsonRequester = async (_method, url) => {
      const parsed = new URL(url);
      const path = parsed.pathname;
      if (path.endsWith('/rest/api/2/project')) return json([{ key: 'ENG', name: 'Engineering' }]);
      if (path.endsWith('/rest/api/2/project/PISA')) return json({ key: 'PISA', name: 'PISA New Generation' });
      if (path.endsWith('/rest/agile/1.0/board')) {
        if (parsed.searchParams.get('projectKeyOrId') === 'PISA') {
          return json({ values: [{ id: 77, name: 'PISA New Generation Board', type: 'scrum', location: { projectKey: 'PISA', projectName: 'PISA New Generation' } }], isLast: true });
        }
        return json({ values: [{ id: 11, name: 'Other Board', type: 'scrum', location: { projectKey: 'ENG', projectName: 'Engineering' } }], isLast: true });
      }
      if (path.endsWith('/rest/agile/1.0/board/77/sprint')) return json({ values: [{ id: 701, name: 'PISA Sprint 1' }] });
      if (path.endsWith('/rest/agile/1.0/board/11/sprint')) return json({ values: [] });
      return json({}, 404);
    };
    const editing = createJiraEditing({
      readSettings: async () => ({ 'editing-token': 'tok' }),
      request,
      binaryRequest: async () => ({ status: 200, body: Buffer.alloc(0), contentType: null }),
    });
    const reply = await editing.handle('/edit/containers', JSON.stringify({ issueUrl: 'https://jira.example.com/browse/PISA-7' }));
    expect(reply.status).toBe(200);
    const containers = (reply.body as { ok: true; data: { containers: Array<{ id: string; name: string; kind: string; key?: string | null }> } }).data.containers;
    expect(containers).toContainEqual({ id: 'PISA', key: 'PISA', name: 'PISA New Generation', kind: 'project' });
    expect(containers.some((entry) => entry.id === 'board-77' && entry.name === 'PISA New Generation Board')).toBe(true);
    expect(containers.some((entry) => entry.id === 'sprint-701' && entry.name === 'PISA Sprint 1')).toBe(true);
  });

  test('pages and searches board scopes without a fixed board cap', async () => {
    const request: JiraJsonRequester = async (_method, url) => {
      const parsed = new URL(url);
      const path = parsed.pathname;
      if (path.endsWith('/rest/api/2/project')) {
        return json([
          { key: 'PISA', name: 'PISA New Generation' },
          { key: 'ENG', name: 'Engineering' },
        ]);
      }
      if (path.endsWith('/rest/agile/1.0/board')) {
        const name = parsed.searchParams.get('name');
        if (name === 'pisa') {
          return json({
            values: [{ id: 77, name: 'PISA New Generation Board', type: 'scrum', location: { projectKey: 'PISA', projectName: 'PISA New Generation' } }],
            isLast: true,
          });
        }
        const startAt = Number(parsed.searchParams.get('startAt') ?? '0');
        if (startAt >= 50) {
          return json({ values: [{ id: 51, name: 'Later Board', type: 'kanban', location: { projectKey: 'ENG', projectName: 'Engineering' } }], isLast: true });
        }
        return json({
          values: Array.from({ length: 50 }, (_, index) => ({
            id: index + 1, name: `Board ${index + 1}`, type: index === 0 ? 'scrum' : 'kanban',
            location: { projectKey: 'ENG', projectName: 'Engineering' },
          })),
          isLast: false,
        });
      }
      if (path.endsWith('/rest/agile/1.0/board/1/sprint')) return json({ values: [{ id: 501, name: 'Sprint 1' }] });
      return json({}, 404);
    };
    const editing = createJiraEditing({
      readSettings: async () => ({ 'editing-token': 'tok' }),
      request,
      binaryRequest: async () => ({ status: 200, body: Buffer.alloc(0), contentType: null }),
    });
    const first = await editing.handle('/edit/board-scopes', JSON.stringify({ issueUrl: 'https://jira.example.com/browse/PISA-7' }));
    expect(first.status).toBe(200);
    const firstData = (first.body as { ok: true; data: Record<string, any> }).data;
    expect(firstData.boards).toHaveLength(50);
    expect(firstData.hasMoreBoards).toBe(true);
    expect(firstData.nextBoardStartAt).toBe(50);
    expect(firstData.projects).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'PISA', name: 'PISA New Generation', kind: 'project' }),
    ]));
    expect(firstData.sprints).toEqual([expect.objectContaining({ id: 'sprint-501', name: 'Sprint 1' })]);

    const next = await editing.handle('/edit/board-scopes', JSON.stringify({ issueUrl: 'https://jira.example.com/browse/PISA-7', startAt: 50 }));
    expect(next.status).toBe(200);
    const nextData = (next.body as { ok: true; data: Record<string, any> }).data;
    expect(nextData.boards).toEqual([expect.objectContaining({ id: 'board-51', name: 'Later Board' })]);
    expect(nextData.hasMoreBoards).toBe(false);

    const searched = await editing.handle('/edit/board-scopes', JSON.stringify({ issueUrl: 'https://jira.example.com/browse/PISA-7', query: 'pisa' }));
    expect(searched.status).toBe(200);
    const searchedData = (searched.body as { ok: true; data: Record<string, any> }).data;
    expect(searchedData.boards).toEqual([expect.objectContaining({ id: 'board-77', name: 'PISA New Generation Board' })]);
    expect(searchedData.projects).toEqual([expect.objectContaining({ id: 'PISA', name: 'PISA New Generation' })]);
  });

  test('lists projects, boards and active sprints as scopes', async () => {
    const { editing } = fakeJira();
    const listed = await editing.handle('/edit/containers', JSON.stringify({ issueUrl }));
    expect(listed).toEqual({
      status: 200,
      body: { ok: true, data: { containers: [
        { id: 'board-11', key: null, name: 'Orbit Scrum', kind: 'board', parent: { id: 'PROJ', key: 'PROJ', name: 'Project One' } },
        { id: 'board-12', key: null, name: 'Orbit Kanban', kind: 'board', parent: { id: 'PROJ', key: 'PROJ', name: 'Project One' } },
        { id: 'sprint-501', key: null, name: 'Sprint 1', kind: 'sprint', parent: { id: 'board-11', key: null, name: 'Orbit Scrum' } },
        { id: 'ENG', key: 'ENG', name: 'Engineering', kind: 'project' },
        { id: 'PROJ', key: 'PROJ', name: 'Project One', kind: 'project' },
      ] } },
    });
  });

  test('returns all editable custom fields without an 80-field cutoff', async () => {
    const fields: Record<string, unknown> = {
      summary: { required: true, name: 'Summary' },
    };
    const issueFields: Record<string, unknown> = { summary: 'Many fields' };
    for (let index = 1; index <= 85; index += 1) {
      const id = `customfield_${10000 + index}`;
      fields[id] = { required: false, name: `Field ${index}`, schema: { type: 'string' } };
      issueFields[id] = index === 85 ? 'last value' : `value ${index}`;
    }
    const request: JiraJsonRequester = async (_method, url) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/rest/api/2/field')) return json([]);
      if (path.endsWith('/editmeta')) return json({ fields });
      if (path.endsWith('/issue/PROJ-1')) return json({ key: 'PROJ-1', fields: issueFields });
      return json({}, 404);
    };
    const editing = createJiraEditing({
      readSettings: async () => ({ 'editing-token': 'tok' }),
      request,
      binaryRequest: async () => ({ status: 200, body: Buffer.alloc(0), contentType: null }),
    });
    const reply = await editing.handle('/edit/meta', JSON.stringify({ identifier: 'PROJ-1', issueUrl }));
    expect(reply.status).toBe(200);
    const meta = (reply.body as { ok: true; data: Record<string, any> }).data;
    expect(meta.customFields).toHaveLength(85);
    expect(meta.customFields.at(-1)).toMatchObject({ id: 'customfield_10085', name: 'Field 85', value: 'last value' });
  });

  test('lists workflow transitions and performs a state transition', async () => {
    const { calls, editing } = fakeJira();
    const listed = await editing.handle('/edit/transitions', JSON.stringify({ identifier: 'PROJ-1', issueUrl }));
    expect(listed).toEqual({
      status: 200,
      body: { ok: true, data: { identifier: 'PROJ-1', transitions: [
        { id: '31', name: 'Start progress', toId: '3', toName: 'In Progress', toCategory: 'in-progress' },
        { id: '41', name: 'Resolve', toId: '5', toName: 'Done', toCategory: 'done' },
      ] } },
    });
    const moved = await editing.handle('/edit/transition', JSON.stringify({ identifier: 'PROJ-1', issueUrl, transitionId: '31' }));
    expect(moved).toEqual({ status: 200, body: { ok: true, data: { identifier: 'PROJ-1', transitioned: true } } });
    const post = calls.find((call) => call.method === 'POST' && call.url.endsWith('/transitions'));
    expect(JSON.parse(post?.body ?? '{}')).toEqual({ transition: { id: '31' } });
    const invalid = await editing.handle('/edit/transition', JSON.stringify({ identifier: 'PROJ-1', issueUrl, transitionId: 'next' }));
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ ok: false, error: { code: 'INVALID' } });

    const refused = fakeJira({ updateStatus: 400, updateBody: { errorMessages: [], errors: { customfield_10002: 'required' } } });
    const rejected = await refused.editing.handle('/edit/transition', JSON.stringify({ identifier: 'PROJ-1', issueUrl, transitionId: '41' }));
    expect(rejected.status).toBe(400);
    expect(rejected.body).toMatchObject({ ok: false, error: { code: 'JIRA_REJECTED' } });
    expect((rejected.body as { error: { message: string } }).error.message).toContain('Story Points (customfield_10002): required');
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

  test('refuses plain HTTP issue URLs before sending the editing token', async () => {
    const { calls, editing } = fakeJira();
    const reply = await editing.handle('/edit/meta', JSON.stringify({
      identifier: 'PROJ-1',
      issueUrl: 'http://jira.example.com/jira/browse/PROJ-1',
    }));
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ ok: false, error: { code: 'INVALID' } });
    expect(calls).toHaveLength(0);
  });

  test('times out an edit operation and stops calling Jira after its shared budget', async () => {
    const calls: string[] = [];
    const editing = createJiraEditing({
      readSettings: async () => ({ 'editing-token': 'tok' }),
      timeoutMs: 20,
      request: async (method, url) => {
        calls.push(`${method} ${url}`);
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
        return json({ fields: { labels: {} } });
      },
    });
    const reply = await editing.handle('/edit/labels', JSON.stringify({
      issueUrl,
      identifier: 'PROJ-1',
      query: 'a',
    }));
    expect(reply.status).toBe(504);
    expect(reply.body).toMatchObject({ ok: false, error: { code: 'JIRA_TIMEOUT' } });
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    expect(calls).toHaveLength(1);
  });
});
