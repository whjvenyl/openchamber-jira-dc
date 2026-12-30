import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { GuestTrackerItem } from '@openchamber/sdk';

import type { PanelClient } from '../client/api.ts';
import { createCommentsController } from './comments.ts';

const window = new Window();

beforeAll(() => {
  const globalWindow = window as unknown as Window & typeof globalThis;
  Object.assign(globalThis, {
    window: globalWindow,
    document: window.document,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    HTMLButtonElement: window.HTMLButtonElement,
    HTMLInputElement: window.HTMLInputElement,
    HTMLTextAreaElement: window.HTMLTextAreaElement,
    HTMLStyleElement: window.HTMLStyleElement,
    SVGElement: window.SVGElement,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
    FocusEvent: window.FocusEvent,
  });
});

afterAll(() => {
  window.close();
});

const item: GuestTrackerItem = {
  provider: 'ext-jira-datacenter',
  id: 'ORBIT-210',
  identifier: 'ORBIT-210',
  title: 'Attachment comment issue',
  url: 'https://jira.example.com/browse/ORBIT-210',
  state: null,
  comments: [],
};

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
};

const waitFor = async (check: () => boolean, label: string): Promise<void> => {
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`Timed out waiting for ${label}`);
};

const setup = (options: { uploadError?: Error; item?: GuestTrackerItem; me?: { username: string; name: string }; disclosure?: { expandedComments: Set<string> }; withChatAttach?: boolean; olderComments?: Array<{ id: string; body: string; createdAt: string | null; author: { name: string | null; avatarUrl: string | null } | null }>; peopleCatalog?: Array<{ id: string; label: string; hint?: string }> } = {}) => {
  const target = options.item ?? item;
  const uploads: Array<{ filename: string; mime: string; base64: string }> = [];
  const comments: string[] = [];
  const updates: Array<{ commentId: string; body: string }> = [];
  const deletes: string[] = [];
  const posted: string[] = [];
  const toasts: string[] = [];
  const attachedComments: string[] = [];
  const attachedAll: string[] = [];
  const olderCalls: Array<{ issueUrl: string; identifier: string; startAt?: number }> = [];
  const api = {
    me: async () => ({ user: options.me ?? { username: 'arivera', name: 'Rivera Alex' } }),
    updateComment: async (_item: GuestTrackerItem, commentId: string, body: string) => {
      updates.push({ commentId, body });
      return { identifier: 'ORBIT-210', commentId, updated: true as const };
    },
    deleteComment: async (_item: GuestTrackerItem, commentId: string) => {
      deletes.push(commentId);
      return { identifier: 'ORBIT-210', commentId, deleted: true as const };
    },
    upload: async (_item: GuestTrackerItem, input: { filename: string; mime: string; base64: string }) => {
      uploads.push(input);
      if (options.uploadError) throw options.uploadError;
      return {
        identifier: 'ORBIT-210',
        attachment: { id: '9', filename: input.filename, mime: input.mime, size: 5, url: 'https://jira.example.com/secure/attachment/9/notes.txt' },
      };
    },
    comment: async (_item: GuestTrackerItem, body: string) => {
      comments.push(body);
      return { identifier: 'ORBIT-210', commentId: 'c2' };
    },
    comments: async (input: { issueUrl: string; identifier: string; startAt?: number }) => {
      olderCalls.push(input);
      const older = options.olderComments ?? [];
      const total = (target.comments?.length ?? 0) + older.length;
      return { identifier: 'ORBIT-210', comments: older, total, hasMore: false, nextStartAt: null };
    },
    people: async () => ({ people: [] }),
  } as unknown as PanelClient;
  const container = document.createElement('div');
  document.body.append(container);
  let controller: ReturnType<typeof createCommentsController>;
  const paint = (): void => {
    container.replaceChildren(controller.renderSection(target, true, options.disclosure));
  };
  controller = createCommentsController({
    api,
    toast: (notification) => { toasts.push(notification.message); },
    getIssueUrl: () => target.url,
    getPeopleProject: () => ({}),
    getPeopleCatalog: () => options.peopleCatalog ?? [],
    loadPeopleCatalog: async () => {},
    onPeopleFound: () => {},
    getCurrentUser: () => null,
    getRecentPeople: () => [],
    resolvePerson: (username) => ({ username, name: username, avatarUrl: null }),
    onRepaint: paint,
    onPosted: async (target) => { posted.push(target.identifier); },
    ...(options.withChatAttach ? {
      attachCommentToChat: (comment) => { attachedComments.push(comment.id ?? ''); },
      attachAllCommentsToChat: (target) => { attachedAll.push(target.identifier); },
    } : {}),
  });
  paint();
  return { container, uploads, comments, updates, deletes, posted, toasts, attachedComments, attachedAll, olderCalls, repaint: paint };
};

const actionButton = (root: ParentNode, label: string): HTMLButtonElement => {
  const button = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
    .find((entry) => entry.textContent?.trim() === label);
  if (!button) throw new Error(`Button "${label}" not found.`);
  return button;
};

const addFile = (container: HTMLElement, file: File): void => {
  const input = container.querySelector<HTMLInputElement>('input[data-comment-attachment-input="true"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
};

describe('comment form attachments', () => {
  test('stages files, uploads them and posts the comment', async () => {
    const { container, uploads, comments, posted, toasts, repaint } = setup();
    const textarea = container.querySelector<HTMLTextAreaElement>('.oc-comment-form textarea')!;
    textarea.value = 'See attached notes';
    textarea.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    const file = new window.File(['hello'], 'notes.txt', { type: 'text/plain' }) as unknown as File;
    addFile(container, file);
    await flush();
    expect(container.querySelector('.oc-comment-file-name')?.textContent).toBe('notes.txt');
    expect(container.textContent).toContain('Ready');

    const attachButton = actionButton(container.querySelector('.oc-comment-actions')!, 'Attach files');
    expect(attachButton.className).toContain('oc-sdk-btn');
    expect(attachButton.className).toContain('oc-comment-attach-btn');
    expect(attachButton.getAttribute('data-variant')).toBe('ghost');
    expect(attachButton.querySelector('.oc-btn-icon')).toBeTruthy();
    const postButton = actionButton(container.querySelector('.oc-comment-actions')!, 'Comment');
    expect(postButton.getAttribute('data-variant')).toBe('default');
    expect(postButton.querySelector('.oc-btn-icon')).toBeTruthy();
    expect(postButton.disabled).toBe(false);
    postButton.click();
    await waitFor(() => comments.length === 1, 'comment post');
    expect(uploads).toEqual([{ filename: 'notes.txt', mime: 'text/plain', base64: 'aGVsbG8=' }]);
    expect(comments).toEqual(['See attached notes']);
    await waitFor(() => posted.length === 1, 'posted callback');
    expect(toasts).toContain('Commented on ORBIT-210');
    repaint();
    expect(container.querySelector('.oc-comment-file')).toBeNull();
  });

  test('allows posting only attachments with a generated body', async () => {
    const { container, uploads, comments } = setup();
    const file = new window.File(['hello'], 'notes.txt', { type: 'text/plain' }) as unknown as File;
    addFile(container, file);
    await flush();
    const postButton = actionButton(container.querySelector('.oc-comment-actions')!, 'Comment');
    expect(postButton.disabled).toBe(false);
    postButton.click();
    await waitFor(() => comments.length === 1, 'attachment-only comment');
    expect(uploads).toHaveLength(1);
    expect(comments).toEqual(['Attached: notes.txt']);
  });

  test('keeps the staged file and shows the error when upload fails', async () => {
    const { container, uploads, comments } = setup({ uploadError: new Error('Jira refused the editing token (401).') });
    const textarea = container.querySelector<HTMLTextAreaElement>('.oc-comment-form textarea')!;
    textarea.value = 'Will fail upload';
    textarea.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    const file = new window.File(['hello'], 'notes.txt', { type: 'text/plain' }) as unknown as File;
    addFile(container, file);
    await flush();
    const postButton = actionButton(container.querySelector('.oc-comment-actions')!, 'Comment');
    postButton.click();
    await waitFor(() => (container.querySelector('.oc-edit-error')?.textContent ?? '').includes('401'), 'upload error');
    expect(uploads).toHaveLength(1);
    expect(comments).toEqual([]);
    expect(container.querySelector('.oc-comment-file')?.textContent).toContain('notes.txt');
    expect(container.querySelector('.oc-comment-file')?.textContent).toContain('Failed');
  });

  test('shows edit and delete only for own comments and saves an edited comment', async () => {
    const ownItem: GuestTrackerItem = {
      ...item,
      comments: [
        { id: 'c1', body: 'My first comment', createdAt: null, author: { name: 'Rivera Alex', avatarUrl: null } },
        { id: 'c2', body: 'Someone else comment', createdAt: null, author: { name: 'Chen Maya', avatarUrl: null } },
      ],
    };
    const { container, updates, posted, toasts, repaint } = setup({ item: ownItem });
    await waitFor(() => container.querySelectorAll('.oc-comment-item-actions').length === 1, 'own comment actions');
    const articles = Array.from(container.querySelectorAll<HTMLElement>('.oc-comment'));
    expect(articles).toHaveLength(2);
    expect(articles[1]!.querySelector('.oc-comment-item-actions')).toBeNull();
    expect(articles[0]!.querySelector('.oc-comment-avatar .oc-avatar-md')).toBeTruthy();
    expect(articles[0]!.querySelector('.oc-comment-content')).toBeTruthy();
    articles[0]!.querySelector<HTMLButtonElement>('.oc-comment-icon-btn')!.click();
    repaint();
    expect(container.querySelectorAll('.oc-comment-menu-item')).toHaveLength(2);
    const edit = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-menu-item'))
      .find((button) => button.textContent === 'Edit')!;
    edit.click();
    repaint();
    const area = container.querySelector<HTMLTextAreaElement>('.oc-comment-edit textarea')!;
    expect(area.value).toBe('My first comment');
    area.value = 'Updated own comment';
    area.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    const save = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-edit button'))
      .find((button) => button.textContent?.includes('Save'))!;
    save.click();
    await waitFor(() => updates.length === 1, 'update comment request');
    expect(updates).toEqual([{ commentId: 'c1', body: 'Updated own comment' }]);
    expect(toasts).toContain('Updated comment on ORBIT-210');
    await waitFor(() => posted.length === 1, 'updated callback');
  });

  test('deletes an own comment only after confirmation', async () => {
    const ownItem: GuestTrackerItem = {
      ...item,
      comments: [
        { id: 'c9', body: 'Comment to remove', createdAt: null, author: { name: 'Rivera Alex', avatarUrl: null } },
      ],
    };
    const { container, deletes, posted, toasts, repaint } = setup({ item: ownItem });
    await waitFor(() => container.querySelectorAll('.oc-comment-item-actions').length === 1, 'own comment actions');
    container.querySelector<HTMLButtonElement>('.oc-comment-icon-btn')!.click();
    repaint();
    const del = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-menu-item'))
      .find((button) => button.textContent === 'Delete')!;
    del.click();
    repaint();
    expect(container.querySelector('.oc-comment-confirm')?.textContent).toContain('Delete this comment?');
    const keep = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-confirm button'))
      .find((button) => button.textContent?.includes('Keep'))!;
    keep.click();
    repaint();
    expect(container.querySelector('.oc-comment-confirm')).toBeNull();
    expect(deletes).toEqual([]);

    container.querySelector<HTMLButtonElement>('.oc-comment-icon-btn')!.click();
    repaint();
    const delAgain = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-menu-item'))
      .find((button) => button.textContent === 'Delete')!;
    delAgain.click();
    repaint();
    const confirm = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-confirm button'))
      .find((button) => button.textContent?.includes('Delete'))!;
    confirm.click();
    await waitFor(() => deletes.length === 1, 'delete comment request');
    expect(deletes).toEqual(['c9']);
    expect(toasts).toContain('Deleted comment on ORBIT-210');
    await waitFor(() => posted.length === 1, 'deleted callback');
  });

  test('clamps long comments with Show more and Show less', async () => {
    const longBody = Array.from({ length: 20 }, (_, index) => `Line ${index + 1} of a long review comment with enough detail to matter.`).join('\n\n');
    const ownItem: GuestTrackerItem = {
      ...item,
      comments: [
        { id: 'long-1', body: longBody, createdAt: null, author: { name: 'Chen Maya', avatarUrl: null } },
      ],
    };
    const disclosure = { expandedComments: new Set<string>() };
    const { container, repaint } = setup({ item: ownItem, disclosure });
    await waitFor(() => container.querySelector('.oc-comment-toggle') !== null, 'comment expand toggle');
    expect(container.querySelector('.oc-comment-body')?.classList.contains('oc-clamped')).toBe(true);
    const showMore = container.querySelector<HTMLButtonElement>('.oc-comment-toggle')!;
    expect(showMore.textContent).toBe('Expand');
    expect(showMore.classList.contains('oc-disclosure')).toBe(true);
    expect(showMore.getAttribute('aria-expanded')).toBe('false');
    showMore.click();
    repaint();
    expect(disclosure.expandedComments.has('long-1')).toBe(true);
    expect(container.querySelector('.oc-comment-body')?.classList.contains('oc-clamped')).toBe(false);
    const showLess = container.querySelector<HTMLButtonElement>('.oc-comment-toggle')!;
    expect(showLess.textContent).toBe('Collapse');
    showLess.click();
    repaint();
    expect(container.querySelector('.oc-comment-body')?.classList.contains('oc-clamped')).toBe(true);
  });

  test('matches the native comment timeline and attach-to-chat actions', async () => {
    const attachItem: GuestTrackerItem = {
      ...item,
      comments: [
        { id: 'c1', body: 'First comment', createdAt: null, author: { name: 'Rivera Alex', avatarUrl: null } },
        { id: 'c2', body: 'Second comment', createdAt: null, author: { name: 'Chen Maya', avatarUrl: null } },
      ],
    };
    const { container, attachedComments, attachedAll } = setup({ item: attachItem, withChatAttach: true });
    await waitFor(() => container.querySelectorAll('.oc-comment-attach-to-chat').length === 2, 'attach to chat buttons');
    const bulk = container.querySelector<HTMLButtonElement>('.oc-comment-bulk-action')!;
    expect(bulk.textContent).toContain('Attach all to chat');
    expect(bulk.querySelector('.oc-comment-action-icon')).toBeTruthy();
    const comments = Array.from(container.querySelectorAll<HTMLElement>('.oc-comment'));
    expect(comments[0]!.querySelector('.oc-comment-avatar .oc-avatar-md')).toBeTruthy();
    expect(comments[0]!.querySelector('.oc-comment-content .oc-comment-head')).toBeTruthy();
    const attachButton = comments[0]!.querySelector<HTMLButtonElement>('.oc-comment-attach-to-chat')!;
    expect(attachButton.textContent).toBe('Attach to chat');
    expect(attachButton.classList.contains('oc-comment-hover-action')).toBe(true);
    expect(attachButton.querySelector('.oc-comment-action-icon')).toBeTruthy();
    attachButton.click();
    expect(attachedComments).toEqual(['c1']);
    bulk.click();
    expect(attachedAll).toEqual(['ORBIT-210']);
  });
});

describe('mention picker search', () => {
  test('searches full names with spaces, ids and token order and does not reopen after selection', async () => {
    const peopleCatalog = [
      { id: 'user:aebi', label: 'Aebi Tobias Christoph CY', hint: 'x69204806' },
      { id: 'user:aerni', label: 'Aerni Tobias BAZG', hint: 'u80800135' },
      { id: 'user:chen', label: 'Chen Maya', hint: 'mchen' },
    ];
    const { container } = setup({ peopleCatalog });
    const area = container.querySelector<HTMLTextAreaElement>('.oc-comment-form textarea')!;
    const type = async (value: string): Promise<void> => {
      area.focus();
      area.value = value;
      area.setSelectionRange(value.length, value.length);
      area.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    };
    await type('@tobias');
    await waitFor(() => document.querySelectorAll('.oc-mention-popup .oc-sdk-option').length === 2, 'tobias suggestions');
    await type('@Tobias Christoph');
    await waitFor(
      () => document.querySelectorAll('.oc-mention-popup .oc-sdk-option').length === 1,
      'multi-word name suggestions',
    );
    expect(document.querySelector('.oc-mention-popup .oc-sdk-option')?.textContent).toContain('Aebi Tobias Christoph CY');
    await type('@x69204806');
    await waitFor(() => document.querySelector('.oc-mention-popup')?.textContent?.includes('Aebi Tobias Christoph CY') ?? false, 'id search');
    await type('@CY Aebi');
    await waitFor(() => document.querySelector('.oc-mention-popup')?.textContent?.includes('Aebi Tobias Christoph CY') ?? false, 'token order search');
    const area2 = container.querySelector<HTMLTextAreaElement>('.oc-comment-form textarea')!;
    area2.focus();
    area2.value = '@cy aebi';
    area2.setSelectionRange(area2.value.length, area2.value.length);
    area2.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    await waitFor(() => document.querySelector('.oc-mention-popup')?.textContent?.includes('Aebi Tobias Christoph CY') ?? false, 'token order suggestion');
    area2.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }) as unknown as Event);
    expect(area2.value).toBe('@Aebi Tobias Christoph CY ');
    expect(document.querySelector('.oc-mention-popup')).toBeNull();
    area2.value = `${area2.value}please check`;
    area2.setSelectionRange(area2.value.length, area2.value.length);
    area2.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    expect(document.querySelector('.oc-mention-popup')).toBeNull();
  });
});

describe('older comment paging', () => {
  test('loads older comments and merges them chronologically with explicit controls', async () => {
    const baseItem: GuestTrackerItem = {
      ...item,
      comments: [{ id: 'c2', body: 'newer comment', createdAt: null, author: { name: 'Rivera Alex', avatarUrl: null } }],
    };
    const { container, olderCalls } = setup({
      item: baseItem,
      olderComments: [{ id: 'c1', body: 'older comment', createdAt: null, author: { name: 'Chen Maya', avatarUrl: null } }],
    });
    const loadButton = actionButton(container, 'Load older comments');
    expect(loadButton).toBeTruthy();
    loadButton.click();
    await waitFor(() => container.querySelectorAll('.oc-comment').length === 2, 'older comment loaded');
    expect(olderCalls).toEqual([{ issueUrl: baseItem.url, identifier: 'ORBIT-210', startAt: 1 }]);
    expect(Array.from(container.querySelectorAll('.oc-comment-body')).map((node) => node.textContent?.trim()))
      .toEqual(['older comment', 'newer comment']);
    expect(container.querySelector('.oc-comment-older')?.textContent).toContain('Showing all 2 comments.');
    expect(Array.from(container.querySelectorAll('button')).some((button) => button.textContent?.includes('Load older comments'))).toBe(false);
  });
});
