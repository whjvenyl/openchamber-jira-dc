import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { GuestTrackerItem } from '@openchamber/sdk';

import { createAttachmentController } from './attachments.ts';
import type { PanelClient } from '../client/api.ts';

const window = new Window();

beforeAll(() => {
  const globalWindow = window as unknown as Window & typeof globalThis;
  Object.assign(globalThis, {
    window: globalWindow,
    document: window.document,
    Node: window.Node,
    HTMLElement: window.HTMLElement,
    HTMLImageElement: window.HTMLImageElement,
    HTMLButtonElement: window.HTMLButtonElement,
    HTMLStyleElement: window.HTMLStyleElement,
    SVGElement: window.SVGElement,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
  });
});

afterAll(() => {
  window.close();
});

const item: GuestTrackerItem = {
  provider: 'ext-jira-datacenter',
  id: 'PROJ-1',
  identifier: 'PROJ-1',
  title: 'Attachment issue',
  url: 'https://jira.example.com/browse/PROJ-1',
  state: null,
};

const attachment = {
  id: '9',
  filename: 'diagram.png',
  mime: 'image/png',
  size: 3,
  url: 'https://jira.example.com/secure/attachment/9/diagram.png',
};

const mount = () => {
  const section = document.createElement('section');
  const title = document.createElement('h3');
  const body = document.createElement('div');
  section.append(title, body);
  document.body.append(section);
  return { section, title, body };
};

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('attachment controller caching', () => {
  test('caches metadata and image blobs across detail repaints and releases on dispose', async () => {
    let metaCalls = 0;
    let blobCalls = 0;
    let created = 0;
    const revoked: string[] = [];
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => `blob:test-${++created}`;
    URL.revokeObjectURL = (url: string) => { revoked.push(url); };
    try {
      const api = {
        attachments: async () => { metaCalls += 1; return { identifier: 'PROJ-1', attachments: [attachment] }; },
        attachment: async () => { blobCalls += 1; return { id: '9', mime: 'image/png', size: 3, base64: 'AQID' }; },
      } as unknown as PanelClient;
      const controller = createAttachmentController(api, { openUrl: async () => {} });

      const first = mount();
      await controller.load(item, first.section, first.title, first.body, controller.begin());
      await flush();
      expect(metaCalls).toBe(1);
      expect(blobCalls).toBe(1);
      expect(first.section.classList.contains('oc-hidden')).toBe(false);
      expect(first.title.querySelector('.oc-section-count')?.textContent).toBe('1');
      expect(first.body.querySelector('img')?.getAttribute('src')).toBe('blob:test-1');
      first.section.remove();

      const second = mount();
      await controller.load(item, second.section, second.title, second.body, controller.begin());
      await flush();
      expect(metaCalls).toBe(1);
      expect(blobCalls).toBe(1);
      expect(second.body.querySelector('img')?.getAttribute('src')).toBe('blob:test-1');
      second.section.remove();

      controller.invalidate('PROJ-1');
      const third = mount();
      await controller.load(item, third.section, third.title, third.body, controller.begin());
      await flush();
      expect(metaCalls).toBe(2);
      expect(blobCalls).toBe(1);
      expect(third.body.querySelector('img')?.getAttribute('src')).toBe('blob:test-1');

      controller.dispose();
      expect(revoked).toEqual(['blob:test-1']);
      third.section.remove();
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  test('uploads a file as base64, invalidates cached metadata and calls onUploaded from the UI contract', async () => {
    let metaCalls = 0;
    const uploads: Array<{ filename: string; mime: string; base64: string }> = [];
    const api = {
      attachments: async () => {
        metaCalls += 1;
        return { identifier: 'PROJ-1', attachments: [attachment] };
      },
      attachment: async () => ({ id: '9', mime: 'image/png', size: 3, base64: 'AQID' }),
      upload: async (_item: GuestTrackerItem, input: { filename: string; mime: string; base64: string }) => {
        uploads.push(input);
        return {
          identifier: 'PROJ-1',
          attachment: { id: '501', filename: input.filename, mime: input.mime, size: 5, url: 'https://jira.example.com/jira/secure/attachment/501/notes.txt' },
        };
      },
    } as unknown as PanelClient;
    const controller = createAttachmentController(api, { openUrl: async () => {} });
    const first = mount();
    await controller.load(item, first.section, first.title, first.body, controller.begin());
    await flush();
    expect(metaCalls).toBe(1);
    const file = new window.File(['hello'], 'notes.txt', { type: 'text/plain' }) as unknown as File;
    const result = await controller.uploadFile(item, file);
    expect(uploads).toEqual([{ filename: 'notes.txt', mime: 'text/plain', base64: 'aGVsbG8=' }]);
    expect(result.attachment.filename).toBe('notes.txt');
    const second = mount();
    await controller.load(item, second.section, second.title, second.body, controller.begin());
    await flush();
    expect(metaCalls).toBe(2);
    expect(second.body.querySelector('.oc-attachment-upload')?.textContent).toContain('Add attachment');
    const addButton = second.body.querySelector<HTMLButtonElement>('.oc-attachment-upload .oc-sdk-btn')!;
    expect(addButton.getAttribute('data-variant')).toBe('outline');
    expect(addButton.getAttribute('data-size')).toBe('xs');
    controller.dispose();
  });

  test('shows five attachments by default and expands the list on demand', async () => {
    const many = Array.from({ length: 7 }, (_, index) => ({
      id: String(index + 1),
      filename: `file-${index + 1}.pdf`,
      mime: 'application/pdf',
      size: 100 + index,
      url: `https://jira.example.com/secure/attachment/${index + 1}/file-${index + 1}.pdf`,
    }));
    const api = {
      attachments: async () => ({ identifier: 'PROJ-1', attachments: many }),
      attachment: async () => { throw new Error('not an image'); },
    } as unknown as PanelClient;
    const controller = createAttachmentController(api, { openUrl: async () => {} });
    const section = document.createElement('section');
    const title = document.createElement('h3');
    const body = document.createElement('div');
    section.append(title, body);
    document.body.append(section);
    const disclosure = { attachmentsExpanded: false };
    await controller.load(item, section, title, body, controller.begin(), disclosure);
    expect(body.querySelectorAll('.oc-attachment-row')).toHaveLength(5);
    expect(title.querySelector('.oc-section-count')?.textContent).toBe('7');
    const toggle = body.querySelector<HTMLButtonElement>('.oc-section-toggle')!;
    expect(toggle.textContent).toBe('Show all 7 attachments');
    toggle.click();
    expect(disclosure.attachmentsExpanded).toBe(true);
    expect(body.querySelectorAll('.oc-attachment-row')).toHaveLength(7);
    expect(body.querySelector('.oc-section-toggle')?.textContent).toBe('Show fewer attachments');
    body.querySelector<HTMLButtonElement>('.oc-section-toggle')!.click();
    expect(body.querySelectorAll('.oc-attachment-row')).toHaveLength(5);
    controller.dispose();
    section.remove();
  });
});