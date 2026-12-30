import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { GuestTrackerItem, GuestTrackerItemSummary } from '@openchamber/sdk';
import { Window } from 'happy-dom';

import { fitPanelListCache, panelListCacheKey, panelListRequestKey } from '../panel/model/index.ts';

// End-to-end harness for the built panel bundle and SDK host protocol. The
// fake host behaves like OpenChamber's frame host: tracker reads, storage,
// edit service routes, toasts and URLs all travel over postMessage.

const root = resolve(import.meta.dir, '..');
const CHANNEL = 'openchamber.sdk';
const V = 1;

type Message = Record<string, any>;

const fire = (target: Window, message: Message, source: unknown) => {
  const ctor = (target as unknown as {
    MessageEvent: new (type: string, init: { data: unknown; source?: unknown }) => unknown;
  }).MessageEvent;
  (target as unknown as { dispatchEvent: (event: unknown) => boolean })
    .dispatchEvent(new ctor('message', { data: message, source }));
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
  primaryText: '#7ba6e8',
  successText: '#5dbb7a', warningText: '#e0a84c', errorText: '#e06c60', infoText: '#5fb0e8',
  success: '#2c6a44', warning: '#7a5a21', error: '#7a342e', info: '#2c5a7a',
  font: 'system-ui,sans-serif',
  mono: 'ui-monospace,monospace',
  radius: '8px',
};

const issueUrl = 'https://jira.example.com/browse/ORBIT-210';
const summary = (): GuestTrackerItemSummary => ({
  provider: 'ext-jira-datacenter',
  id: 'ORBIT-210',
  identifier: 'ORBIT-210',
  title: 'Design system and frontend framework',
  url: issueUrl,
  state: { id: '1', name: 'Open', category: 'todo' },
  priority: 'high',
  labels: [{ id: 'frontend', name: 'Frontend', color: null }],
  assignee: { name: 'Rivera Alex', avatarUrl: null },
  container: { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform', kind: 'project' },
  updatedAt: '2026-12-29T12:00:00.000Z',
});

const fullItem = (): GuestTrackerItem => ({
  ...summary(),
  description: '## Goal\n\nUnify the **frontend framework** and design system.',
  comments: [{ id: 'c1', body: 'Initial thread', createdAt: '2026-12-29T13:00:00.000Z', author: { name: 'Chen Maya', avatarUrl: null } }],
});

type RunPanelOptions = {
  holdList?: boolean;
  initialStorage?: Record<string, unknown>;
};

const runPanel = async (scenario: (ctx: {
  child: Window;
  rootNode: HTMLElement;
  serviceCalls: Array<{ path: string; body: Message }>;
  trackerCalls: Array<{ op: string; options?: Message }>;
  toasts: string[];
  storage: Map<string, unknown>;
  releaseList: () => void;
}) => Promise<void>, options: RunPanelOptions = {}) => {
  const [html, bundle] = await Promise.all([
    readFile(resolve(root, 'panel/index.html'), 'utf8'),
    readFile(resolve(root, 'panel/main.js'), 'utf8'),
  ]);
  const pageBody = (/<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? '').replace(/<script[\s\S]*?<\/script>/gi, '');
  const child = new Window({
    url: 'http://localhost/panel/index.html',
    settings: { disableJavaScriptFileLoading: true, disableJavaScriptEvaluation: false },
  });
  child.document.body.innerHTML = pageBody;
  const rootNode = child.document.getElementById('root') as unknown as HTMLElement;
  if (!rootNode) throw new Error('Panel root missing');

  let item = fullItem();
  let meta = {
    identifier: 'ORBIT-210',
    summary: item.title,
    description: item.description,
    assignee: 'arivera',
    assigneeLabel: 'Rivera Alex',
    priority: '2',
    priorityOptions: [{ id: '2', name: 'High' }, { id: '3', name: 'Medium' }],
    labels: 'Frontend',
    dueDate: '',
    components: { selected: [], options: [] },
    fixVersions: { selected: [], options: [] },
    storyPoints: { label: 'Story Points', value: '8' },
    editable: {
      summary: true, description: true, assignee: true, priority: true,
      labels: true, dueDate: false, components: true, fixVersions: true, storyPoints: true,
    },
    customFields: [{
      id: 'customfield_10010', name: 'Customer tier', kind: 'select', required: false,
      value: 'gold', selected: [], options: [{ id: 'gold', name: 'Gold' }, { id: 'silver', name: 'Silver' }], editable: true,
    }],
  };
  const createdSummaries: GuestTrackerItemSummary[] = [];
  const createdItems = new Map<string, GuestTrackerItem>();
  const calls: Array<{ path: string; body: Message }> = [];
  const trackerCalls: Array<{ op: string; options?: Message }> = [];
  const toasts: string[] = [];
  const storage = new Map<string, unknown>(Object.entries(options.initialStorage ?? {}));
  let closed = false;
  let pendingListRelease: (() => void) | null = null;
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
              session: { id: 'ses-demo', title: 'Design system', busy: false },
              surface: 'panel',
              connection: { connected: true, account: 'Demo Account' },
              settings: {},
              item: null,
            },
          }, hostPort);
        });
        return;
      }
      if (message.type === 'tracker') {
        const payload = message.payload as Message;
        if (payload.op === 'filters') {
          respond({ op: 'filters', result: { name: 'Jira Data Center', stateFilters: ['open', 'all', 'todo', 'in-progress', 'done'], people: true, priority: true } });
          return;
        }
        if (payload.op === 'list') {
          trackerCalls.push({ op: 'list', options: payload.options ?? {} });
          const deliver = () => respond({ op: 'list', result: { connected: true, items: [summary(), ...createdSummaries], cursor: null, hasMore: false } });
          if (options.holdList) pendingListRelease = deliver;
          else deliver();
          return;
        }
        if (payload.op === 'get') {
          trackerCalls.push({ op: 'get' });
          respond({ op: 'get', result: { connected: true, item: createdItems.get(String(payload.id)) ?? (payload.id === 'ORBIT-210' ? item : null) } });
          return;
        }
        respond(undefined, false, 'Unknown tracker call');
        return;
      }
      if (message.type === 'storage') {
        const p = message.payload as { op: string; key?: string; value?: unknown };
        if (p.op === 'get') {
          const key = p.key ?? '';
          const found = storage.has(key);
          respond({ storage: true, op: 'get', found, ...(found ? { value: storage.get(key) } : {}) });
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
      if (message.type === 'service-request') {
        const request = message.payload as { path: string; body?: string };
        const body = request.body ? JSON.parse(request.body) as Message : {};
        calls.push({ path: request.path, body });
        const ok = (data: unknown) => respond({ status: 200, body: JSON.stringify({ ok: true, data }) });
        if (request.path === '/edit/board-scopes') {
          ok({
            boards: [{ id: 'board-11', key: null, name: 'Orbit Scrum', kind: 'board', parent: { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform' } }],
            sprints: [{ id: 'sprint-501', key: null, name: 'Orbit Sprint 12', kind: 'sprint', parent: { id: 'board-11', key: null, name: 'Orbit Scrum' } }],
            projects: [{ id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform', kind: 'project' }],
            hasMoreBoards: false,
            nextBoardStartAt: null,
          });
          return;
        }
        if (request.path === '/edit/filters') {
          ok({ filters: [{ id: '10001', name: 'My open filter', jql: 'assignee = currentUser()' }] });
          return;
        }
        if (request.path === '/edit/links') {
          ok({
            identifier: 'ORBIT-210',
            links: [{
              id: '200', type: 'Blocks', relation: 'blocks', direction: 'outward',
              issue: {
                identifier: 'ORBIT-201', title: 'Linked blocked issue',
                url: 'https://jira.example.com/browse/ORBIT-201',
                state: { name: 'In Progress', category: 'in-progress' }, priority: 'High',
              },
            }],
          });
          return;
        }
        if (request.path === '/edit/create-meta') {
          ok({
            projects: [{ key: 'ORBIT', name: 'Orbit Platform' }, { key: 'ENG', name: 'Engineering' }],
            projectKey: String(body.project ?? 'ORBIT'),
            issueTypes: [{ id: '1', name: 'Task' }, { id: '2', name: 'Bug' }],
            issueTypeId: String(body.issueType ?? '1'),
            fields: [
              { id: 'summary', name: 'Summary', kind: 'text', required: true, value: '', selected: [], options: [] },
              { id: 'description', name: 'Description', kind: 'textarea', required: false, value: '', selected: [], options: [] },
            ],
          });
          return;
        }
        if (request.path === '/edit/create') {
          const fields = (body.fields ?? {}) as Message;
          const key = 'ORBIT-300';
          const title = String(fields.summary ?? 'Created issue');
          const createdUrl = 'https://jira.example.com/browse/ORBIT-300';
          const created = { ...summary(), id: key, identifier: key, title, url: createdUrl, description: String(fields.description ?? ''), comments: [] };
          createdItems.set(key, created);
          createdSummaries.push({ ...summary(), id: key, identifier: key, title, url: createdUrl });
          ok({ identifier: key, key, url: createdUrl });
          return;
        }
        if (request.path === '/edit/upload') {
          ok({
            identifier: 'ORBIT-210',
            attachment: { id: '501', filename: String(body.filename ?? 'file.txt'), mime: 'text/plain', size: 5, url: 'https://jira.example.com/jira/secure/attachment/501/notes.txt' },
          });
          return;
        }
        if (request.path === '/edit/people') {
          ok({ people: [{ username: 'arivera', name: 'Rivera Alex' }, { username: 'mchen', name: 'Chen Maya' }] });
          return;
        }
        if (request.path === '/edit/meta') {
          ok(meta);
          return;
        }
        if (request.path === '/edit/me') {
          ok({ user: { username: 'arivera', name: 'Rivera Alex' } });
          return;
        }
        if (request.path === '/edit/attachments') {
          ok({ identifier: 'ORBIT-210', attachments: [] });
          return;
        }
        if (request.path === '/edit/update') {
          const fields = body.fields as Message;
          if (typeof fields.summary === 'string') {
            item = { ...item, title: fields.summary };
            meta = { ...meta, summary: fields.summary };
          }
          const custom = body.customFields as Message | undefined;
          if (custom && typeof custom.customfield_10010 === 'string') {
            meta = {
              ...meta,
              customFields: meta.customFields.map((field) => (
                field.id === 'customfield_10010' ? { ...field, value: String(custom.customfield_10010) } : field
              )),
            };
          }
          ok({ identifier: 'ORBIT-210', updated: true });
          return;
        }
        if (request.path === '/edit/comments') {
          ok({
            identifier: String(body.identifier ?? 'ORBIT-210'),
            comments: [],
            total: (item.comments ?? []).length,
            hasMore: false,
            nextStartAt: null,
          });
          return;
        }
        if (request.path === '/edit/comment') {
          const commentBody = String(body.body ?? '');
          const existing = item.comments ?? [];
          item = {
            ...item,
            comments: [...existing, { id: `c${existing.length + 1}`, body: commentBody, createdAt: null, author: { name: 'Rivera Alex', avatarUrl: null } }],
          };
          ok({ identifier: 'ORBIT-210', commentId: 'c2' });
          return;
        }
        if (request.path === '/edit/comment-update') {
          const commentId = String(body.commentId ?? '');
          const commentBody = String(body.body ?? '');
          item = {
            ...item,
            comments: (item.comments ?? []).map((comment) => (
              comment.id === commentId ? { ...comment, body: commentBody } : comment
            )),
          };
          ok({ identifier: 'ORBIT-210', commentId, updated: true });
          return;
        }
        if (request.path === '/edit/comment-delete') {
          const commentId = String(body.commentId ?? '');
          item = {
            ...item,
            comments: (item.comments ?? []).filter((comment) => comment.id !== commentId),
          };
          ok({ identifier: 'ORBIT-210', commentId, deleted: true });
          return;
        }
        if (request.path === '/edit/transitions') {
          ok({
            identifier: 'ORBIT-210',
            transitions: [
              { id: '21', name: 'Start progress', toId: '3', toName: 'In Progress', toCategory: 'in-progress' },
              { id: '41', name: 'Close', toId: '5', toName: 'Closed', toCategory: 'done' },
            ],
          });
          return;
        }
        if (request.path === '/edit/transition') {
          if (String(body.transitionId) === '21') {
            item = { ...item, state: { id: '3', name: 'In Progress', category: 'in-progress' } };
          }
          ok({ identifier: 'ORBIT-210', transitioned: true });
          return;
        }
        respond({ status: 404, body: JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: 'No fixture route.' } }) });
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
      child, rootNode, serviceCalls: calls, trackerCalls, toasts, storage,
      releaseList: () => {
        const deliver = pendingListRelease;
        pendingListRelease = null;
        deliver?.();
      },
    });
  } finally {
    closed = true;
    await child.happyDOM.close();
  }
};

describe('Jira panel integration harness', () => {
  test('renders the issue list, opens an issue and drives edit, transition, comment and filter flows', async () => {
    await runPanel(async ({ child, rootNode, serviceCalls, trackerCalls, toasts }) => {
      await waitFor(() => rootNode.textContent?.includes('Design system and frontend framework') ?? false, 'issue row');
      expect(rootNode.querySelector('.oc-panel-loading')?.classList.contains('oc-panel-spinner-idle')).toBe(true);
      expect(rootNode.querySelector('.oc-spinner')).toBeNull();
      await waitFor(
        () => serviceCalls.some((call) => call.path === '/edit/board-scopes')
          && serviceCalls.some((call) => call.path === '/edit/people')
          && serviceCalls.some((call) => call.path === '/edit/filters'),
        'scope, filters and people catalog requests',
      );
      await flush();

      const findButton = (label: string, within: ParentNode = rootNode): HTMLElement => {
        const found = Array.from(within.querySelectorAll('button')).find((button) => button.textContent?.trim() === label);
        if (!found) throw new Error(`Button "${label}" not found.`);
        return found as unknown as HTMLElement;
      };

      findButton('In progress').click();
      await waitFor(() => trackerCalls.some((call) => call.options?.state === 'in-progress'), 'state filter request');
      findButton('My open').click();
      await waitFor(() => trackerCalls.at(-1)?.options?.state === 'open', 'reset to open state');

      const scopeTrigger = rootNode.querySelector<HTMLButtonElement>('.oc-filter-row .oc-sdk-trigger');
      expect(scopeTrigger).toBeTruthy();
      scopeTrigger!.click();
      await waitFor(
        () => rootNode.textContent?.includes('Orbit Scrum') ?? false,
        'scope picker with boards and sprints',
      );
      expect(rootNode.textContent).toContain('Boards');
      expect(rootNode.textContent).toContain('Active sprints');
      const favouriteOption = Array.from(rootNode.querySelectorAll<HTMLButtonElement>('.oc-sdk-option'))
        .find((button) => button.textContent?.includes('My open filter'));
      expect(favouriteOption).toBeTruthy();
      favouriteOption!.click();
      await waitFor(
        () => trackerCalls.some((call) => call.options?.containerId === 'filter-10001' && call.options?.state === 'all' && call.options?.people === 'any'),
        'favourite filter scope request',
      );
      rootNode.querySelector<HTMLButtonElement>('.oc-filter-row .oc-sdk-trigger')!.click();
      await waitFor(() => rootNode.textContent?.includes('Orbit Scrum') ?? false, 'scope picker reopened');
      const boardOption = Array.from(rootNode.querySelectorAll<HTMLButtonElement>('.oc-sdk-option'))
        .find((button) => button.textContent?.includes('Orbit Scrum'));
      expect(boardOption).toBeTruthy();
      boardOption!.click();
      await waitFor(() => trackerCalls.some((call) => call.options?.containerId === 'board-11'), 'board scope request');

      const row = rootNode.querySelector<HTMLButtonElement>('.oc-issue-row');
      expect(row).toBeTruthy();
      row!.click();
      await waitFor(() => rootNode.textContent?.includes('Unify the frontend framework') ?? false, 'issue detail');
      await waitFor(() => rootNode.querySelector('.oc-state-pill-label')?.textContent === 'Open', 'open state pill');
      await waitFor(() => rootNode.textContent?.includes('Linked blocked issue') ?? false, 'issue links section');
      expect(rootNode.textContent).toContain('blocks');
      expect(rootNode.textContent).toContain('Customer tier');
      expect(rootNode.textContent).toContain('Gold');
      expect(rootNode.querySelector('button[title="Edit customer tier"]')).toBeTruthy();
      await waitFor(() => rootNode.textContent?.includes('Add attachment') ?? false, 'attachment uploader');

      const titlePencil = rootNode.querySelector<HTMLButtonElement>('button[title="Edit title"]');
      expect(titlePencil).toBeTruthy();
      titlePencil!.click();
      await waitFor(() => rootNode.querySelector<HTMLInputElement>('.oc-inline-title input') !== null, 'title editor');
      const titleInput = rootNode.querySelector<HTMLInputElement>('.oc-inline-title input')!;
      titleInput.value = 'Updated frontend framework title';
      titleInput.dispatchEvent(childEvent(titleInput.ownerDocument.defaultView as unknown as Window, 'input'));
      await flush();
      const saveTitle = Array.from(rootNode.querySelectorAll<HTMLButtonElement>('.oc-inline-title .oc-inline-actions button'))
        .find((button) => button.textContent?.trim() === 'Save');
      expect(saveTitle).toBeTruthy();
      saveTitle!.click();
      await waitFor(() => serviceCalls.some((call) => call.path === '/edit/update'), 'title update request');
      await waitFor(() => rootNode.textContent?.includes('Updated frontend framework title') ?? false, 'updated title');

      const stateButton = rootNode.querySelector<HTMLButtonElement>('.oc-state-pill-button');
      expect(stateButton).toBeTruthy();
      stateButton!.click();
      await waitFor(
        () => Array.from(rootNode.ownerDocument.querySelectorAll('.oc-choice-popup .oc-sdk-option')).some((node) => node.textContent?.includes('In Progress')) || false,
        'state transitions menu',
      );
      const move = Array.from(rootNode.ownerDocument.querySelectorAll<HTMLButtonElement>('.oc-choice-popup .oc-sdk-option'))
        .find((button) => button.textContent?.includes('In Progress'));
      move!.click();
      await waitFor(() => serviceCalls.some((call) => call.path === '/edit/transition'), 'transition request');
      await waitFor(() => rootNode.querySelector('.oc-state-pill-label')?.textContent === 'In Progress', 'new state pill');

      const commentArea = rootNode.querySelector<HTMLTextAreaElement>('.oc-comment-form textarea');
      expect(commentArea).toBeTruthy();
      commentArea!.value = 'Looks good from the harness';
      commentArea!.dispatchEvent(childEvent(commentArea!.ownerDocument.defaultView as unknown as Window, 'input'));
      await flush();
      const postComment = findButton('Comment');
      await waitFor(() => !(postComment as HTMLButtonElement).disabled, 'enabled comment button');
      postComment.click();
      await waitFor(() => serviceCalls.some((call) => call.path === '/edit/comment'), 'comment request');
      await waitFor(() => rootNode.textContent?.includes('Looks good from the harness') ?? false, 'posted comment');
      expect(toasts.some((text) => text.includes('Commented on ORBIT-210'))).toBe(true);

      await waitFor(() => rootNode.querySelectorAll('.oc-comment-icon-btn').length === 1, 'own comment actions');
      const commentMenu = rootNode.querySelector<HTMLButtonElement>('.oc-comment-item-actions .oc-comment-icon-btn');
      expect(commentMenu).toBeTruthy();
      commentMenu!.click();
      await waitFor(() => rootNode.querySelector('.oc-comment-menu') !== null, 'comment actions menu');
      const editComment = Array.from(rootNode.querySelectorAll<HTMLButtonElement>('.oc-comment-menu-item'))
        .find((button) => button.textContent === 'Edit');
      expect(editComment).toBeTruthy();
      editComment!.click();
      await waitFor(() => rootNode.querySelector('.oc-comment-edit textarea') !== null, 'comment editor');
      const editArea = rootNode.querySelector<HTMLTextAreaElement>('.oc-comment-edit textarea')!;
      editArea.value = 'Edited from the harness';
      editArea.dispatchEvent(childEvent(editArea.ownerDocument.defaultView as unknown as Window, 'input'));
      const saveComment = Array.from(rootNode.querySelectorAll<HTMLButtonElement>('.oc-comment-edit button'))
        .find((button) => button.textContent?.includes('Save'));
      expect(saveComment).toBeTruthy();
      saveComment!.click();
      await waitFor(() => serviceCalls.some((call) => call.path === '/edit/comment-update'), 'comment update request');
      await waitFor(() => rootNode.textContent?.includes('Edited from the harness') ?? false, 'updated comment');

      rootNode.querySelector<HTMLButtonElement>('.oc-comment-item-actions .oc-comment-icon-btn')!.click();
      await waitFor(() => rootNode.querySelector('.oc-comment-menu') !== null, 'comment actions menu reopened');
      const deleteComment = Array.from(rootNode.querySelectorAll<HTMLButtonElement>('.oc-comment-menu-item'))
        .find((button) => button.textContent === 'Delete');
      expect(deleteComment).toBeTruthy();
      deleteComment!.click();
      await waitFor(() => rootNode.querySelector('.oc-comment-confirm') !== null, 'delete confirmation');
      const confirmDelete = Array.from(rootNode.querySelectorAll<HTMLButtonElement>('.oc-comment-confirm button'))
        .find((button) => button.textContent?.includes('Delete'));
      expect(confirmDelete).toBeTruthy();
      confirmDelete!.click();
      await waitFor(() => serviceCalls.some((call) => call.path === '/edit/comment-delete'), 'comment delete request');
      await waitFor(() => !(rootNode.textContent?.includes('Edited from the harness') ?? false), 'deleted comment');

      findButton('New').click();
      await waitFor(() => rootNode.ownerDocument.querySelector('.oc-create-dialog')?.textContent?.includes('Description') ?? false, 'create dialog metadata');
      const createDialog = rootNode.ownerDocument.querySelector('.oc-create-dialog')!;
      const summaryInput = createDialog.querySelector<HTMLInputElement>('.oc-create-fields input')!;
      summaryInput.value = 'Created from the harness';
      summaryInput.dispatchEvent(childEvent(summaryInput.ownerDocument.defaultView as unknown as Window, 'input'));
      const createIssue = Array.from(createDialog.querySelectorAll<HTMLButtonElement>('.oc-create-actions button'))
        .find((button) => button.textContent?.includes('Create issue'));
      expect(createIssue).toBeTruthy();
      createIssue!.click();
      await waitFor(() => serviceCalls.some((call) => call.path === '/edit/create'), 'create request');
      const createCall = serviceCalls.find((call) => call.path === '/edit/create');
      expect(createCall?.body.fields).toMatchObject({ summary: 'Created from the harness' });
      await waitFor(() => rootNode.textContent?.includes('Created from the harness') ?? false, 'created issue selected');
      expect(toasts.some((text) => text.includes('Created ORBIT-300'))).toBe(true);

      const esc = new child.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }) as unknown as never;
      rootNode.querySelector('.oc-detail-scroll')!.dispatchEvent(esc);
      await waitFor(() => rootNode.querySelector('.oc-detail-pane')?.classList.contains('oc-hidden') ?? false, 'detail closed by Escape');
      const slash = new child.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }) as unknown as never;
      rootNode.querySelector('.oc-issue-list')!.dispatchEvent(slash);
      await waitFor(() => child.document.querySelector('.oc-palette-overlay') !== null, 'palette opened');
      child.document.body.dispatchEvent(new child.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }) as unknown as never);
      await waitFor(() => child.document.querySelector('.oc-palette-overlay') === null, 'palette closed by Escape');
    });
  });

  test('traps focus in overlays, returns focus and closes the create dialog with Escape', async () => {
    await runPanel(async ({ child, rootNode, serviceCalls }) => {
      await waitFor(() => rootNode.textContent?.includes('Design system and frontend framework') ?? false, 'issue row');
      const newButton = Array.from(rootNode.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent?.trim() === 'New');
      expect(newButton).toBeTruthy();
      newButton!.focus();
      newButton!.click();
      await waitFor(
        () => rootNode.ownerDocument.querySelector('.oc-create-dialog')?.textContent?.includes('Description') ?? false,
        'create dialog metadata',
      );
      expect(serviceCalls.some((call) => call.path === '/edit/create-meta')).toBe(true);
      const dialog = rootNode.ownerDocument.querySelector('.oc-create-dialog') as unknown as HTMLElement;
      const tab = new child.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }) as unknown as never;
      (newButton as unknown as { dispatchEvent: (event: unknown) => boolean }).dispatchEvent(tab);
      expect(dialog.contains(child.document.activeElement as unknown as Node)).toBe(true);

      const esc = new child.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }) as unknown as never;
      (child.document.activeElement as unknown as { dispatchEvent: (event: unknown) => boolean }).dispatchEvent(esc);
      await waitFor(() => rootNode.ownerDocument.querySelector('.oc-create-dialog') === null, 'create dialog closed by Escape');
      expect((child.document.activeElement as unknown) === (newButton as unknown)).toBe(true);
    });
  });

  test('renders skeleton rows and toolbar before the first tracker list response', async () => {
    await runPanel(async ({ rootNode, trackerCalls, releaseList }) => {
      await waitFor(() => rootNode.querySelector('.oc-list-skeleton') !== null, 'panel skeleton rows');
      expect(rootNode.querySelectorAll('.oc-issue-row-skeleton')).toHaveLength(5);
      expect(rootNode.querySelectorAll('.oc-filter-row .oc-sdk-trigger')).toHaveLength(3);
      expect(rootNode.querySelector('.oc-filters input')).not.toBeNull();
      const spinner = rootNode.querySelector('.oc-panel-loading');
      expect(spinner?.classList.contains('oc-panel-spinner-idle')).toBe(false);
      expect(rootNode.querySelector('.oc-issue-list')?.getAttribute('aria-busy')).toBe('true');
      await waitFor(() => trackerCalls.some((call) => call.op === 'list'), 'tracker list request');
      releaseList();
      await waitFor(() => rootNode.textContent?.includes('Design system and frontend framework') ?? false, 'list rows after release');
      expect(rootNode.querySelector('.oc-list-skeleton')).toBeNull();
      expect(spinner?.classList.contains('oc-panel-spinner-idle')).toBe(true);
      expect(rootNode.querySelector('.oc-issue-list')?.getAttribute('aria-busy')).toBe('false');
    }, { holdList: true });
  });

  test('hydrates cached last-view rows immediately and refreshes them in place', async () => {
    const requestKey = panelListRequestKey({ state: 'open', people: 'me', containerId: 'ORBIT' });
    const cached = fitPanelListCache({
      key: requestKey,
      items: [{ ...summary(), title: 'Cached issue from last open' }],
      cursor: null,
      hasMore: false,
    });
    expect(cached).not.toBeNull();
    const view = {
      project: { id: 'ORBIT', label: 'ORBIT', hint: 'Orbit Platform' },
      state: 'open', people: 'me', person: null, search: '',
      activePreset: 'my-open', activeSavedFilter: null,
    };
    await runPanel(async ({ rootNode, trackerCalls, releaseList, storage }) => {
      await waitFor(() => rootNode.textContent?.includes('Cached issue from last open') ?? false, 'cached panel row');
      expect(rootNode.querySelector('.oc-issue-row')?.textContent).toContain('ORBIT-210');
      expect(rootNode.querySelector('.oc-list-skeleton')).toBeNull();
      expect(rootNode.querySelector('.oc-issue-list')?.classList.contains('oc-list-refreshing')).toBe(false);
      const spinner = rootNode.querySelector('.oc-panel-loading');
      expect(spinner?.classList.contains('oc-panel-spinner-idle')).toBe(false);
      await waitFor(() => trackerCalls.some((call) => call.op === 'list'), 'fresh list request');
      expect(trackerCalls.find((call) => call.op === 'list')?.options).toMatchObject({
        state: 'open', people: 'me', containerId: 'ORBIT', priority: 'all',
      });
      releaseList();
      await waitFor(() => rootNode.textContent?.includes('Design system and frontend framework') ?? false, 'fresh panel row');
      expect(rootNode.textContent).not.toContain('Cached issue from last open');
      expect(spinner?.classList.contains('oc-panel-spinner-idle')).toBe(true);
      await waitFor(() => {
        const saved = storage.get(panelListCacheKey('Demo Account')) as { items?: Array<{ title?: string }> } | undefined;
        return saved?.items?.[0]?.title === 'Design system and frontend framework';
      }, 'updated list cache');
    }, {
      holdList: true,
      initialStorage: {
        'jira:last-view:Demo Account': view,
        [panelListCacheKey('Demo Account')]: cached,
      },
    });
  });
});

const childEvent = (win: Window, type: string): Event =>
  new win.Event(type, { bubbles: true }) as unknown as Event;
