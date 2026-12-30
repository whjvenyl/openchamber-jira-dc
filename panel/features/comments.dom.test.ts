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

const setup = (options: { uploadError?: Error } = {}) => {
  const uploads: Array<{ filename: string; mime: string; base64: string }> = [];
  const comments: string[] = [];
  const posted: string[] = [];
  const toasts: string[] = [];
  const api = {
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
    container.replaceChildren(controller.renderSection(item, true));
  };
  controller = createCommentsController({
    api,
    toast: (notification) => { toasts.push(notification.message); },
    getIssueUrl: () => item.url,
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
  return { container, uploads, comments, posted, toasts, repaint: paint };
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

    const postButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.oc-comment-actions button'))
      .find((button) => button.textContent?.includes('Post comment'))!;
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
});
