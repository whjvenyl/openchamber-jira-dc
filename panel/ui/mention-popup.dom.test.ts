import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { computeMentionPopupPlacement, openMentionPopup } from './mention-popup.ts';

const window = new Window();

beforeAll(() => {
  const globalWindow = window as unknown as Window & typeof globalThis;
  Object.assign(globalThis, {
    window: globalWindow,
    document: window.document,
    Node: window.Node,
    HTMLElement: window.HTMLElement,
    HTMLButtonElement: window.HTMLButtonElement,
    Event: window.Event,
  });
});

afterAll(() => {
  window.close();
});

describe('comment mention popup', () => {
  test('renders people options, picks one and closes', () => {
    const textarea = document.createElement('textarea');
    document.body.append(textarea);
    const picked: string[] = [];
    let closed = 0;
    const popup = openMentionPopup({
      anchor: textarea,
      options: [
        { id: 'user:arivera', label: 'Rivera Alex', hint: 'arivera' },
        { id: 'user:arivera2', label: 'Rivera Alexandra', hint: 'arivera2' },
      ],
      activeIndex: 0,
      onPick: (option) => picked.push(option.id),
      onClose: () => { closed += 1; },
    });
    const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-mention-popup .oc-sdk-option'));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.dataset.active).toBe('true');
    expect(rows[0]?.textContent).toContain('Rivera Alex');
    rows[1]!.click();
    expect(picked).toEqual(['user:arivera2']);
    popup.close();
    expect(closed).toBe(1);
    expect(document.querySelector('.oc-mention-popup')).toBeNull();
    textarea.remove();
  });

  test('hover changes the active row without recreating the option nodes', () => {
    const textarea = document.createElement('textarea');
    document.body.append(textarea);
    const picked: string[] = [];
    const popup = openMentionPopup({
      anchor: textarea,
      options: [
        { id: 'user:arivera', label: 'Rivera Alex' },
        { id: 'user:mchen', label: 'Chen Maya' },
      ],
      activeIndex: 0,
      onPick: (option) => picked.push(option.id),
      onClose: () => {},
    });
    const before = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-mention-popup .oc-sdk-option'));
    before[1]!.dispatchEvent(new window.Event('pointerenter') as unknown as Event);
    const after = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-mention-popup .oc-sdk-option'));
    expect(after[0]).toBe(before[0]);
    expect(after[1]!.dataset.active).toBe('true');
    expect(after[0]!.dataset.active).toBe('false');
    after[1]!.click();
    expect(picked).toEqual(['user:mchen']);
    popup.close();
    textarea.remove();
  });

  test('closes on outside pointerdown and reports containment', () => {
    const textarea = document.createElement('textarea');
    document.body.append(textarea);
    let closed = 0;
    const popup = openMentionPopup({
      anchor: textarea,
      options: [{ id: 'user:arivera', label: 'Rivera Alex' }],
      activeIndex: 0,
      onPick: () => {},
      onClose: () => { closed += 1; },
    });
    const option = document.querySelector('.oc-sdk-option');
    expect(popup.contains(option)).toBe(true);
    expect(popup.contains(document.body)).toBe(false);
    document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }) as unknown as Event);
    expect(closed).toBe(1);
    expect(document.querySelector('.oc-mention-popup')).toBeNull();
    textarea.remove();
  });

  test('repositions when the anchor moves after opening', async () => {
    const textarea = document.createElement('textarea');
    document.body.append(textarea);
    let top = 200;
    Object.defineProperty(textarea, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 40, right: 120, top, bottom: top + 80, width: 80, height: 80, x: 40, y: top, toJSON: () => ({}) }),
    });
    const popup = openMentionPopup({
      anchor: textarea,
      options: [{ id: 'user:arivera', label: 'Rivera Alex' }],
      activeIndex: 0,
      onPick: () => {},
      onClose: () => {},
    });
    const node = document.querySelector<HTMLElement>('.oc-mention-popup')!;
    expect(Number.parseFloat(node.style.top)).toBe(196);
    top = 520;
    popup.update([{ id: 'user:arivera', label: 'Rivera Alex' }], 0);
    expect(Number.parseFloat(node.style.top)).toBe(516);
    top = 640;
    const extra = document.createElement('div');
    document.body.append(extra);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    expect(Number.parseFloat(node.style.top)).toBe(636);
    extra.remove();
    popup.close();
    textarea.remove();
  });

  test('prefers above the textarea and caps height inside the scroll viewport', () => {
    const above = computeMentionPopupPlacement({
      anchor: { left: 40, top: 500, right: 400, bottom: 580 },
      horizontalBounds: { left: 0, right: 448 },
      verticalBounds: { top: 20, bottom: 620 },
      viewportWidth: 600,
      viewportHeight: 700,
      width: 280,
      height: 180,
      maxHeight: 260,
    });
    expect(above).toEqual({ left: 40, top: 316, maxHeight: 260 });

    const tight = computeMentionPopupPlacement({
      anchor: { left: 40, top: 110, right: 400, bottom: 190 },
      horizontalBounds: { left: 0, right: 448 },
      verticalBounds: { top: 20, bottom: 220 },
      viewportWidth: 600,
      viewportHeight: 700,
      width: 280,
      height: 180,
      maxHeight: 260,
    });
    expect(tight).toEqual({ left: 40, top: 28, maxHeight: 78 });

    const below = computeMentionPopupPlacement({
      anchor: { left: 400, top: 40, right: 440, bottom: 120 },
      horizontalBounds: { left: 0, right: 448 },
      verticalBounds: { top: 20, bottom: 620 },
      viewportWidth: 600,
      viewportHeight: 700,
      width: 280,
      height: 180,
      maxHeight: 260,
    });
    expect(below.left).toBe(160);
    expect(below.top).toBe(124);
  });

  test('updates options and active row in place', () => {
    const textarea = document.createElement('textarea');
    document.body.append(textarea);
    const popup = openMentionPopup({
      anchor: textarea,
      options: [],
      activeIndex: 0,
      onPick: () => {},
      onClose: () => {},
    });
    expect(document.querySelector('.oc-mention-popup .oc-sdk-popup-empty')?.textContent).toBe('No people found');
    popup.update([{ id: 'user:mchen', label: 'Chen Maya', hint: 'mchen' }], 0);
    const row = document.querySelector<HTMLButtonElement>('.oc-mention-popup .oc-sdk-option');
    expect(row?.textContent).toContain('Chen Maya');
    expect(row?.dataset.active).toBe('true');
    popup.close();
    textarea.remove();
  });
});
