import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { openChoicePopover, type ChoiceOption } from './choice-popover.ts';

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
  });
});

afterAll(() => {
  window.close();
});

const anchor = (): HTMLButtonElement => {
  const button = document.createElement('button');
  button.textContent = 'Edit';
  document.body.append(button);
  return button;
};

const popup = (): HTMLElement => {
  const node = document.querySelector<HTMLElement>('.oc-choice-popup');
  expect(node).toBeTruthy();
  return node!;
};

const type = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
};

describe('anchored choice popover', () => {
  test('single-select searches tokens, picks an option and closes', () => {
    const button = anchor();
    const picked: string[] = [];
    openChoicePopover({
      anchor: button,
      placeholder: 'Search people',
      options: [
        { id: 'user:arivera', label: 'Rivera Alex', hint: 'arivera', selected: true },
        { id: 'user:mchen', label: 'Chen Maya', hint: 'mchen' },
      ],
      onPick: (option) => picked.push(option.id),
    });
    const input = popup().querySelector<HTMLInputElement>('input')!;
    expect(popup().querySelectorAll('.oc-sdk-option')).toHaveLength(2);
    type(input, 'alex riv');
    const options = popup().querySelectorAll<HTMLButtonElement>('.oc-sdk-option');
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain('Rivera Alex');
    options[0]!.click();
    expect(picked).toEqual(['user:arivera']);
    expect(document.querySelector('.oc-choice-popup')).toBeNull();
    button.remove();
  });

  test('multi-select toggles labels, creates a new label and saves selected ids', async () => {
    const button = anchor();
    let saved: string[] = [];
    const options: ChoiceOption[] = [
      { id: 'Frontend', label: 'Frontend', selected: true },
      { id: 'Backend', label: 'Backend' },
    ];
    openChoicePopover({
      anchor: button,
      placeholder: 'Search labels',
      multi: true,
      allowCreate: true,
      options,
      onSave: async (ids) => { saved = ids; },
    });
    const input = popup().querySelector<HTMLInputElement>('input')!;
    const backend = Array.from(popup().querySelectorAll<HTMLButtonElement>('.oc-sdk-option'))
      .find((node) => node.textContent?.includes('Backend'));
    backend!.click();
    type(input, 'design');
    const create = popup().querySelector<HTMLButtonElement>('.oc-choice-create');
    expect(create?.textContent).toContain('Create “design”');
    create!.click();
    const save = Array.from(popup().querySelectorAll<HTMLButtonElement>('.oc-sdk-btn'))
      .find((node) => node.textContent === 'Save');
    save!.click();
    await Promise.resolve();
    expect(saved.sort()).toEqual(['Backend', 'Frontend', 'design']);
    expect(document.querySelector('.oc-choice-popup')).toBeNull();
    button.remove();
  });

  test('supports keyboard navigation and closes on Escape or outside pointerdown', () => {
    const button = anchor();
    const picked: string[] = [];
    openChoicePopover({
      anchor: button,
      placeholder: 'Search people',
      options: [
        { id: 'user:arivera', label: 'Rivera Alex', hint: 'arivera' },
        { id: 'user:mchen', label: 'Chen Maya', hint: 'mchen' },
      ],
      onPick: (option) => picked.push(option.id),
    });
    const input = popup().querySelector<HTMLInputElement>('input')!;
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }) as unknown as Event);
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) as unknown as Event);
    expect(picked).toEqual(['user:mchen']);
    expect(document.querySelector('.oc-choice-popup')).toBeNull();

    openChoicePopover({
      anchor: button,
      placeholder: 'Search people',
      options: [{ id: 'user:arivera', label: 'Rivera Alex' }],
      onPick: () => {},
    });
    const reopened = popup().querySelector<HTMLInputElement>('input')!;
    reopened.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }) as unknown as Event);
    expect(document.querySelector('.oc-choice-popup')).toBeNull();

    openChoicePopover({
      anchor: button,
      placeholder: 'Search people',
      options: [{ id: 'user:arivera', label: 'Rivera Alex' }],
      onPick: () => {},
    });
    document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }) as unknown as Event);
    expect(document.querySelector('.oc-choice-popup')).toBeNull();
    button.remove();
  });

  test('renders the state menu variant with icons and no search for short lists', () => {
    const button = anchor();
    const picked: string[] = [];
    openChoicePopover({
      anchor: button,
      variant: 'state',
      searchable: false,
      options: [
        { id: '31', label: 'In Progress', hint: 'Start Progress', category: 'in-progress' },
        { id: '41', label: 'Closed', category: 'done' },
      ],
      renderIcon: (option) => {
        const span = document.createElement('span');
        span.textContent = option.category === 'done' ? '✓' : '◐';
        return span;
      },
      onPick: (option) => picked.push(option.id),
    });
    const node = popup();
    expect(node.dataset.variant).toBe('state');
    expect(node.querySelector('input')).toBeNull();
    expect(node.querySelector('.oc-choice-icon')?.textContent).toBe('◐');
    const options = node.querySelectorAll<HTMLButtonElement>('.oc-sdk-option');
    expect(options).toHaveLength(2);
    expect(options[0]?.getAttribute('role')).toBe('menuitem');
    expect(options[0]?.textContent).toBe('◐In ProgressStart Progress');
    expect(options[0]?.querySelector('.oc-choice-icon')?.textContent).toBe('◐');
    expect(options[1]?.querySelector('.oc-choice-check')).toBeNull();
    const menu = node.querySelector<HTMLElement>('.oc-choice-list')!;
    menu.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }) as unknown as Event);
    menu.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) as unknown as Event);
    expect(picked).toEqual(['41']);
    expect(document.querySelector('.oc-choice-popup')).toBeNull();
    button.remove();
  });

  test('keeps a multi picker open and shows the error when Save fails', async () => {
    const button = anchor();
    let attempts = 0;
    openChoicePopover({
      anchor: button,
      placeholder: 'Search labels',
      multi: true,
      options: [{ id: 'Frontend', label: 'Frontend', selected: true }],
      onSave: async () => {
        attempts += 1;
        throw new Error('Jira refused the update');
      },
    });
    const save = Array.from(popup().querySelectorAll<HTMLButtonElement>('.oc-sdk-btn'))
      .find((node) => node.textContent === 'Save');
    save!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(attempts).toBe(1);
    expect(document.querySelector('.oc-choice-popup')).not.toBeNull();
    expect(popup().querySelector('.oc-choice-error')?.textContent).toBe('Jira refused the update');
    expect(save!.disabled).toBe(false);
    const cancel = Array.from(popup().querySelectorAll<HTMLButtonElement>('.oc-sdk-btn'))
      .find((node) => node.textContent === 'Cancel');
    cancel!.click();
    expect(document.querySelector('.oc-choice-popup')).toBeNull();
    button.remove();
  });

  test('merges remote results into an open popover', async () => {
    const button = anchor();
    openChoicePopover({
      anchor: button,
      placeholder: 'Search people',
      options: [{ id: 'me', label: 'Unassigned' }],
      remoteSearch: async () => [{ id: 'user:x2', label: 'X Two', hint: 'x2' }],
    });
    const input = popup().querySelector<HTMLInputElement>('input')!;
    type(input, 'x2');
    await new Promise((resolve) => setTimeout(resolve, 220));
    const labels = Array.from(popup().querySelectorAll('.oc-sdk-option-label')).map((node) => node.textContent);
    expect(labels).toEqual(['X Two']);
    button.remove();
  });
});
