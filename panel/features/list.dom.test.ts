import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { GuestTrackerItemSummary } from '@openchamber/sdk';

import { createListController, LIST_KEYS } from './list.ts';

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
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
  });
});

afterAll(() => {
  window.close();
});

const summary = (key: string, title: string): GuestTrackerItemSummary => ({
  provider: 'ext-jira-datacenter',
  id: key,
  identifier: key,
  title,
  url: `https://jira.example.com/browse/${key}`,
  state: { id: '1', name: 'Open', category: 'todo' },
  priority: 'high',
  updatedAt: new Date().toISOString(),
});

describe('issue list controller', () => {
  test('paints rows, handles keyboard navigation and reports more state', () => {
    const listBox = document.createElement('div');
    document.body.append(listBox);
    const items = [summary('PROJ-1', 'First issue'), summary('PROJ-2', 'Second issue')];
    const selected: string[] = [];
    const moreStates: Array<{ hasMore: boolean; loading: boolean }> = [];
    const controller = createListController({
      listBox,
      getItems: () => items,
      getSelected: () => null,
      getLoading: () => false,
      getHasMore: () => true,
      onSelect: (identifier) => selected.push(identifier),
      onMoreState: (hasMore, loading) => moreStates.push({ hasMore, loading }),
    });

    controller.paint();
    const rows = listBox.querySelectorAll<HTMLButtonElement>('.oc-issue-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.title).toContain('PROJ-1');
    expect(rows[0]?.textContent).toContain('First issue');
    expect(moreStates.at(-1)).toEqual({ hasMore: true, loading: false });
    expect(LIST_KEYS.has('ArrowDown')).toBe(true);

    listBox.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }) as unknown as Event);
    expect(controller.activeRowId).toBe('PROJ-1');
    listBox.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }) as unknown as Event);
    expect(controller.activeRowId).toBe('PROJ-2');
    listBox.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }) as unknown as Event);
    expect(selected).toEqual(['PROJ-2']);

    rows[0]!.click();
    expect(selected).toEqual(['PROJ-2', 'PROJ-1']);
    listBox.remove();
  });

  test('renders skeleton rows while loading an empty list and clears them when done', () => {
    const listBox = document.createElement('div');
    document.body.append(listBox);
    let loading = true;
    const controller = createListController({
      listBox,
      getItems: () => [],
      getSelected: () => null,
      getLoading: () => loading,
      getHasMore: () => false,
      onSelect: () => {},
      onMoreState: () => {},
    });
    controller.paint();
    const skeleton = listBox.querySelector('.oc-list-skeleton');
    expect(skeleton).not.toBeNull();
    expect(skeleton!.getAttribute('aria-hidden')).toBe('true');
    expect(listBox.querySelectorAll('.oc-issue-row-skeleton')).toHaveLength(5);
    expect(listBox.textContent).not.toContain('No issues match');

    loading = false;
    controller.paint();
    expect(listBox.querySelector('.oc-list-skeleton')).toBeNull();
    expect(listBox.textContent).toContain('No issues match these filters.');
    listBox.remove();
  });
});
