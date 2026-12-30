import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { HostClient } from '@openchamber/sdk';

import type { PreviewCache } from '../model/cache.ts';
import { createSearchController } from './search.ts';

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
    HTMLStyleElement: window.HTMLStyleElement,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
  });
});

afterAll(() => {
  window.close();
});

describe('search controller', () => {
  test('keeps search text, hydrates recent searches and applies JQL previews', async () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const values = new Map<string, unknown>([['jira:recent:test', ['PROJ-2', 'PROJ-1']]]);
    const storage = {
      get: async (key: string) => values.get(key) ?? null,
      set: async (key: string, value: unknown) => { values.set(key, value); },
      delete: async (key: string) => { values.delete(key); },
    } as unknown as HostClient['storage'];
    const previewCache: PreviewCache = {
      fetch: async () => null,
      invalidate: () => {},
      clear: () => {},
    };
    let reloads = 0;
    const applied: string[] = [];
    const selected: string[] = [];
    const controller = createSearchController({
      parent,
      storage,
      previewCache,
      getAccountName: () => 'test',
      isConnected: () => true,
      getPeopleFilterUsername: () => null,
      clearQuickSelection: () => {},
      onReload: () => { reloads += 1; },
      onSelect: (identifier) => selected.push(identifier),
      onApplyJql: (jql) => applied.push(jql),
    });

    controller.setValue('my open bugs');
    expect(controller.getSearch()).toBe('my open bugs');
    expect(controller.getQuery()).toBe('my open bugs');
    const applyButton = Array.from(parent.querySelectorAll<HTMLButtonElement>('.oc-jql-actions button'))
      .find((button) => button.textContent?.includes('Apply'));
    expect(applyButton).toBeTruthy();
    expect(applyButton!.disabled).toBe(false);
    applyButton!.click();
    expect(applied[0]).toContain('assignee = currentUser()');

    await controller.hydrateRecent();
    const recentButtons = parent.querySelectorAll<HTMLButtonElement>('.oc-recents button');
    expect(Array.from(recentButtons).map((button) => button.textContent)).toEqual(['PROJ-2', 'PROJ-1', 'Clear']);
    recentButtons[0]!.click();
    expect(controller.getSearch()).toBe('PROJ-2');
    expect(controller.getQuery()).toBe('PROJ-2');
    expect(reloads).toBe(1);

    controller.setValue('jql: project = ORBIT ORDER BY created DESC');
    const rawApply = Array.from(parent.querySelectorAll<HTMLButtonElement>('.oc-jql-actions button'))
      .find((button) => button.textContent?.includes('Apply'));
    expect(rawApply!.disabled).toBe(false);
    rawApply!.click();
    expect(reloads).toBe(2);
    expect(applied).toHaveLength(1);
    expect(parent.querySelector('.oc-jql-text')?.textContent).toBe('project = ORBIT ORDER BY created DESC');

    controller.clear();
    expect(controller.getSearch()).toBe('');
    expect(controller.getQuery()).toBeNull();
    expect(selected).toEqual([]);
    parent.remove();
  });
});
