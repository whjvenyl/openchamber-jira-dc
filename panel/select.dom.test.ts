import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { mountGroupedSelect, type GroupedSelectOption } from './select.ts';

const window = new Window();

beforeAll(() => {
  const globalWindow = window as unknown as Window & typeof globalThis;
  Object.assign(globalThis, {
    window: globalWindow,
    document: window.document,
    Node: window.Node,
    HTMLElement: window.HTMLElement,
    HTMLButtonElement: window.HTMLButtonElement,
    HTMLInputElement: window.HTMLInputElement,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
    FocusEvent: window.FocusEvent,
  });
});

afterAll(() => {
  window.close();
});

const options: GroupedSelectOption[] = [
  { id: 'group:defined-people', label: 'Defined filters', disabled: true },
  { id: 'me', label: 'Assigned to me' },
  { id: 'any', label: 'Any person' },
  { id: 'group:people', label: 'People', disabled: true },
  { id: 'user:arivera', label: 'Rivera Alex', hint: 'arivera' },
  { id: 'user:egarcia', label: 'García Elena', hint: 'egarcia' },
];

const mount = (initialOptions = options) => {
  const root = document.createElement('div');
  document.body.append(root);
  const changes: string[] = [];
  const searches: string[] = [];
  const handle = mountGroupedSelect(root, {
    label: 'People',
    value: 'me',
    options: initialOptions,
    searchable: true,
    searchPlaceholder: 'Search people',
    onChange: (id) => changes.push(id),
    onSearch: (query) => searches.push(query),
  });
  return { root, handle, changes, searches };
};

const open = (root: Element): HTMLInputElement => {
  const trigger = root.querySelector<HTMLButtonElement>('.oc-sdk-trigger');
  expect(trigger).toBeTruthy();
  trigger!.click();
  const input = root.querySelector<HTMLInputElement>('.oc-sdk-popup input');
  expect(input).toBeTruthy();
  return input!;
};

const type = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
};

const optionLabels = (root: Element): string[] =>
  Array.from(root.querySelectorAll('.oc-sdk-popup .oc-sdk-option-label')).map((node) => node.textContent ?? '');

describe('grouped panel select DOM behavior', () => {
  test('opens, searches tokens across words, reports the query and picks an option', () => {
    const { root, changes, searches } = mount();
    const input = open(root);
    expect(optionLabels(root)).toContain('Defined filters');
    expect(optionLabels(root)).toContain('People');

    type(input, 'alex riv');
    expect(searches).toEqual(['alex riv']);
    expect(optionLabels(root)).toEqual(['People', 'Rivera Alex']);
    const header = root.querySelector<HTMLButtonElement>('.oc-sdk-popup .oc-sdk-option:disabled');
    expect(header?.textContent).toContain('People');

    const option = Array.from(root.querySelectorAll<HTMLButtonElement>('.oc-sdk-popup .oc-sdk-option'))
      .find((node) => node.textContent?.includes('Rivera'));
    option!.click();
    expect(changes).toEqual(['user:arivera']);
    expect(root.querySelector('.oc-sdk-popup')).toBeNull();
    root.remove();
  });

  test('skips disabled group headers with the keyboard and selects with Enter', () => {
    const { root, changes } = mount();
    const input = open(root);
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }) as unknown as Event);
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) as unknown as Event);
    expect(changes).toEqual(['any']);
    expect(root.querySelector('.oc-sdk-popup')).toBeNull();
    root.remove();
  });

  test('refreshes an open popup when remote results are merged in', () => {
    const { root, handle, changes } = mount();
    const input = open(root);
    type(input, 'x2');
    expect(root.querySelector('.oc-sdk-popup-empty')?.textContent).toBe('No matches');

    handle.update({
      options: [...options, { id: 'user:x2', label: 'X Two', hint: 'x2' }],
    });
    expect(optionLabels(root)).toEqual(['People', 'X Two']);

    const option = root.querySelector<HTMLButtonElement>('.oc-sdk-popup .oc-sdk-option:not(:disabled)');
    option!.click();
    expect(changes).toEqual(['user:x2']);
    root.remove();
  });
});
