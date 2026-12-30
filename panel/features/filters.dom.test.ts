import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { HostClient } from '@openchamber/sdk';

import type { PanelClient } from '../client/api.ts';
import { createFiltersController } from './filters.ts';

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
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
    FocusEvent: window.FocusEvent,
    HTMLStyleElement: window.HTMLStyleElement,
    HTMLTextAreaElement: window.HTMLTextAreaElement,
    HTMLSelectElement: window.HTMLSelectElement,
    HTMLOptionElement: window.HTMLOptionElement,
    SVGElement: window.SVGElement,
  });
});

afterAll(() => {
  window.close();
});

const storage = () => {
  const values = new Map<string, unknown>();
  return {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: unknown) => { values.set(key, value); },
    delete: async (key: string) => { values.delete(key); },
  } as unknown as HostClient['storage'];
};

describe('filters controller', () => {
  test('builds list requests, applies JQL preview filters and presets', async () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    let search = '';
    let reloads = 0;
    const toasts: string[] = [];
    const api = { people: async () => ({ people: [] }), containers: async () => ({ containers: [] }) } as unknown as PanelClient;
    const controller = createFiltersController({
      parent,
      api,
      storage: storage(),
      isConnected: () => true,
      getAccountName: () => 'test',
      getIssueUrl: () => 'https://jira.example.com/browse/PROJ-1',
      getItems: () => [],
      getSearch: () => search,
      setSearchValue: (value) => { search = value; },
      clearSearch: () => { search = ''; },
      refreshPreview: () => {},
      toast: async (options) => { toasts.push(options.message); },
      onReload: () => { reloads += 1; },
      onRefresh: () => {},
    });
    controller.setStateOptions(['open', 'all', 'done']);
    expect(controller.listRequest('my open')).toEqual({ query: 'my open', state: 'open', people: 'me' });

    controller.applyPreviewFilters('assignee = "alice" AND statusCategory != Done AND project = "PROJ"');
    expect(reloads).toBe(1);
    expect(controller.listRequest(null)).toEqual({
      query: 'assignee = "alice"',
      state: 'open',
      people: 'any',
      containerId: 'PROJ',
    });

    await controller.applyPreset('my-bugs');
    expect(search).toBe('my open bugs');
    expect(reloads).toBe(2);
    expect(toasts.at(-1)).toContain('assignee = currentUser()');

    controller.clearAllFilters();
    expect(search).toBe('');
    expect(reloads).toBe(3);
    expect(controller.listRequest(null)).toEqual({ state: 'all', people: 'any' });
    parent.remove();
  });
});
