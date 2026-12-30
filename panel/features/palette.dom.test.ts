import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { openCommandPalette, type PaletteItem } from './palette.ts';
import { clearOverlays, installKeyboardRouter } from '../ui/keyboard.ts';

const window = new Window();
let disposeRouter: (() => void) | null = null;

beforeAll(() => {
  const globalWindow = window as unknown as Window & typeof globalThis;
  Object.assign(globalThis, {
    window: globalWindow,
    document: window.document,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
  });
  disposeRouter = installKeyboardRouter({}, window.document as unknown as Document);
});

afterAll(() => {
  disposeRouter?.();
  clearOverlays(window.document as unknown as Document);
  window.close();
});

const items = (runs: string[]): PaletteItem[] => [
  { id: 'edit', label: 'Edit title', hint: 'Summary', group: 'Issue', run: () => runs.push('edit') },
  { id: 'work', label: 'Start work', hint: 'Create worktree', group: 'Actions', run: () => runs.push('work') },
  { id: 'open', label: 'My open', hint: 'Quick filter', group: 'Quick filters', run: () => runs.push('open') },
];

const type = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
};

const key = (target: Element, value: string): void => {
  target.dispatchEvent(new window.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }) as unknown as Event);
};

describe('command palette', () => {
  test('filters by word prefix, runs an item and notifies close', () => {
    const runs: string[] = [];
    let closed = 0;
    const close = openCommandPalette(items(runs), () => { closed += 1; });
    const input = document.querySelector<HTMLInputElement>('.oc-palette-input');
    expect(input).not.toBeNull();
    expect(document.querySelectorAll('.oc-palette-row')).toHaveLength(3);
    type(input!, 'work');
    expect(Array.from(document.querySelectorAll('.oc-palette-row-label')).map((node) => node.textContent)).toEqual(['Start work']);
    key(input!, 'Enter');
    expect(runs).toEqual(['work']);
    expect(closed).toBe(1);
    expect(document.querySelector('.oc-palette-overlay')).toBeNull();
    close();
    expect(closed).toBe(1);
  });

  test('cycles with arrows and Tab and closes with Escape', () => {
    const runs: string[] = [];
    let closed = 0;
    openCommandPalette(items(runs), () => { closed += 1; });
    const input = document.querySelector<HTMLInputElement>('.oc-palette-input')!;
    key(input, 'ArrowDown');
    key(input, 'Enter');
    expect(runs).toEqual(['work']);
    expect(closed).toBe(1);

    openCommandPalette(items(runs), () => { closed += 1; });
    const second = document.querySelector<HTMLInputElement>('.oc-palette-input')!;
    key(second, 'Tab');
    key(second, 'Tab');
    key(second, 'Enter');
    expect(runs).toEqual(['work', 'open']);
    expect(closed).toBe(2);

    openCommandPalette(items(runs), () => { closed += 1; });
    const third = document.querySelector<HTMLInputElement>('.oc-palette-input')!;
    key(third, 'Escape');
    expect(runs).toEqual(['work', 'open']);
    expect(closed).toBe(3);
    expect(document.querySelector('.oc-palette-overlay')).toBeNull();
  });

  test('returns focus to the opener when closed with Escape', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    let closed = 0;
    openCommandPalette(items([]), () => { closed += 1; });
    const input = document.querySelector<HTMLInputElement>('.oc-palette-input')!;
    key(input, 'Escape');
    expect(closed).toBe(1);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
