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

  test('loads favourite filters into Scope and passes raw JQL straight through', async () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const api = {
      people: async () => ({ people: [] }),
      containers: async () => ({
        containers: [
          { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform', kind: 'project' },
          { id: 'board-11', name: 'Orbit Scrum', kind: 'board', parent: { id: 'ORBIT', name: 'Orbit Platform' } },
        ],
      }),
      filters: async () => ({
        filters: [
          { id: '10001', name: 'My open filter', jql: 'assignee = currentUser()' },
          { id: '10002', name: 'Team filter', jql: null },
        ],
      }),
    } as unknown as PanelClient;
    let search = '';
    let reloads = 0;
    const controller = createFiltersController({
      parent,
      api,
      storage: storage(),
      isConnected: () => true,
      getAccountName: () => 'test',
      getIssueUrl: () => 'https://jira.example.com/browse/ORBIT-1',
      getItems: () => [],
      getSearch: () => search,
      setSearchValue: (value) => { search = value; },
      clearSearch: () => { search = ''; },
      refreshPreview: () => {},
      toast: async () => {},
      onReload: () => { reloads += 1; },
      onRefresh: () => {},
    });
    await controller.loadProjectCatalog();
    const scopeTrigger = parent.querySelector<HTMLButtonElement>('.oc-sdk-trigger');
    expect(scopeTrigger).toBeTruthy();
    scopeTrigger!.click();
    const options = Array.from(parent.querySelectorAll<HTMLButtonElement>('.oc-sdk-option'));
    const favourite = options.find((button) => button.textContent?.includes('My open filter'));
    expect(favourite).toBeTruthy();
    favourite!.click();
    expect(reloads).toBe(1);
    expect(controller.listRequest(null)).toEqual({
      state: 'all',
      people: 'any',
      containerId: 'filter-10001',
    });

    expect(controller.listRequest('jql: project = ORBIT ORDER BY created DESC')).toEqual({
      query: 'jql: project = ORBIT ORDER BY created DESC',
      state: 'all',
      people: 'any',
    });
    parent.remove();
  });

  test('persists the last view and restores it instead of the default', async () => {
    const saved = storage();
    const make = (searchRef: { value: string }) => {
      const parent = document.createElement('div');
      document.body.append(parent);
      const controller = createFiltersController({
        parent,
        api: {
          people: async () => ({ people: [] }),
          containers: async () => ({ containers: [] }),
        } as unknown as PanelClient,
        storage: saved,
        isConnected: () => true,
        getAccountName: () => 'test',
        getIssueUrl: () => 'https://jira.example.com/browse/PROJ-1',
        getItems: () => [],
        getSearch: () => searchRef.value,
        setSearchValue: (value) => { searchRef.value = value; },
        clearSearch: () => { searchRef.value = ''; },
        refreshPreview: () => {},
        toast: async () => {},
        onReload: () => {},
        onRefresh: () => {},
      });
      controller.setStateOptions(['open', 'all', 'done']);
      return { parent, controller };
    };

    const firstSearch = { value: 'jql: project = PROJ ORDER BY updated DESC' };
    const first = make(firstSearch);
    first.controller.applyPreviewFilters('assignee = "alice" AND statusCategory != Done AND project = "PROJ"');
    firstSearch.value = 'jql: project = PROJ ORDER BY updated DESC';
    first.controller.persistView();
    await first.controller.flushLastView();
    first.parent.remove();

    const secondSearch = { value: '' };
    const second = make(secondSearch);
    expect(second.controller.listRequest(null)).toEqual({ state: 'open', people: 'me' });
    await second.controller.restoreLastView();
    expect(secondSearch.value).toBe('jql: project = PROJ ORDER BY updated DESC');
    expect(second.controller.listRequest('jql: project = PROJ ORDER BY updated DESC')).toEqual({
      query: 'jql: project = PROJ ORDER BY updated DESC',
      state: 'all',
      people: 'any',
    });
    expect(saved.set).toBeDefined();
    second.parent.remove();
  });
});