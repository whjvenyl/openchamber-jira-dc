import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Window } from 'happy-dom';

// End-to-end harness for the built Jira board page and SDK host protocol. The
// fake host approves the page capabilities, answers Jira service routes and
// records agent session starts so the board's core flow stays covered.

const root = resolve(import.meta.dir, '..');
const CHANNEL = 'openchamber.sdk';
const V = 1;

type Message = Record<string, any>;

const fire = (target: Window, message: Message, source: unknown) => {
  const ctor = (target as unknown as {
    MessageEvent: new (type: string, init: { data: unknown; source?: unknown }) => unknown;
  }).MessageEvent;
  (target as unknown as { dispatchEvent: (event: unknown) => boolean }).dispatchEvent(new ctor('message', { data: message, source }));
};

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const waitFor = async (check: () => boolean, label: string): Promise<void> => {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise<void>((resolveWait) => setTimeout(resolveWait, 2));
  }
  throw new Error(`Timed out waiting for ${label}`);
};

const THEME = {
  background: '#1b1d21', elevated: '#25272c', foreground: '#e6e8eb',
  muted: '#9aa0a8', subtle: '#232529', border: '#33363d', hover: '#2f3239',
  selection: '#35507a', focus: '#4d7cc4', primary: '#4d7cc4',
  mutedSurface: '#222429', elevatedForeground: '#e6e8eb',
  active: '#3a3e46', selectionForeground: '#e8eefb', primaryForeground: '#ffffff',
  primaryText: '#7ba6e8', successText: '#5dbb7a', warningText: '#e0a84c', errorText: '#e06c60', infoText: '#5fb0e8',
  success: '#2c6a44', warning: '#7a5a21', error: '#7a342e', info: '#2c5a7a',
  font: 'system-ui,sans-serif', mono: 'ui-monospace,monospace', radius: '8px',
};

const issueUrl = 'https://jira.example.com/browse/ORBIT-210';
const boardIssue = {
  identifier: 'ORBIT-210',
  title: 'Design system and frontend framework',
  url: issueUrl,
  state: { id: '3', name: 'In Progress', category: 'in-progress' },
  issueType: 'Task',
  priority: 'High',
  assignee: 'Rivera Alex',
  labels: ['Frontend', 'Designsystem'],
  updatedAt: '2026-12-29T12:00:00.000Z',
  description: '## Goal\n\nUnify the frontend framework.',
  commentCount: 1,
  attachmentCount: 0,
  parent: null,
};

type RunBoardOptions = {
  holdBoard?: boolean;
  pagedBoard?: boolean;
  initialStorage?: Record<string, unknown>;
};

const runBoard = async (scenario: (ctx: {
  child: Window;
  rootNode: HTMLElement;
  serviceCalls: Array<{ path: string; body: Message }>;
  startedSessions: Message[];
  toasts: string[];
  storage: Map<string, unknown>;
  workspaceSubscribes: string[];
  releaseBoard: () => void;
}) => Promise<void>, options: RunBoardOptions = {}) => {
  const [html, bundle] = await Promise.all([
    readFile(resolve(root, 'board/index.html'), 'utf8'),
    readFile(resolve(root, 'board/main.js'), 'utf8'),
  ]);
  const pageBody = (/<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? '').replace(/<script[\s\S]*?<\/script>/gi, '');
  const child = new Window({
    url: 'http://localhost/board/index.html',
    settings: { disableJavaScriptFileLoading: true, disableJavaScriptEvaluation: false },
  });
  child.document.body.innerHTML = pageBody;
  const rootNode = child.document.getElementById('root') as unknown as HTMLElement;
  if (!rootNode) throw new Error('Board root missing');

  const calls: Array<{ path: string; body: Message }> = [];
  const toasts: string[] = [];
  const startedSessions: Message[] = [];
  const workspaceSubscribes: string[] = [];
  const storage = new Map<string, unknown>(Object.entries(options.initialStorage ?? {}));
  let closed = false;
  let pendingBoardRelease: (() => void) | null = null;
  const hostPort = {
    postMessage: (message: Message) => {
      if (closed || !message || message.channel !== CHANNEL) return;
      const respond = (payload?: unknown, ok = true, error?: string) => {
        queueMicrotask(() => {
          if (closed) return;
          fire(child, {
            channel: CHANNEL, v: V, type: 'result', id: message.id, ok,
            ...(ok ? { payload } : { error, code: 'HOST_REJECTED' }),
          }, hostPort);
        });
      };
      if (message.type === 'hello') {
        queueMicrotask(() => {
          if (closed) return;
          fire(child, {
            channel: CHANNEL, v: V, type: 'ready',
            payload: {
              theme: { mode: 'dark', tokens: THEME },
              locale: 'en',
              directory: '/demo/orbit',
              session: null,
              surface: 'page',
              connection: { connected: true, account: 'Demo Account' },
              settings: {},
              item: null,
            },
          }, hostPort);
        });
        return;
      }
      if (message.type === 'workspace-read') {
        const query = message.payload as Message;
        if (query.kind === 'projects') {
          respond({ kind: 'projects', state: 'ready', projects: [{ id: 'orbit-project', name: 'Orbit App', directory: '/demo/orbit' }] });
          return;
        }
        respond({ kind: query.kind, state: 'ready', projectId: query.projectId, worktrees: [], sessions: [], coverage: [] });
        return;
      }
      if (message.type === 'workspace-subscribe') {
        const projectId = (message.payload as Message | undefined)?.query?.projectId;
        if (typeof projectId === 'string') workspaceSubscribes.push(projectId);
        respond(undefined);
        return;
      }
      if (message.type === 'tracker') {
        const payload = message.payload as Message;
        if (payload.op === 'list') {
          respond({
            op: 'list',
            result: {
              connected: true,
              items: [{
                provider: 'ext-jira-datacenter', id: 'ORBIT-210', identifier: 'ORBIT-210', title: boardIssue.title,
                url: issueUrl, state: boardIssue.state, priority: 'high', labels: [{ id: 'Frontend', name: 'Frontend', color: null }],
                assignee: { name: 'Rivera Alex', avatarUrl: null }, container: { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform', kind: 'project' },
                updatedAt: boardIssue.updatedAt,
              }],
              cursor: null,
              hasMore: false,
            },
          });
          return;
        }
        if (payload.op === 'get') {
          respond({
            op: 'get',
            result: {
              connected: true,
              item: {
                provider: 'ext-jira-datacenter', ...boardIssue, id: 'ORBIT-210',
                description: `${boardIssue.description}\n\nFull detail from tracker get.`,
                state: boardIssue.state,
                priority: 'high',
                labels: [],
                assignee: { name: 'Rivera Alex', avatarUrl: null },
                container: { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform', kind: 'project' },
                comments: [{ id: 'c1', body: 'Initial thread', createdAt: null, author: { name: 'Chen Maya', avatarUrl: null } }],
              },
            },
          });
          return;
        }
        respond(undefined, false, 'Unknown tracker call');
        return;
      }
      if (message.type === 'storage') {
        const p = message.payload as { op: string; key?: string; value?: unknown };
        if (p.op === 'get') {
          const found = storage.has(p.key ?? '');
          respond({ storage: true, op: 'get', found, ...(found ? { value: storage.get(p.key ?? '') } : {}) });
        } else if (p.op === 'set') {
          if (p.key !== undefined) storage.set(p.key, p.value);
          respond({ storage: true, op: 'set' });
        } else if (p.op === 'delete') {
          if (p.key !== undefined) storage.delete(p.key);
          respond({ storage: true, op: 'delete' });
        } else {
          respond({ storage: true, op: 'keys', keys: [...storage.keys()] });
        }
        return;
      }
      if (message.type === 'start-session') {
        startedSessions.push(message.payload as Message);
        respond({ sessionId: 'ses-agent', sent: 'sent', directory: '/demo/orbit', linked: true });
        return;
      }
      if (message.type === 'open-session') {
        respond(undefined);
        return;
      }
      if (message.type === 'service-request') {
        const request = message.payload as { path: string; body?: string };
        const body = request.body ? JSON.parse(request.body) as Message : {};
        calls.push({ path: request.path, body });
        const send = (payload: unknown, ok = true, error?: string) => {
          const deliver = () => respond(payload, ok, error);
          if (request.path === '/edit/board' && options.holdBoard) {
            pendingBoardRelease = deliver;
            return;
          }
          deliver();
        };
        const ok = (data: unknown) => send({ status: 200, body: JSON.stringify({ ok: true, data }) });
        if (request.path === '/edit/board-scopes') {
          const startAt = Number(body.startAt ?? 0);
          if (startAt >= 50) {
            ok({
              boards: [{ id: 'board-12', key: null, name: 'Orbit Kanban', kind: 'board', parent: { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform' } }],
              sprints: [],
              projects: [],
              hasMoreBoards: false,
              nextBoardStartAt: null,
            });
            return;
          }
          ok({
            boards: [{ id: 'board-11', key: null, name: 'Orbit Scrum', kind: 'board', parent: { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform' } }],
            sprints: [{ id: 'sprint-501', key: null, name: 'Orbit Sprint 12', kind: 'sprint', parent: { id: 'board-11', key: null, name: 'Orbit Scrum' } }],
            projects: [{ id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform', kind: 'project' }],
            hasMoreBoards: true,
            nextBoardStartAt: 50,
          });
          return;
        }
        if (request.path === '/edit/filters') {
          ok({ filters: [{ id: '10001', name: 'My open filter', jql: 'assignee = currentUser()' }] });
          return;
        }
        if (request.path === '/edit/people') {
          ok({ people: [{ username: 'arivera', name: 'Rivera Alex' }, { username: 'mchen', name: 'Chen Maya' }] });
          return;
        }
        if (request.path === '/edit/board') {
          const columns = [
            { id: 'to-do', name: 'To Do', statusIds: ['1'], statusNames: ['Open'], categories: ['todo'] },
            { id: 'in-progress', name: 'In Progress', statusIds: ['3'], statusNames: ['In Progress'], categories: ['in-progress'] },
            { id: 'done', name: 'Done', statusIds: ['5'], statusNames: ['Done'], categories: ['done'] },
          ];
          const scope = { id: 'board-11', name: 'Orbit Scrum', kind: 'board', projectKey: 'ORBIT' };
          if (options.pagedBoard) {
            const startAt = typeof body.startAt === 'number' ? body.startAt : 0;
            if (startAt > 0) {
              ok({
                scope,
                columns,
                issues: [{
                  ...boardIssue,
                  id: 'ORBIT-211',
                  identifier: 'ORBIT-211',
                  title: 'Second page issue',
                  url: 'https://jira.example.com/browse/ORBIT-211',
                  state: { id: '1', name: 'Open', category: 'todo' },
                }],
                paging: { startAt, maxResults: 1, total: 2, hasMore: false, nextStartAt: null },
              });
            } else {
              ok({
                scope,
                columns,
                issues: [boardIssue],
                paging: { startAt: 0, maxResults: 1, total: 2, hasMore: true, nextStartAt: 1 },
              });
            }
            return;
          }
          ok({
            scope,
            columns,
            issues: [boardIssue],
            paging: { startAt: 0, maxResults: 1, total: 1, hasMore: false, nextStartAt: null },
          });
          return;
        }
        if (request.path === '/edit/meta') {
          ok({
            identifier: 'ORBIT-210', summary: boardIssue.title, description: boardIssue.description,
            assignee: 'arivera', assigneeLabel: 'Rivera Alex', priority: '2', priorityOptions: [{ id: '2', name: 'High' }],
            labels: 'Frontend', dueDate: '', components: { selected: [], options: [] },
            fixVersions: { selected: [], options: [] }, storyPoints: null,
            editable: { summary: true, description: true, assignee: true, priority: true, labels: true, dueDate: false, components: false, fixVersions: false, storyPoints: false },
            customFields: [],
          });
          return;
        }
        if (request.path === '/edit/links') {
          ok({ identifier: 'ORBIT-210', links: [] });
          return;
        }
        if (request.path === '/edit/attachments') {
          ok({ identifier: 'ORBIT-210', attachments: [] });
          return;
        }
        if (request.path === '/edit/me') {
          ok({ user: { username: 'arivera', name: 'Rivera Alex' } });
          return;
        }
        if (request.path === '/edit/transitions') {
          ok({ identifier: 'ORBIT-210', transitions: [{ id: '41', name: 'Close', toId: '5', toName: 'Done', toCategory: 'done' }] });
          return;
        }
        if (request.path === '/edit/transition') {
          ok({ identifier: 'ORBIT-210', transitioned: true });
          return;
        }
        send({ status: 404, body: JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: 'No fixture route.' } }) });
        return;
      }
      if (message.type === 'toast') {
        toasts.push(String(message.payload?.message ?? ''));
        respond(undefined);
        return;
      }
      if (message.type === 'open-url' || message.type === 'clipboard-write') {
        respond(undefined);
        return;
      }
      if (message.id) respond(undefined);
    },
  };
  Object.defineProperty(child, 'parent', { value: hostPort, configurable: true });
  Object.defineProperty(child, 'open', { value: () => null, configurable: true });
  Object.defineProperty(child.document, 'defaultView', { value: child, configurable: true });

  try {
    child.eval(bundle);
    await scenario({
      child, rootNode, serviceCalls: calls, startedSessions, toasts, storage, workspaceSubscribes,
      releaseBoard: () => {
        const deliver = pendingBoardRelease;
        pendingBoardRelease = null;
        deliver?.();
      },
    });
  } finally {
    closed = true;
    await child.happyDOM.close();
  }
};

describe('Jira board page integration harness', () => {
  test('loads a Jira board, opens issue detail and starts a linked agent session', async () => {
    await runBoard(async ({ child, rootNode, serviceCalls, startedSessions, toasts, storage }) => {
      await waitFor(() => rootNode.textContent?.includes('Design system and frontend framework') ?? false, 'board card');
      expect(rootNode.textContent).toContain('To Do');
      expect(rootNode.textContent).toContain('In Progress');
      expect(rootNode.textContent).toContain('Done');
      expect(rootNode.querySelector('.board-loading-spinner')?.classList.contains('board-spinner-idle')).toBe(true);
      expect(rootNode.querySelector('.board-status')?.textContent).toBe('');
      const selects = Array.from(rootNode.querySelectorAll<HTMLElement>('.board-filters .oc-sdk-select'));
      expect(selects).toHaveLength(2);
      const scopeTrigger = selects[0]!.querySelector<HTMLButtonElement>('.oc-sdk-trigger')!;
      const peopleTrigger = selects[1]!.querySelector<HTMLButtonElement>('.oc-sdk-trigger')!;
      expect(scopeTrigger.textContent).toContain('Orbit Scrum');
      expect(peopleTrigger.textContent).toContain('Any person');
      expect(serviceCalls.find((call) => call.path === '/edit/board')?.body.containerId).toBe('board-11');

      scopeTrigger.click();
      const scopePopup = rootNode.querySelector<HTMLElement>('.oc-sdk-popup')!;
      expect(scopePopup.textContent).toContain('Defined filters');
      expect(scopePopup.textContent).toContain('Boards');
      expect(scopePopup.textContent).toContain('My open filter');
      const loadMore = scopePopup.querySelector<HTMLButtonElement>('.oc-sdk-load-more')!;
      expect(loadMore.hidden).toBe(false);
      loadMore.click();
      await waitFor(
        () => serviceCalls.some((call) => call.path === '/edit/board-scopes' && call.body.startAt === 50),
        'load more boards request',
      );
      await waitFor(() => scopePopup.textContent?.includes('Orbit Kanban') ?? false, 'second board page');
      await waitFor(() => storage.get('jira-board-scope') === 'board-11', 'persisted scope');
      const scopeSearch = scopePopup.querySelector<HTMLInputElement>('.oc-sdk-popup-search input')!;
      scopeSearch.value = 'orbit';
      scopeSearch.dispatchEvent(new child.Event('input', { bubbles: true }) as unknown as Event);
      await waitFor(
        () => serviceCalls.some((call) => call.path === '/edit/board-scopes' && call.body.query === 'orbit'),
        'remote scope search request',
      );
      await waitFor(() => scopePopup.textContent?.includes('Orbit Scrum') ?? false, 'remote scope results');
      expect(scopePopup.textContent).toContain('ORBIT');
      const orbitBoard = Array.from(scopePopup.querySelectorAll<HTMLButtonElement>('.oc-sdk-option'))
        .find((button) => button.textContent?.includes('Orbit Scrum'))!;
      orbitBoard.click();

      peopleTrigger.click();
      const peoplePopup = rootNode.querySelector<HTMLElement>('.oc-sdk-popup')!;
      expect(peoplePopup.textContent).toContain('Assigned to me');
      expect(peoplePopup.textContent).toContain('Reported by me');
      const unassigned = Array.from(peoplePopup.querySelectorAll<HTMLButtonElement>('.oc-sdk-option'))
        .find((button) => button.textContent?.includes('Unassigned'))!;
      unassigned.click();
      await waitFor(
        () => serviceCalls.filter((call) => call.path === '/edit/board').at(-1)?.body.queryJql === 'assignee is EMPTY',
        'people filter query',
      );
      const searchInput = rootNode.querySelector<HTMLInputElement>('.board-search')!;
      searchInput.value = 'jql: project = ORBIT ORDER BY created DESC';
      searchInput.dispatchEvent(new child.Event('input', { bubbles: true }) as unknown as Event);
      await waitFor(
        () => String(serviceCalls.filter((call) => call.path === '/edit/board').at(-1)?.body.queryJql ?? '').includes('project = ORBIT'),
        'JQL search query',
      );
      expect(serviceCalls.filter((call) => call.path === '/edit/board').at(-1)?.body.queryJql).toBe('assignee is EMPTY AND project = ORBIT ORDER BY created DESC');
      expect(storage.get('jira-board-query')).toBe('jql: project = ORBIT ORDER BY created DESC');
      expect(rootNode.querySelector('.board-jql-preview')?.textContent).toContain('project = ORBIT');
      searchInput.value = '';
      searchInput.dispatchEvent(new child.Event('input', { bubbles: true }) as unknown as Event);
      await waitFor(
        () => serviceCalls.filter((call) => call.path === '/edit/board').at(-1)?.body.queryJql === 'assignee is EMPTY',
        'cleared search query',
      );
      searchInput.value = '210';
      searchInput.dispatchEvent(new child.Event('input', { bubbles: true }) as unknown as Event);
      await waitFor(
        () => serviceCalls.filter((call) => call.path === '/edit/board').at(-1)?.body.queryJql === 'assignee is EMPTY AND (text ~ "210" OR key = "ORBIT-210")',
        'numeric issue key search query',
      );
      expect(rootNode.querySelector('.board-jql-preview')?.textContent).toContain('key = "ORBIT-210"');
      searchInput.value = '';
      searchInput.dispatchEvent(new child.Event('input', { bubbles: true }) as unknown as Event);
      await waitFor(
        () => serviceCalls.filter((call) => call.path === '/edit/board').at(-1)?.body.queryJql === 'assignee is EMPTY',
        'cleared numeric search',
      );

      const columns = Array.from(rootNode.querySelectorAll<HTMLElement>('.board-column'));
      expect(columns).toHaveLength(3);
      expect(columns[1]!.querySelectorAll('.board-card')).toHaveLength(1);

      const dropEvent = new child.Event('drop', { bubbles: true, cancelable: true }) as unknown as Record<string, unknown>;
      dropEvent.dataTransfer = { getData: () => 'ORBIT-210' };
      columns[2]!.dispatchEvent(dropEvent as unknown as Event);
      await waitFor(() => serviceCalls.some((call) => call.path === '/edit/transition'), 'drag transition request');
      expect(serviceCalls.find((call) => call.path === '/edit/transition')?.body.transitionId).toBe('41');
      await waitFor(() => rootNode.querySelectorAll('.board-card').length === 1, 'board refreshed after transition');

      const agentButton = rootNode.querySelector<HTMLButtonElement>('.board-card-action')!;
      expect(agentButton.textContent).toBe('Start agent');
      agentButton.click();
      await waitFor(() => rootNode.ownerDocument.querySelector('.oc-agent-dialog') !== null, 'agent project dialog');
      const agentDialog = rootNode.ownerDocument.querySelector('.oc-agent-dialog')!;
      expect(agentDialog.textContent).toContain('ORBIT-210 · Design system and frontend framework');
      expect(agentDialog.textContent).toContain('Orbit App');
      const startAgent = Array.from(agentDialog.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent?.trim() === 'Start agent')!;
      startAgent.click();
      await waitFor(() => startedSessions.length === 1, 'start session request');
      expect(startedSessions[0]).toMatchObject({
        providerId: 'ext-jira-datacenter',
        id: 'ORBIT-210',
        title: boardIssue.title,
        url: issueUrl,
        kind: 'issue',
        projectId: 'orbit-project',
        worktree: { kind: 'new', name: 'feature/ORBIT-210-design-system-and-frontend-framework' },
        navigation: 'open',
      });
      expect(String(startedSessions[0]?.text)).toContain('## Goal\n\nUnify the frontend framework.');
      expect(String(startedSessions[0]?.text)).toContain('Full detail from tracker get.');
      await waitFor(() => storage.has('jira-board-link:jira.example.com:ORBIT-210'), 'stored issue link');
      expect(storage.get('jira-board-link:jira.example.com:ORBIT-210')).toMatchObject({
        identifier: 'ORBIT-210', sessionId: 'ses-agent', projectId: 'orbit-project',
      });
      await waitFor(() => rootNode.querySelector('.board-card-action')?.textContent === 'Open chat', 'linked session card action');
      expect(toasts.some((text) => text.includes('Started feature/ORBIT-210'))).toBe(true);

      const card = rootNode.querySelector<HTMLElement>('.board-card')!;
      card.click();
      await waitFor(() => !rootNode.querySelector('.board-detail')?.classList.contains('oc-hidden'), 'issue detail drawer');
      await waitFor(() => rootNode.querySelector('.oc-detail-title')?.textContent === boardIssue.title, 'issue detail title');
      expect(serviceCalls.some((call) => call.path === '/edit/meta')).toBe(true);
      expect(rootNode.querySelector('.board-detail')?.textContent).toContain('Description');
      expect(rootNode.querySelector('.board-detail')?.textContent).toContain('Initial thread');
      const esc = new child.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }) as unknown as never;
      (rootNode.querySelector('.board-scroll') as unknown as { dispatchEvent: (event: unknown) => boolean }).dispatchEvent(esc);
      await waitFor(() => rootNode.querySelector('.board-detail')?.classList.contains('oc-hidden') ?? false, 'detail drawer closed by Escape');

      await flush();
    });
  });

  test('renders board skeleton columns and toolbar before board data loads', async () => {
    const initialStorage = {
      'jira-board-server': JSON.stringify({ issueUrl, providerId: 'ext-jira-datacenter' }),
      'jira-board-scope': 'board-11',
      'jira-board-scope-label': 'Orbit Scrum',
      'jira-board-scope-project': 'ORBIT',
      'jira-board-people': 'any',
      'jira-board-query': '',
      'jira-board-columns': JSON.stringify({
        scopeId: 'board-11',
        columns: [
          { id: 'to-do', name: 'To Do', statusIds: ['1'], statusNames: ['Open'], categories: ['todo'] },
          { id: 'in-progress', name: 'In Progress', statusIds: ['3'], statusNames: ['In Progress'], categories: ['in-progress'] },
          { id: 'done', name: 'Done', statusIds: ['5'], statusNames: ['Done'], categories: ['done'] },
        ],
      }),
    };
    await runBoard(async ({ rootNode, releaseBoard }) => {
      await waitFor(
        () => rootNode.querySelector('.board-columns-skeleton .board-column-title')?.textContent === 'To Do',
        'cached board skeleton columns',
      );
      expect(rootNode.querySelector('.board-heading')?.textContent).toBe('Jira Board');
      expect(rootNode.querySelectorAll('.board-filters .oc-sdk-trigger')).toHaveLength(2);
      expect(rootNode.querySelectorAll('.board-filters .oc-sdk-trigger')[0]?.textContent).toContain('Orbit Scrum');
      expect(rootNode.querySelector('.board-search')).not.toBeNull();
      expect(rootNode.querySelectorAll('.board-skeleton-card').length).toBeGreaterThan(0);
      expect(Array.from(rootNode.querySelectorAll('.board-columns-skeleton .board-column-title')).map((node) => node.textContent))
        .toEqual(['To Do', 'In Progress', 'Done']);
      expect(rootNode.querySelectorAll('.board-card')).toHaveLength(0);
      expect(rootNode.querySelector('.board-columns')?.getAttribute('aria-busy')).toBe('true');
      releaseBoard();
      await waitFor(() => rootNode.querySelector('.board-card') !== null, 'board card after release');
      expect(rootNode.querySelector('.board-columns-skeleton')).toBeNull();
      expect(rootNode.querySelector('.board-columns')?.getAttribute('aria-busy')).toBe('false');
      expect(rootNode.querySelectorAll('.board-card')).toHaveLength(1);
    }, { holdBoard: true, initialStorage });
  });

  test('loads more board issues with Load more and appends them to their columns', async () => {
    await runBoard(async ({ rootNode, serviceCalls }) => {
      await waitFor(() => rootNode.textContent?.includes('Design system and frontend framework') ?? false, 'first page card');
      const moreBox = rootNode.querySelector<HTMLElement>('.board-more');
      expect(moreBox?.classList.contains('oc-hidden')).toBe(false);
      expect(moreBox?.textContent).toContain('Showing 1 of 2 issues');
      const loadMore = Array.from(moreBox!.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent?.includes('Load more issues'));
      expect(loadMore).toBeTruthy();
      loadMore!.click();
      await waitFor(
        () => serviceCalls.some((call) => call.path === '/edit/board' && call.body.startAt === 1),
        'load more issues request',
      );
      await waitFor(() => rootNode.textContent?.includes('Second page issue') ?? false, 'second page card');
      expect(rootNode.querySelectorAll('.board-card')).toHaveLength(2);
      expect(rootNode.querySelector('.board-more')?.classList.contains('oc-hidden')).toBe(true);
      expect(serviceCalls.filter((call) => call.path === '/edit/board').at(-1)?.body.startAt).toBe(1);
    }, { pagedBoard: true });
  });

  test('hydrates all stored issue links and watches linked projects', async () => {
    const initialStorage: Record<string, unknown> = {};
    for (let index = 1; index <= 500; index += 1) {
      const identifier = `DUMMY-${index}`;
      initialStorage[`jira-board-link:jira.example.com:${identifier}`] = {
        identifier, url: `https://jira.example.com/browse/${identifier}`, sessionId: `ses-dummy-${index}`,
        projectId: 'dummy-project', directory: null, startedAt: 1,
      };
    }
    initialStorage['jira-board-link:jira.example.com:ORBIT-210'] = {
      identifier: 'ORBIT-210', url: issueUrl, sessionId: 'ses-late', projectId: 'late-project', directory: null, startedAt: 1,
    };
    await runBoard(async ({ rootNode, workspaceSubscribes }) => {
      await waitFor(() => rootNode.querySelector('.board-card-action')?.textContent === 'Open chat', 'late linked session action');
      await waitFor(() => workspaceSubscribes.includes('late-project'), 'late project session subscription');
      expect(workspaceSubscribes).toContain('dummy-project');
    }, { initialStorage });
  });
});
