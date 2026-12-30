import { describe, expect, test } from 'bun:test';

import { createJiraEditing, type JiraBinaryRequester, type JiraJsonRequester, type JiraJsonResult, type JiraUploadRequester } from '../editing.ts';

const issueUrl = 'https://jira.example.com/jira/browse/PROJ-1';
const json = (body: unknown, status = 200): JiraJsonResult => ({ status, body: status === 204 ? '' : JSON.stringify(body) });

const editmeta = {
  fields: {
    summary: { required: true, name: 'Summary', schema: { type: 'string', system: 'summary' } },
    description: { required: false, name: 'Description', schema: { type: 'string', system: 'description' } },
    customfield_10010: {
      required: false,
      name: 'Customer tier',
      schema: { type: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' },
      allowedValues: [{ id: 'gold', name: 'Gold' }, { id: 'silver', name: 'Silver' }],
    },
    customfield_10011: {
      required: false,
      name: 'Regions',
      schema: { type: 'array', items: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:multiselect' },
      allowedValues: [{ id: 'eu', name: 'Europe' }, { id: 'na', name: 'North America' }],
    },
    customfield_10012: {
      required: false,
      name: 'Effort',
      schema: { type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float' },
    },
    customfield_10013: {
      required: false,
      name: 'Launch date',
      schema: { type: 'date', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:datepicker' },
    },
    customfield_10014: {
      required: false,
      name: 'Notes',
      schema: { type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea' },
    },
    customfield_10002: { required: false, name: 'Story Points', schema: { type: 'number' } },
  },
};

const issue = {
  key: 'PROJ-1',
  fields: {
    summary: 'Existing summary',
    description: 'h1. Existing',
    project: { key: 'PROJ' },
    priority: { id: '2', name: 'High' },
    customfield_10010: { id: 'gold', name: 'Gold' },
    customfield_10011: [{ id: 'eu', name: 'Europe' }],
    customfield_10012: 5,
    customfield_10013: '2026-03-04',
    customfield_10014: 'h1. Line one\n\n* item',
    customfield_10002: 8,
  },
};

const createMeta = {
  projects: [{
    id: '10',
    key: 'PROJ',
    name: 'Project One',
    issuetypes: [
      {
        id: '10001',
        name: 'Task',
        fields: {
          summary: { required: true, name: 'Summary', schema: { type: 'string' } },
          description: { required: false, name: 'Description', schema: { type: 'string' } },
          project: { required: true, name: 'Project', schema: { type: 'project' } },
          issuetype: { required: true, name: 'Issue Type', schema: { type: 'issuetype' } },
          priority: { required: false, name: 'Priority', schema: { type: 'priority' }, allowedValues: [{ id: '2', name: 'High' }] },
          components: { required: false, name: 'Components', schema: { type: 'array', items: 'component' }, allowedValues: [{ id: 'c1', name: 'API' }] },
          customfield_10011: {
            required: true,
            name: 'Regions',
            schema: { type: 'array', items: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:multiselect' },
            allowedValues: [{ id: 'eu', name: 'Europe' }, { id: 'na', name: 'North America' }],
            defaultValue: [{ id: 'eu', name: 'Europe' }],
          },
          assignee: { required: false, name: 'Assignee', schema: { type: 'user' } },
        },
      },
      { id: '10002', name: 'Bug', fields: { summary: { required: true, name: 'Summary', schema: { type: 'string' } } } },
    ],
  }],
};

const fakeJira = (options: {
  settings?: Record<string, string>;
  createFailure?: { status: number; body: unknown };
  uploadStatus?: number;
  uploadBody?: unknown;
  boardIssuePage?: (startAt: number) => unknown;
  commentsPage?: (startAt: number) => unknown;
} = {}) => {
  const calls: Array<{ method: string; url: string; headers: Record<string, string>; body?: string | Buffer }> = [];
  const uploads: Array<{ url: string; headers: Record<string, string>; body: Buffer }> = [];
  let createdKey = 'PROJ-77';
  const request: JiraJsonRequester = async (method, url, headers, body) => {
    calls.push({ method, url, headers, ...(body !== undefined ? { body } : {}) });
    const parsed = new URL(url);
    const path = parsed.pathname;
    if (method === 'GET' && path.endsWith('/rest/api/2/field')) {
      return json([
        { id: 'customfield_10002', name: 'Story Points', schema: { custom: 'com.pyxis.greenhopper.jira:jsw-story-points', type: 'number' } },
        { id: 'customfield_10010', name: 'Customer tier', schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select', type: 'option' } },
      ]);
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/myself')) return json({ name: 'arivera', displayName: 'Rivera Alex' });
    if (method === 'GET' && path.endsWith('/rest/api/2/project')) {
      return json([{ id: '10', key: 'PROJ', name: 'Project One' }, { id: '11', key: 'ENG', name: 'Engineering' }]);
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/issue/PROJ-1/editmeta')) return json(editmeta);
    if (method === 'GET' && path.endsWith('/rest/api/2/issue/PROJ-1/transitions')) return json({ transitions: [] });
    if (method === 'GET' && path.endsWith('/rest/api/2/issue/PROJ-1')) {
      if (parsed.searchParams.get('fields') === 'issuelinks') {
        return json({
          fields: {
            issuelinks: [
              {
                id: '200',
                type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
                outwardIssue: {
                  key: 'PROJ-2',
                  fields: {
                    summary: 'Blocked follow-up',
                    status: { name: 'In Progress', statusCategory: { key: 'indeterminate', name: 'In Progress' } },
                    priority: { name: 'High' },
                  },
                },
              },
              {
                id: '201',
                type: { name: 'Duplicate', inward: 'duplicates', outward: 'is duplicated by' },
                inwardIssue: {
                  key: 'PROJ-3',
                  fields: { summary: 'Maybe duplicate', status: { name: 'Open', statusCategory: { key: 'new' } } },
                },
              },
            ],
          },
        });
      }
      return json(issue);
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/issue/createmeta')) {
      const projectKey = parsed.searchParams.get('projectKeys') ?? '';
      if (projectKey === '') return json({ projects: [] });
      return json({
        projects: [{ ...createMeta.projects[0], key: projectKey, name: projectKey === 'ENG' ? 'Engineering' : 'Project One' }],
      });
    }
    if (method === 'POST' && path.endsWith('/rest/api/2/issue')) {
      if (options.createFailure) return json(options.createFailure.body, options.createFailure.status);
      return json({ id: '1099', key: createdKey, self: `${issueUrl.split('/browse')[0]}/rest/api/2/issue/1099` }, 201);
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/filter/favourite')) {
      return json([{ id: 10001, name: 'My open', jql: 'assignee = currentUser()' }, { id: 'bad', name: 'Bad' }]);
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/issue/PROJ-1/comment')) {
      const startAt = Number(parsed.searchParams.get('startAt') ?? '0');
      if (options.commentsPage) return json(options.commentsPage(startAt));
      return json({ comments: [], total: 0, startAt, maxResults: 50 });
    }
    if (method === 'GET' && path.endsWith('/rest/agile/1.0/board/11/configuration')) {
      return json({
        columnConfig: {
          columns: [
            { name: 'To Do', statuses: [{ id: '1' }] },
            { name: 'In Progress', statuses: [{ id: '3' }] },
            { name: 'Done', statuses: [{ id: '5' }] },
          ],
        },
      });
    }
    if (method === 'GET' && path.endsWith('/rest/agile/1.0/board/11')) {
      return json({ id: 11, name: 'Orbit Scrum', location: { projectKey: 'PROJ' } });
    }
    if (method === 'GET' && path.endsWith('/rest/agile/1.0/board/11/issue')) {
      const startAt = Number(parsed.searchParams.get('startAt') ?? '0');
      if (options.boardIssuePage) return json(options.boardIssuePage(startAt));
      return json({
        startAt: 0,
        maxResults: 100,
        total: 2,
        issues: [
          {
            key: 'PROJ-21',
            fields: {
              summary: 'Board card one',
              description: 'h1. Goal\n\n* one',
              status: { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } },
              priority: { name: 'High' },
              assignee: { displayName: 'Rivera Alex' },
              labels: ['Frontend', 'Board'],
              issuetype: { name: 'Task' },
              updated: '2026-12-30T10:00:00.000Z',
              parent: { key: 'PROJ-10', fields: { summary: 'Parent epic' } },
              comment: { total: 2 },
              attachment: [{ id: '1' }, { id: '2' }],
            },
          },
          {
            key: 'PROJ-22',
            fields: {
              summary: 'Board card two',
              status: { id: '5', name: 'Done', statusCategory: { key: 'done' } },
              issuetype: { name: 'Bug' },
              updated: '2026-12-30T09:00:00.000Z',
            },
          },
        ],
      });
    }
    if (method === 'GET' && path.endsWith('/rest/agile/1.0/sprint/501')) {
      return json({ id: 501, name: 'Orbit Sprint 12', originBoardId: 11 });
    }
    if (method === 'GET' && path.endsWith('/rest/agile/1.0/sprint/501/issue')) {
      return json({ issues: [] });
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/project/PROJ/statuses')) {
      return json([{
        name: 'Task',
        statuses: [
          { id: '1', name: 'Open', statusCategory: { key: 'new' } },
          { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } },
          { id: '5', name: 'Done', statusCategory: { key: 'done' } },
        ],
      }]);
    }
    if (method === 'GET' && path.endsWith('/rest/api/2/search')) {
      return json({
        issues: [{
          key: 'PROJ-21',
          fields: {
            summary: 'Search card',
            status: { id: '1', name: 'Open', statusCategory: { key: 'new' } },
            issuetype: { name: 'Task' },
          },
        }],
      });
    }
    if (method === 'PUT' && path.endsWith('/rest/api/2/issue/PROJ-1')) return json({}, 204);
    return json({ message: 'unexpected' }, 500);
  };
  const uploadRequest: JiraUploadRequester = async (url, headers, body) => {
    uploads.push({ url, headers, body });
    if (options.uploadStatus) return json(options.uploadBody ?? { errorMessages: ['upload denied'] }, options.uploadStatus);
    return json([{
      id: '501',
      filename: 'notes.txt',
      mimeType: 'text/plain',
      size: 5,
      content: 'https://jira.example.com/jira/secure/attachment/501/notes.txt',
    }], 200);
  };
  const settings = options.settings ?? { 'editing-token': 'tok' };
  const editing = createJiraEditing({
    readSettings: async () => settings,
    request,
    uploadRequest,
    binaryRequest: (async () => ({ status: 200, body: Buffer.alloc(0), contentType: null })) as JiraBinaryRequester,
  });
  return { calls, uploads, editing, setCreatedKey: (key: string) => { createdKey = key; } };
};

describe('Jira editing service new capabilities', () => {
  test('returns generic custom fields from editmeta with values and updates them by kind', async () => {
    const { calls, editing } = fakeJira();
    const loaded = await editing.handle('/edit/meta', JSON.stringify({ identifier: 'PROJ-1', issueUrl }));
    expect(loaded.status).toBe(200);
    const meta = (loaded.body as { data: { customFields: Array<Record<string, unknown>> } }).data;
    expect(meta.customFields).toEqual([
      {
        id: 'customfield_10010', name: 'Customer tier', kind: 'select', required: false,
        value: 'gold', selected: [], options: [{ id: 'gold', name: 'Gold' }, { id: 'silver', name: 'Silver' }], editable: true,
      },
      {
        id: 'customfield_10011', name: 'Regions', kind: 'multiselect', required: false,
        value: 'eu', selected: ['eu'], options: [{ id: 'eu', name: 'Europe' }, { id: 'na', name: 'North America' }], editable: true,
      },
      {
        id: 'customfield_10012', name: 'Effort', kind: 'number', required: false,
        value: '5', selected: [], options: [], editable: true,
      },
      {
        id: 'customfield_10013', name: 'Launch date', kind: 'date', required: false,
        value: '2026-03-04', selected: [], options: [], editable: true,
      },
      {
        id: 'customfield_10014', name: 'Notes', kind: 'textarea', required: false,
        value: '# Line one\n\n- item', selected: [], options: [], editable: true,
      },
    ]);

    const updated = await editing.handle('/edit/update', JSON.stringify({
      identifier: 'PROJ-1',
      issueUrl,
      customFields: {
        customfield_10010: 'silver',
        customfield_10011: ['eu', 'na'],
        customfield_10012: '6.5',
        customfield_10013: '2026-04-01',
        customfield_10014: '## Updated notes\n\n- item',
      },
    }));
    expect(updated).toEqual({ status: 200, body: { ok: true, data: { identifier: 'PROJ-1', updated: true } } });
    const put = calls.find((call) => call.method === 'PUT');
    expect(JSON.parse(String(put?.body ?? '{}'))).toEqual({
      fields: {
        customfield_10010: { id: 'silver' },
        customfield_10011: [{ id: 'eu' }, { id: 'na' }],
        customfield_10012: 6.5,
        customfield_10013: '2026-04-01',
        customfield_10014: 'h2. Updated notes\n\n* item',
      },
    });

    const badNumber = await editing.handle('/edit/update', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, customFields: { customfield_10012: 'many' },
    }));
    expect(badNumber.status).toBe(400);
    expect(badNumber.body).toMatchObject({ ok: false, error: { code: 'INVALID' } });
  });

  test('loads Jira board columns and issues, including sprint and project fallbacks', async () => {
    const { editing, calls } = fakeJira();
    const boardReply = await editing.handle('/edit/board', JSON.stringify({
      issueUrl, containerId: 'board-11', containerName: 'Ignored name',
    }));
    expect(boardReply.status).toBe(200);
    const board = (boardReply.body as { data: Record<string, any> }).data;
    expect(board.scope).toEqual({ id: 'board-11', name: 'Orbit Scrum', kind: 'board', projectKey: 'PROJ' });
    expect(board.columns.map((column: { name: string }) => column.name)).toEqual(['To Do', 'In Progress', 'Done']);
    expect(board.columns[1]).toMatchObject({
      statusIds: ['3'], statusNames: ['In Progress'], categories: ['in-progress'],
    });
    expect(board.issues).toHaveLength(2);
    expect(board.paging).toEqual({ startAt: 0, maxResults: 100, total: 2, hasMore: false, nextStartAt: null });
    const issueCalls = () => calls.filter((call) => call.url.includes('/rest/agile/1.0/board/11/issue')).length;
    const issueCallsAfterFirst = issueCalls();
    const cachedReply = await editing.handle('/edit/board', JSON.stringify({
      issueUrl, containerId: 'board-11',
    }));
    expect(cachedReply.status).toBe(200);
    expect(issueCalls()).toBe(issueCallsAfterFirst);
    const freshReply = await editing.handle('/edit/board', JSON.stringify({
      issueUrl, containerId: 'board-11', fresh: true,
    }));
    expect(freshReply.status).toBe(200);
    expect(issueCalls()).toBe(issueCallsAfterFirst + 1);
    expect(board.issues[0]).toMatchObject({
      identifier: 'PROJ-21',
      title: 'Board card one',
      url: 'https://jira.example.com/jira/browse/PROJ-21',
      state: { id: '3', name: 'In Progress', category: 'in-progress' },
      issueType: 'Task',
      priority: 'High',
      assignee: 'Rivera Alex',
      labels: ['Frontend', 'Board'],
      description: '# Goal\n\n- one',
      commentCount: 2,
      attachmentCount: 2,
      parent: { identifier: 'PROJ-10', title: 'Parent epic' },
    });

    const sprintReply = await editing.handle('/edit/board', JSON.stringify({
      issueUrl, containerId: 'sprint-501',
    }));
    expect(sprintReply.status).toBe(200);
    const sprint = (sprintReply.body as { data: Record<string, any> }).data;
    expect(sprint.scope).toEqual({ id: 'sprint-501', name: 'Orbit Sprint 12', kind: 'sprint', projectKey: 'PROJ' });
    expect(sprint.columns.map((column: { name: string }) => column.name)).toEqual(['To Do', 'In Progress', 'Done']);

    const projectReply = await editing.handle('/edit/board', JSON.stringify({
      issueUrl, containerId: 'proj', containerName: 'Project One',
    }));
    expect(projectReply.status).toBe(200);
    const project = (projectReply.body as { data: Record<string, any> }).data;
    expect(project.scope).toEqual({ id: 'PROJ', name: 'Project One', kind: 'project', projectKey: 'PROJ' });
    expect(project.columns[0]).toMatchObject({ id: 'todo', statusIds: ['1'], categories: ['todo', 'backlog', 'triage'] });
    expect(project.issues[0]).toMatchObject({ identifier: 'PROJ-21', title: 'Search card' });

    const filterReply = await editing.handle('/edit/board', JSON.stringify({
      issueUrl, containerId: 'filter-10001', containerName: 'My open filter',
      queryJql: 'project = PROJ ORDER BY created ASC',
    }));
    expect(filterReply.status).toBe(200);
    const filtered = (filterReply.body as { data: Record<string, any> }).data;
    expect(filtered.scope).toEqual({ id: 'filter-10001', name: 'My open filter', kind: 'filter', projectKey: 'PROJ' });
    const filterSearch = calls.filter((call) => call.url.includes('/rest/api/2/search')).at(-1);
    expect(new URL(String(filterSearch?.url)).searchParams.get('jql')).toBe('filter = 10001 AND (project = PROJ) ORDER BY created ASC');

    const allReply = await editing.handle('/edit/board', JSON.stringify({ issueUrl, containerId: 'all' }));
    expect(allReply.status).toBe(200);
    const all = (allReply.body as { data: Record<string, any> }).data;
    expect(all.scope).toEqual({ id: 'all', name: 'All issues', kind: 'all', projectKey: 'PROJ' });
    const allSearch = calls.filter((call) => call.url.includes('/rest/api/2/search')).at(-1);
    expect(new URL(String(allSearch?.url)).searchParams.get('jql')).toBe('ORDER BY updated DESC');

    const badReply = await editing.handle('/edit/board', JSON.stringify({ issueUrl, containerId: '' }));
    expect(badReply.status).toBe(400);
  });

  test('pages board issues by startAt and invalidates all cached pages on fresh refresh', async () => {
    const issueAt = (key: string, title: string) => ({
      key,
      fields: {
        summary: title,
        status: { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        issuetype: { name: 'Task' },
      },
    });
    const { editing, calls } = fakeJira({
      boardIssuePage: (startAt) => startAt === 0
        ? { startAt: 0, maxResults: 2, total: 3, issues: [issueAt('PROJ-21', 'Page one A'), issueAt('PROJ-22', 'Page one B')] }
        : { startAt, maxResults: 2, total: 3, issues: [issueAt('PROJ-23', 'Page two')] },
    });
    const first = await editing.handle('/edit/board', JSON.stringify({ issueUrl, containerId: 'board-11' }));
    expect(first.status).toBe(200);
    const pageOne = (first.body as { data: Record<string, any> }).data;
    expect(pageOne.issues.map((entry: { identifier: string }) => entry.identifier)).toEqual(['PROJ-21', 'PROJ-22']);
    expect(pageOne.paging).toEqual({ startAt: 0, maxResults: 2, total: 3, hasMore: true, nextStartAt: 2 });

    const issueCalls = () => calls.filter((call) => call.url.includes('/rest/agile/1.0/board/11/issue')).length;
    const second = await editing.handle('/edit/board', JSON.stringify({ issueUrl, containerId: 'board-11', startAt: 2 }));
    expect(second.status).toBe(200);
    const pageTwo = (second.body as { data: Record<string, any> }).data;
    expect(pageTwo.issues.map((entry: { identifier: string }) => entry.identifier)).toEqual(['PROJ-23']);
    expect(pageTwo.paging).toEqual({ startAt: 2, maxResults: 2, total: 3, hasMore: false, nextStartAt: null });
    const issueCall = calls.filter((call) => call.url.includes('/rest/agile/1.0/board/11/issue')).at(-1);
    expect(new URL(String(issueCall?.url)).searchParams.get('startAt')).toBe('2');
    expect(new URL(String(issueCall?.url)).searchParams.get('maxResults')).toBe('100');

    const callsAfterTwoPages = issueCalls();
    const cachedSecond = await editing.handle('/edit/board', JSON.stringify({ issueUrl, containerId: 'board-11', startAt: 2 }));
    expect(cachedSecond.status).toBe(200);
    expect(issueCalls()).toBe(callsAfterTwoPages);

    const fresh = await editing.handle('/edit/board', JSON.stringify({ issueUrl, containerId: 'board-11', fresh: true }));
    expect(fresh.status).toBe(200);
    expect(issueCalls()).toBe(callsAfterTwoPages + 1);
    const afterInvalidate = await editing.handle('/edit/board', JSON.stringify({ issueUrl, containerId: 'board-11', startAt: 2 }));
    expect(afterInvalidate.status).toBe(200);
    expect(issueCalls()).toBe(callsAfterTwoPages + 2);
  });

  test('loads create metadata for a project and issue type and creates issues', async () => {
    const { calls, editing } = fakeJira();
    const metaReply = await editing.handle('/edit/create-meta', JSON.stringify({ issueUrl }));
    expect(metaReply.status).toBe(200);
    const meta = (metaReply.body as { data: Record<string, any> }).data;
    expect(meta.projects).toEqual([
      { key: 'ENG', name: 'Engineering' },
      { key: 'PROJ', name: 'Project One' },
    ]);
    expect(meta.projectKey).toBe('ENG');
    const projectMeta = await editing.handle('/edit/create-meta', JSON.stringify({ issueUrl, project: 'PROJ', issueType: '10001' }));
    const selected = (projectMeta.body as { data: Record<string, any> }).data;
    expect(selected.projectKey).toBe('PROJ');
    expect(selected.issueTypeId).toBe('10001');
    expect(selected.issueTypes).toEqual([{ id: '10001', name: 'Task' }, { id: '10002', name: 'Bug' }]);
    expect(selected.fields.map((field: { id: string }) => field.id)).toEqual([
      'summary', 'customfield_10011', 'description', 'priority', 'assignee', 'components',
    ]);
    const regions = selected.fields.find((field: { id: string }) => field.id === 'customfield_10011');
    expect(regions).toMatchObject({ required: true, kind: 'multiselect', selected: ['eu'], options: [{ id: 'eu', name: 'Europe' }, { id: 'na', name: 'North America' }] });

    const created = await editing.handle('/edit/create', JSON.stringify({
      issueUrl,
      project: 'proj',
      issueType: '10001',
      fields: {
        summary: 'New issue',
        description: '**Bold**',
        priority: '2',
        components: ['c1'],
        customfield_10011: ['eu', 'na'],
        assignee: 'arivera',
      },
    }));
    expect(created).toEqual({
      status: 200,
      body: { ok: true, data: { identifier: 'PROJ-77', key: 'PROJ-77', url: 'https://jira.example.com/jira/browse/PROJ-77' } },
    });
    const post = calls.find((call) => call.method === 'POST' && new URL(call.url).pathname.endsWith('/rest/api/2/issue'));
    expect(JSON.parse(String(post?.body ?? '{}'))).toEqual({
      fields: {
        project: { key: 'PROJ' },
        issuetype: { id: '10001' },
        summary: 'New issue',
        description: '*Bold*',
        priority: { id: '2' },
        components: [{ id: 'c1' }],
        customfield_10011: [{ id: 'eu' }, { id: 'na' }],
        assignee: { name: 'arivera' },
      },
    });

    const missingRequired = await editing.handle('/edit/create', JSON.stringify({
      issueUrl, project: 'PROJ', issueType: '10001', fields: { summary: 'No regions' },
    }));
    expect(missingRequired.status).toBe(400);
    expect(missingRequired.body).toMatchObject({ ok: false, error: { code: 'INVALID' } });
    expect((missingRequired.body as { error: { message: string } }).error.message).toContain('Regions is required');
  });

  test('falls back to Jira 9 paginated createmeta endpoints when the legacy route is gone', async () => {
    const calls: Array<{ method: string; path: string; query: string }> = [];
    let createdBody: unknown = null;
    const editing = createJiraEditing({
      readSettings: async () => ({ 'editing-token': 'tok' }),
      binaryRequest: async () => ({ status: 200, body: Buffer.alloc(0), contentType: null }),
      request: async (method, url, _headers, body) => {
        const parsed = new URL(url);
        const path = parsed.pathname;
        calls.push({ method, path, query: parsed.search });
        if (path.endsWith('/rest/api/2/field')) return json([]);
        if (path.endsWith('/rest/api/2/project')) return json([{ id: '20', key: 'PISANG', name: 'Pisang' }]);
        if (path.endsWith('/rest/api/2/issue/createmeta')) {
          return json({ errorMessages: ['Issue Does Not Exist'] }, 404);
        }
        if (path.endsWith('/rest/api/2/issue/createmeta/PISANG/issuetypes')) {
          const startAt = Number(parsed.searchParams.get('startAt') ?? '0');
          if (startAt === 0) {
            return json({ maxResults: 50, startAt: 0, total: 2, last: false, values: [{ id: '10001', name: 'Task' }] });
          }
          return json({ maxResults: 50, startAt: 1, total: 2, last: true, values: [{ id: '10002', name: 'Bug' }] });
        }
        if (path.endsWith('/rest/api/2/issue/createmeta/PISANG/issuetypes/10001')) {
          const startAt = Number(parsed.searchParams.get('startAt') ?? '0');
          if (startAt === 0) {
            return json({
              maxResults: 1, startAt: 0, total: 2, last: false,
              values: [{ fieldId: 'summary', name: 'Summary', required: true, schema: { type: 'string' } }],
            });
          }
          return json({
            maxResults: 1, startAt: 1, total: 2, last: true,
            values: [{
              fieldId: 'customfield_10011', name: 'Regions', required: true,
              schema: { type: 'array', items: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:multiselect' },
              allowedValues: [{ id: 'eu', name: 'Europe' }],
            }],
          });
        }
        if (method === 'POST' && path.endsWith('/rest/api/2/issue')) {
          createdBody = body ? JSON.parse(body) : null;
          return json({ id: '300', key: 'PISANG-300' }, 201);
        }
        return json({}, 500);
      },
    });

    const metaReply = await editing.handle('/edit/create-meta', JSON.stringify({
      issueUrl: 'https://jira.example.com/jira/browse/PISANG-210',
      project: 'PISANG',
      issueType: '10001',
    }));
    expect(metaReply.status).toBe(200);
    const meta = (metaReply.body as { data: Record<string, any> }).data;
    expect(meta.issueTypes).toEqual([{ id: '10001', name: 'Task' }, { id: '10002', name: 'Bug' }]);
    expect(meta.fields.map((field: { id: string }) => field.id)).toEqual(['summary', 'customfield_10011']);
    expect(calls.some((call) => call.path.endsWith('/createmeta/PISANG/issuetypes') && call.query.includes('startAt=1'))).toBe(true);
    expect(calls.some((call) => call.path.endsWith('/createmeta/PISANG/issuetypes/10001') && call.query.includes('startAt=1'))).toBe(true);

    const createReply = await editing.handle('/edit/create', JSON.stringify({
      issueUrl: 'https://jira.example.com/jira/browse/PISANG-210',
      project: 'PISANG',
      issueType: '10001',
      fields: { summary: 'Created via Jira 9 metadata', customfield_10011: ['eu'] },
    }));
    expect(createReply).toEqual({
      status: 200,
      body: { ok: true, data: { identifier: 'PISANG-300', key: 'PISANG-300', url: 'https://jira.example.com/jira/browse/PISANG-300' } },
    });
    expect(createdBody).toEqual({
      fields: {
        project: { key: 'PISANG' },
        issuetype: { id: '10001' },
        summary: 'Created via Jira 9 metadata',
        customfield_10011: [{ id: 'eu' }],
      },
    });
  });

  test('loads create metadata for the requested project even when project list omits it, and falls back when create is refused', async () => {
    const editingFor = (handler: JiraJsonRequester) => createJiraEditing({
      readSettings: async () => ({ 'editing-token': 'tok' }),
      request: handler,
      binaryRequest: async () => ({ status: 200, body: Buffer.alloc(0), contentType: null }),
    });
    const app = editingFor(async (_method, url) => {
      const parsed = new URL(url);
      const path = parsed.pathname;
      if (path.endsWith('/rest/api/2/field')) return json([]);
      if (path.endsWith('/rest/api/2/project')) {
        return json([{ id: '10', key: 'PROJ', name: 'Project One' }, { id: '11', key: 'ENG', name: 'Engineering' }]);
      }
      if (path.endsWith('/rest/api/2/issue/createmeta')) {
        const projectKey = parsed.searchParams.get('projectKeys') ?? '';
        if (projectKey === 'PISANG') {
          return json({
            projects: [{
              key: 'PISANG',
              name: 'Pisang',
              issuetypes: [{
                id: '10001', name: 'Task',
                fields: { summary: { required: true, name: 'Summary', schema: { type: 'string' } } },
              }],
            }],
          });
        }
        if (projectKey === 'PROJ') {
          return json({
            projects: [{
              key: 'PROJ',
              name: 'Project One',
              issuetypes: [{
                id: '10001', name: 'Task',
                fields: { summary: { required: true, name: 'Summary', schema: { type: 'string' } } },
              }],
            }],
          });
        }
        return json({ errorMessages: ['Project not found'] }, 404);
      }
      return json({}, 500);
    });
    const direct = await app.handle('/edit/create-meta', JSON.stringify({
      issueUrl, project: 'PISANG', issueType: '10001',
    }));
    expect(direct.status).toBe(200);
    const directData = (direct.body as { data: Record<string, any> }).data;
    expect(directData.projectKey).toBe('PISANG');
    expect(directData.projects).toEqual([
      { key: 'ENG', name: 'Engineering' },
      { key: 'PISANG', name: 'PISANG' },
      { key: 'PROJ', name: 'Project One' },
    ]);

    const denied = editingFor(async (_method, url) => {
      const parsed = new URL(url);
      const path = parsed.pathname;
      if (path.endsWith('/rest/api/2/field')) return json([]);
      if (path.endsWith('/rest/api/2/project')) return json([{ id: '10', key: 'PROJ', name: 'Project One' }]);
      if (path.endsWith('/rest/api/2/issue/createmeta')) {
        if ((parsed.searchParams.get('projectKeys') ?? '') === 'PISANG') return json({ errorMessages: ['No create permission'] }, 403);
        return json({
          projects: [{
            key: 'PROJ', name: 'Project One',
            issuetypes: [{ id: '1', name: 'Task', fields: { summary: { required: true, name: 'Summary', schema: { type: 'string' } } } }],
          }],
        });
      }
      return json({}, 500);
    });
    const fallback = await denied.handle('/edit/create-meta', JSON.stringify({
      issueUrl, project: 'PISANG',
    }));
    expect(fallback.status).toBe(200);
    expect((fallback.body as { data: Record<string, any> }).data.projectKey).toBe('PROJ');

    const none = editingFor(async (_method, url) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/rest/api/2/field')) return json([]);
      if (path.endsWith('/rest/api/2/project')) return json([]);
      if (path.endsWith('/rest/api/2/issue/createmeta')) return json({ errorMessages: ['No create permission'] }, 403);
      return json({}, 500);
    });
    const refused = await none.handle('/edit/create-meta', JSON.stringify({ issueUrl, project: 'PISANG' }));
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ ok: false, error: { code: 'EDIT_AUTH_FAILED' } });
    expect((refused.body as { error: { message: string } }).error.message).toContain('No create permission');
  });

  test('updates and deletes comments with Markdown conversion and validates comment ids', async () => {
    const calls: Array<{ method: string; url: string; headers: Record<string, string>; body?: string | Buffer }> = [];
    const editing = createJiraEditing({
      readSettings: async () => ({ 'editing-token': 'tok' }),
      binaryRequest: async () => ({ status: 200, body: Buffer.alloc(0), contentType: null }),
      request: async (method, url, headers, body) => {
        calls.push({ method, url, headers, ...(body !== undefined ? { body } : {}) });
        if (method === 'PUT') return json({ id: '55' });
        if (method === 'DELETE') return json({}, 204);
        return json({}, 500);
      },
    });
    const updated = await editing.handle('/edit/comment-update', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, commentId: '55', body: ' **Edited** [link](https://example.com) ',
    }));
    expect(updated).toEqual({
      status: 200,
      body: { ok: true, data: { identifier: 'PROJ-1', commentId: '55', updated: true } },
    });
    expect(calls[0]).toMatchObject({
      method: 'PUT',
      url: 'https://jira.example.com/jira/rest/api/2/issue/PROJ-1/comment/55',
      headers: { authorization: 'Bearer tok' },
    });
    expect(JSON.parse(String(calls[0]?.body ?? '{}'))).toEqual({ body: '*Edited* [link|https://example.com]' });

    const deleted = await editing.handle('/edit/comment-delete', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, commentId: 55,
    }));
    expect(deleted).toEqual({
      status: 200,
      body: { ok: true, data: { identifier: 'PROJ-1', commentId: '55', deleted: true } },
    });
    expect(calls[1]).toMatchObject({
      method: 'DELETE',
      url: 'https://jira.example.com/jira/rest/api/2/issue/PROJ-1/comment/55',
    });
    expect(calls[1]?.headers.authorization).toBe('Bearer tok');

    const badId = await editing.handle('/edit/comment-update', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, commentId: '../55', body: 'Nope',
    }));
    expect(badId.status).toBe(400);
    expect(badId.body).toMatchObject({ ok: false, error: { code: 'INVALID' } });
    const emptyBody = await editing.handle('/edit/comment-update', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, commentId: '55', body: '   ',
    }));
    expect(emptyBody.status).toBe(400);
    expect(emptyBody.body).toMatchObject({ ok: false, error: { code: 'INVALID' } });
    expect(calls).toHaveLength(2);
  });

  test('pages older comments through the editing token with chronological order', async () => {
    const { editing, calls } = fakeJira({
      commentsPage: (startAt) => ({
        startAt,
        maxResults: 50,
        total: 120,
        comments: [
          { id: '102', body: '*older* two', created: '2026-01-02T00:00:00.000+0000', author: { displayName: 'Mona' } },
          { id: '101', body: 'older one', created: '2026-01-01T00:00:00.000+0000', author: { name: 'linus' } },
        ],
      }),
    });
    const reply = await editing.handle('/edit/comments', JSON.stringify({
      issueUrl, identifier: 'PROJ-1', startAt: 100,
    }));
    expect(reply.status).toBe(200);
    const data = (reply.body as { ok: true; data: Record<string, any> }).data;
    expect(data.identifier).toBe('PROJ-1');
    expect(data.comments.map((comment: { id: string }) => comment.id)).toEqual(['101', '102']);
    expect(data.comments[1]).toMatchObject({
      body: '**older** two',
      author: { name: 'Mona', avatarUrl: null },
    });
    expect(data.total).toBe(120);
    expect(data.hasMore).toBe(true);
    expect(data.nextStartAt).toBe(102);
    const call = calls.find((entry) => entry.method === 'GET' && entry.url.includes('/issue/PROJ-1/comment'));
    const query = new URL(String(call?.url)).searchParams;
    expect(query.get('startAt')).toBe('100');
    expect(query.get('maxResults')).toBe('50');
    expect(query.get('orderBy')).toBe('-created');
  });

  test('lists favourite filters and issue links through the editing token', async () => {
    const { editing } = fakeJira();
    const filters = await editing.handle('/edit/filters', JSON.stringify({ issueUrl }));
    expect(filters).toEqual({
      status: 200,
      body: { ok: true, data: { filters: [{ id: '10001', name: 'My open', jql: 'assignee = currentUser()' }] } },
    });
    const links = await editing.handle('/edit/links', JSON.stringify({ identifier: 'PROJ-1', issueUrl }));
    expect(links).toEqual({
      status: 200,
      body: {
        ok: true,
        data: {
          identifier: 'PROJ-1',
          links: [
            {
              id: '200', type: 'Blocks', relation: 'blocks', direction: 'outward',
              issue: {
                identifier: 'PROJ-2', title: 'Blocked follow-up',
                url: 'https://jira.example.com/jira/browse/PROJ-2',
                state: { name: 'In Progress', category: 'in-progress' }, priority: 'High',
              },
            },
            {
              id: '201', type: 'Duplicate', relation: 'duplicates', direction: 'inward',
              issue: {
                identifier: 'PROJ-3', title: 'Maybe duplicate',
                url: 'https://jira.example.com/jira/browse/PROJ-3',
                state: { name: 'Open', category: 'todo' }, priority: null,
              },
            },
          ],
        },
      },
    });
  });

  test('uploads attachments as multipart with the Jira token header and refuses invalid files', async () => {
    const { uploads, editing } = fakeJira();
    const uploaded = await editing.handle('/edit/upload', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, filename: '../notes.txt', mime: 'text/plain', base64: Buffer.from('hello').toString('base64'),
    }));
    expect(uploaded).toEqual({
      status: 200,
      body: {
        ok: true,
        data: {
          identifier: 'PROJ-1',
          attachment: {
            id: '501', filename: 'notes.txt', mime: 'text/plain', size: 5,
            url: 'https://jira.example.com/jira/secure/attachment/501/notes.txt',
          },
        },
      },
    });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.url).toBe('https://jira.example.com/jira/rest/api/2/issue/PROJ-1/attachments');
    expect(uploads[0]?.headers.authorization).toBe('Bearer tok');
    expect(uploads[0]?.headers['x-atlassian-token']).toBe('no-check');
    expect(uploads[0]?.headers['content-type']).toContain('multipart/form-data; boundary=');
    const text = uploads[0]?.body.toString('utf8') ?? '';
    expect(text).toContain('filename="notes.txt"');
    expect(text).toContain('Content-Type: text/plain');
    expect(text).toContain('hello');

    const invalid = await editing.handle('/edit/upload', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, filename: 'a.txt', mime: 'text/plain', base64: 'not base64!',
    }));
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ ok: false, error: { code: 'INVALID' } });
    const tooBig = await editing.handle('/edit/upload', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, filename: 'a.txt', mime: 'text/plain', base64: 'A'.repeat(6_000_000),
    }));
    expect(tooBig.status).toBe(413);
    expect(tooBig.body).toMatchObject({ ok: false, error: { code: 'ATTACHMENT_TOO_LARGE' } });
    expect(uploads).toHaveLength(1);

    const denied = fakeJira({ uploadStatus: 403, uploadBody: { errorMessages: ['No attach permission'] } });
    const refused = await denied.editing.handle('/edit/upload', JSON.stringify({
      identifier: 'PROJ-1', issueUrl, filename: 'a.txt', mime: 'text/plain', base64: Buffer.from('a').toString('base64'),
    }));
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ ok: false, error: { code: 'EDIT_AUTH_FAILED' } });
  });

  test('chooses a per-server token from editing-tokens and falls back to the single token', async () => {
    const { calls, editing } = fakeJira({
      settings: {
        'editing-token': 'default-token',
        'editing-tokens': JSON.stringify({
          'https://jira.example.com/jira/': 'jira-specific-token',
          'https://other.example.com': 'other-token',
        }),
      },
    });
    await editing.handle('/edit/me', JSON.stringify({ issueUrl }));
    expect(calls.at(-1)?.headers.authorization).toBe('Bearer jira-specific-token');
    const otherUrl = 'https://other.example.com/browse/PROJ-1';
    await editing.handle('/edit/me', JSON.stringify({ issueUrl: otherUrl }));
    expect(calls.at(-1)?.headers.authorization).toBe('Bearer other-token');
    const fallbackUrl = 'https://third.example.com/browse/PROJ-1';
    await editing.handle('/edit/me', JSON.stringify({ issueUrl: fallbackUrl }));
    expect(calls.at(-1)?.headers.authorization).toBe('Bearer default-token');
  });
});
