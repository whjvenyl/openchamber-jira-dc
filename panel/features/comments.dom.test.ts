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

const setup = (options: { uploadError?: Error; item?: GuestTrackerItem; me?: { username: string; name: string }; disclosure?: { expandedComments: Set<string> } } = {}) => {
  const target = options.item ?? item;
  const uploads: Array<{ filename: string; mime: string; base64: string }> = [];
  const comments: string[] = [];
  const updates: Array<{ commentId: string; body: string }> = [];
  const deletes: string[] = [];
  const posted: string[] = [];
  const toasts: string[] = [];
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
    getPeopleCatalog: () => [],
    loadPeopleCatalog: async () => {},
    onPeopleFound: () => {},
    getCurrentUser: () => null,
    getRecentPeople: () => [],
    resolvePerson: (username) => ({ username, name: username, avatarUrl: null }),
    onRepaint: paint,
    onPosted: async (target) => { posted.push(target.identifier); },
  });
  paint();
  return { container, uploads, comments, updates, deletes, posted, toasts, repaint: paint };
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

    const attachButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-actions button'))
      .find((button) => button.textContent?.includes('Attach files'))!;
    expect(attachButton.className).toContain('oc-sdk-btn');
    expect(attachButton.getAttribute('data-variant')).toBe('outline');
    const postButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-actions button'))
      .find((button) => button.textContent?.includes('Post comment'))!;
    expect(postButton.getAttribute('data-variant')).toBe('default');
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
    const postButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-actions button'))
      .find((button) => button.textContent?.includes('Post comment'))!;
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
    const postButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-actions button'))
      .find((button) => button.textContent?.includes('Post comment'))!;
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
    expect(articles[0]!.querySelector('.oc-comment-item-actions')?.textContent).toContain('Edit');
    expect(articles[0]!.querySelector('.oc-comment-item-actions')?.textContent).toContain('Delete');
    expect(articles[1]!.querySelector('.oc-comment-item-actions')).toBeNull();

    const edit = Array.from(articles[0]!.querySelectorAll<HTMLButtonElement>('.oc-comment-action'))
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
    const del = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-action'))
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

    const delAgain = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-action'))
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
});