import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import {
  clearOverlays,
  cycleFocus,
  focusableElements,
  installKeyboardRouter,
  isModShortcut,
  isTypingTarget,
  pushOverlay,
} from './keyboard.ts';

const window = new Window();
let dispose: (() => void) | null = null;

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
    Document: window.Document,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
  });
});

afterAll(() => {
  dispose?.();
  clearOverlays();
  window.close();
});

const key = (target: unknown, init: { key: string; shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean }): boolean =>
  (target as EventTarget).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));

describe('keyboard router and overlay stack', () => {
  test('gives Escape to the top overlay only, then unwinds the stack', () => {
    const calls: string[] = [];
    dispose = installKeyboardRouter({
      onEscape: (event) => {
        event.preventDefault();
        calls.push('detail');
        return true;
      },
    });
    const first = pushOverlay({ id: 'lightbox', onEscape: () => calls.push('lightbox') });
    const second = pushOverlay({ id: 'palette', onEscape: () => calls.push('palette') });

    expect(key(document.body, { key: 'Escape' })).toBe(false);
    expect(calls).toEqual(['palette']);
    second();
    expect(key(document.body, { key: 'Escape' })).toBe(false);
    expect(calls).toEqual(['palette', 'lightbox']);
    first();
    expect(key(document.body, { key: 'Escape' })).toBe(false);
    expect(calls).toEqual(['palette', 'lightbox', 'detail']);
  });

  test('traps Tab inside the top overlay and wraps both directions', () => {
    clearOverlays();
    const dialog = document.createElement('div');
    const first = document.createElement('button');
    const second = document.createElement('button');
    first.textContent = 'First';
    second.textContent = 'Second';
    dialog.append(first, second);
    document.body.append(dialog);
    const unregister = pushOverlay({ id: 'dialog', getFocusable: () => focusableElements(dialog) });

    first.focus();
    expect(key(first, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(second);
    expect(key(second, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(first);
    expect(key(first, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(second);

    (first as unknown as { blur: () => void }).blur();
    expect(key(document.body, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(first);
    unregister();
    dialog.remove();
  });

  test('custom overlay keys run before global shortcuts and can be consumed', () => {
    clearOverlays();
    const seen: string[] = [];
    dispose?.();
    dispose = installKeyboardRouter({
      onShortcut: (event) => {
        seen.push(`shortcut:${event.key}`);
        return true;
      },
      onListKey: () => {
        seen.push('list');
        return true;
      },
    });
    const unregister = pushOverlay({
      id: 'palette',
      onKeyDown: (event) => {
        seen.push(`overlay:${event.key}`);
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          return true;
        }
        return false;
      },
      onEscape: () => seen.push('escape'),
    });
    expect(key(document.body, { key: 'ArrowDown' })).toBe(false);
    expect(key(document.body, { key: 'Escape' })).toBe(false);
    expect(key(document.body, { key: 's', ctrlKey: true, shiftKey: true })).toBe(true);
    expect(seen).toEqual(['overlay:ArrowDown', 'overlay:Escape', 'escape', 'overlay:s']);
    unregister();
  });

  test('ignores alt chords and typing targets for slash/list shortcuts', () => {
    clearOverlays();
    dispose?.();
    const calls: string[] = [];
    dispose = installKeyboardRouter({
      isTypingTarget,
      onSlash: (event) => {
        event.preventDefault();
        calls.push('slash');
        return true;
      },
      onListKey: (event) => {
        calls.push(`list:${event.key}`);
        event.preventDefault();
        return true;
      },
    });
    const input = document.createElement('input');
    const button = document.createElement('button');
    document.body.append(input, button);
    expect(key(input, { key: '/' })).toBe(true);
    expect(key(button, { key: '/', altKey: true })).toBe(true);
    expect(key(button, { key: '/' })).toBe(false);
    expect(key(input, { key: 'ArrowDown' })).toBe(true);
    expect(key(button, { key: 'ArrowDown' })).toBe(false);
    expect(calls).toEqual(['slash', 'list:ArrowDown']);
    input.remove();
    button.remove();
  });

  test('matches OpenChamber Ctrl/Cmd single-key shortcuts', () => {
    const combo = (init: KeyboardEventInit): KeyboardEvent => new KeyboardEvent('keydown', init);
    expect(isModShortcut(combo({ key: 'f', ctrlKey: true }), 'f')).toBe(true);
    expect(isModShortcut(combo({ key: 'F', metaKey: true }), 'f')).toBe(true);
    expect(isModShortcut(combo({ key: 'f' }), 'f')).toBe(false);
    expect(isModShortcut(combo({ key: 'f', ctrlKey: true, shiftKey: true }), 'f')).toBe(false);
    expect(isModShortcut(combo({ key: 'f', ctrlKey: true, altKey: true }), 'f')).toBe(false);
    expect(isModShortcut(combo({ key: 'g', ctrlKey: true }), 'f')).toBe(false);
  });

  test('cycles focus within a detail container and skips hidden or disabled controls', () => {
    clearOverlays();
    const root = document.createElement('div');
    const enabled = document.createElement('button');
    const disabled = document.createElement('button');
    disabled.disabled = true;
    const hidden = document.createElement('button');
    hidden.className = 'oc-hidden';
    const input = document.createElement('input');
    root.append(enabled, disabled, hidden, input);
    document.body.append(root);
    expect(focusableElements(root).map((node) => node.tagName)).toEqual(['BUTTON', 'INPUT']);
    enabled.focus();
    expect(cycleFocus(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }), root)).toBe(true);
    expect(document.activeElement).toBe(input);
    root.remove();
  });

  test('router ignores events already handled by nested popups', () => {
    clearOverlays();
    dispose?.();
    const calls: string[] = [];
    dispose = installKeyboardRouter({ onEscape: () => { calls.push('detail'); return true; } });
    const unregister = pushOverlay({ id: 'dialog', onEscape: () => calls.push('dialog') });
    const nested = document.createElement('div');
    nested.addEventListener('keydown', (event) => event.preventDefault());
    const input = document.createElement('input');
    nested.append(input);
    document.body.append(nested);
    expect(key(input, { key: 'Escape' })).toBe(false);
    expect(calls).toEqual([]);
    unregister();
    nested.remove();
  });
});
