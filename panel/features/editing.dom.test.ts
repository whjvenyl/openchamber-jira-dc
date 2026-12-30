import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { GuestTrackerItem } from '@openchamber/sdk';
import type { EditMeta } from '../../src/shared/edit-contract.ts';

import type { PanelClient } from '../client/api.ts';
import type { PersonOption } from '../model/index.ts';
import { createEditingController } from './editing.ts';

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
    HTMLTextAreaElement: window.HTMLTextAreaElement,
    HTMLSelectElement: window.HTMLSelectElement,
    HTMLOptionElement: window.HTMLOptionElement,
    HTMLStyleElement: window.HTMLStyleElement,
    SVGElement: window.SVGElement,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
    FocusEvent: window.FocusEvent,
  });
});

afterAll(() => {
  window.close();
});

const item: GuestTrackerItem = {
  provider: 'ext-jira-datacenter',
  id: 'ORBIT-210',
  identifier: 'ORBIT-210',
  title: 'Design system',
  url: 'https://jira.example.com/browse/ORBIT-210',
  state: { id: '1', name: 'Open', category: 'todo' },
  assignee: { name: 'Rivera Alex', avatarUrl: null },
  description: 'Goal',
};

const meta = (overrides: Partial<EditMeta> = {}): EditMeta => ({
  identifier: 'ORBIT-210',
  summary: 'Design system',
  description: 'Goal',
  assignee: 'arivera',
  assigneeLabel: 'Rivera Alex',
  priority: '2',
  priorityOptions: [{ id: '2', name: 'High' }, { id: '3', name: 'Medium' }],
  labels: 'Frontend',
  dueDate: '',
  components: { selected: [], options: [] },
  fixVersions: { selected: [], options: [] },
  storyPoints: { label: 'Story Points', value: '8' },
  editable: {
    summary: true, description: true, assignee: true, priority: true,
    labels: true, dueDate: false, components: true, fixVersions: true, storyPoints: true,
  },
  customFields: [],
  ...overrides,
});

type SetupOptions = {
  meta?: EditMeta | Error;
  updateError?: Error;
  people?: Array<{ username: string; name: string }>;
  recentPeople?: Array<{ username: string; name: string }>;
};

const setup = (options: SetupOptions = {}) => {
  const updates: Array<Record<string, unknown>> = [];
  const toasts: Array<{ kind: string; message: string }> = [];
  const remembered: Array<{ username: string; name: string }> = [];
  const repaints: number[] = [];
  const updated: string[] = [];
  const peopleCatalog: PersonOption[] = (options.people ?? [
    { username: 'arivera', name: 'Rivera Alex' },
    { username: 'mchen', name: 'Chen Maya' },
    { username: 'pnovak', name: 'Nova Pat' },
  ]).map((person) => ({ id: `user:${person.username}`, label: person.name, hint: person.username }));
  const recentPeople = options.recentPeople ?? [{ username: 'mchen', name: 'Chen Maya' }];
  const api = {
    meta: async () => {
      if (options.meta instanceof Error) throw options.meta;
      return options.meta ?? meta();
    },
    update: async (_target: GuestTrackerItem, fields: Record<string, unknown>) => {
      updates.push(fields);
      if (options.updateError) throw options.updateError;
      return { identifier: 'ORBIT-210', updated: true as const };
    },
    me: async () => ({ user: { username: 'arivera', name: 'Rivera Alex' } }),
    people: async () => ({ people: [] }),
    labels: async () => ({ labels: [] }),
  } as unknown as PanelClient;
  const detailScroll = document.createElement('div');
  document.body.append(detailScroll);
  const controller = createEditingController({
    api,
    isConnected: () => true,
    getSelected: () => item,
    getItems: () => [item],
    getKnownIssueUrl: () => item.url,
    detailScroll,
    loadPeopleCatalog: async () => {},
    getPeopleCatalog: () => peopleCatalog,
    onPeopleFound: () => {},
    getPeopleProject: () => ({}),
    getRecentPeople: () => recentPeople,
    rememberPerson: (person) => { remembered.push(person); },
    toast: async (settings) => { toasts.push({ kind: settings.kind, message: settings.message }); },
    onRepaint: () => { repaints.push(1); },
    onUpdated: async (target) => { updated.push(target.identifier); },
    invalidatePreview: () => {},
  });
  return { controller, detailScroll, updates, toasts, remembered, repaints, updated };
};

const pencil = (): HTMLButtonElement => {
  const button = document.createElement('button');
  button.className = 'oc-field-pencil';
  document.body.append(button);
  return button;
};

describe('inline editing controller', () => {
  test('shows pencils only for fields Jira editmeta marks editable', async () => {
    const { controller } = setup();
    const summaryButton = pencil();
    const dueButton = pencil();
    controller.beginPencils();
    controller.registerPencil('summary', summaryButton);
    controller.registerPencil('dueDate', dueButton);
    await controller.ensureEditMeta(item);
    expect(summaryButton.classList.contains('oc-hidden')).toBe(false);
    expect(dueButton.classList.contains('oc-hidden')).toBe(true);
  });

  test('hides pencils when editmeta cannot be loaded', async () => {
    const { controller } = setup({ meta: new Error('Token missing') });
    const summaryButton = pencil();
    controller.beginPencils();
    controller.registerPencil('summary', summaryButton);
    await controller.ensureEditMeta(item);
    expect(summaryButton.classList.contains('oc-hidden')).toBe(true);
  });

  test('refuses a field the issue editmeta marks read-only', async () => {
    const { controller, toasts } = setup();
    await controller.openInlineEdit(item, 'dueDate');
    expect(controller.inlineEdit).toBeNull();
    expect(toasts.at(-1)).toEqual({ kind: 'error', message: 'Due date is not editable for this issue.' });
  });

  test('keeps the editor state and surfaces Jira refusal when saving fails', async () => {
    const { controller, detailScroll, updates } = setup({ updateError: new Error('Jira rejected the edit: summary too long') });
    await controller.openInlineEdit(item, 'summary');
    const editor = controller.renderInlineFieldEditor('summary', controller.inlineEdit!);
    detailScroll.append(editor);
    const input = editor.querySelector<HTMLInputElement>('input')!;
    input.value = 'A very long summary';
    input.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    await controller.saveInlineEdit();
    expect(updates).toEqual([{ summary: 'A very long summary' }]);
    expect(controller.inlineEdit?.value).toBe('A very long summary');
    const failed = controller.renderInlineFieldEditor('summary', controller.inlineEdit!);
    expect(failed.querySelector('.oc-inline-error')?.textContent).toBe('Jira rejected the edit: summary too long');
  });

  test('groups the assignee picker as Pinned, Recently used and People and saves the choice', async () => {
    const { controller, remembered, updates, updated } = setup();
    const anchor = document.createElement('button');
    document.body.append(anchor);
    await controller.openPopoverField(item, 'assignee', anchor);
    await Promise.resolve();
    const popup = document.querySelector<HTMLElement>('.oc-choice-popup');
    expect(popup).not.toBeNull();
    const labels = Array.from(popup!.querySelectorAll('.oc-sdk-option')).map((node) => ({
      text: node.textContent ?? '',
      disabled: (node as HTMLButtonElement).disabled,
      selected: node.getAttribute('aria-selected'),
    }));
    const groupLabels = labels.filter((entry) => entry.disabled).map((entry) => entry.text);
    expect(groupLabels).toEqual(['Pinned', 'Recently used', 'People']);
    const enabled = labels.filter((entry) => !entry.disabled).map((entry) => entry.text);
    expect(enabled[0]).toContain('Assigned to me');
    expect(enabled[1]).toContain('Unassigned');
    expect(enabled[2]).toContain('Chen Maya');
    expect(enabled[3]).toContain('Nova Pat');
    expect(labels.find((entry) => entry.text.includes('Assigned to me'))?.selected).toBe('true');

    const nova = Array.from(popup!.querySelectorAll<HTMLButtonElement>('.oc-sdk-option'))
      .find((button) => button.textContent?.includes('Nova Pat'));
    nova!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(updates).toEqual([{ assignee: 'pnovak' }]);
    expect(remembered).toEqual([{ username: 'pnovak', name: 'Nova Pat' }]);
    expect(updated).toEqual(['ORBIT-210']);
  });

  test('renders and saves a generic custom field from editmeta', async () => {
    const { controller, detailScroll, updates, updated, toasts } = setup({
      meta: meta({
        customFields: [{
          id: 'customfield_10010',
          name: 'Customer tier',
          kind: 'select',
          required: false,
          value: 'gold',
          selected: [],
          options: [{ id: 'gold', name: 'Gold' }, { id: 'silver', name: 'Silver' }],
          editable: true,
        }],
      }),
    });
    await controller.openInlineEdit(item, 'custom:customfield_10010');
    expect(controller.inlineEdit?.field).toBe('custom:customfield_10010');
    const editor = controller.renderInlineFieldEditor('custom:customfield_10010', controller.inlineEdit!);
    detailScroll.append(editor);
    const select = editor.querySelector<HTMLSelectElement>('select')!;
    expect(select.value).toBe('gold');
    select.value = 'silver';
    select.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    await controller.saveInlineEdit();
    expect(updates).toEqual([{ customFields: { customfield_10010: 'silver' } }]);
    expect(updated).toEqual(['ORBIT-210']);
    expect(toasts.at(-1)).toEqual({ kind: 'success', message: 'Updated customer tier' });
  });

  test('renders a textarea custom field editor without repeating its section heading', async () => {
    const { controller, detailScroll } = setup({
      meta: meta({
        customFields: [{
          id: 'customfield_10020',
          name: 'Acceptance criteria',
          kind: 'textarea',
          required: false,
          value: '- Criterion one',
          selected: [],
          options: [],
          editable: true,
        }],
      }),
    });
    await controller.openInlineEdit(item, 'custom:customfield_10020');
    expect(controller.inlineEdit?.field).toBe('custom:customfield_10020');
    const editor = controller.renderInlineFieldEditor('custom:customfield_10020', controller.inlineEdit!);
    detailScroll.append(editor);
    const caption = editor.querySelector<HTMLElement>('.oc-sdk-field-label');
    expect(caption?.textContent).toBe('');
    expect(caption?.hidden).toBe(true);
    const area = editor.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(area.value).toBe('- Criterion one');
    expect(area.placeholder).toBe('Write in Markdown');
  });

  test('renders the description editor without repeating its section heading', async () => {
    const { controller, detailScroll } = setup();
    await controller.openInlineEdit(item, 'description');
    const editor = controller.renderInlineFieldEditor('description', controller.inlineEdit!);
    detailScroll.append(editor);
    const caption = editor.querySelector<HTMLElement>('.oc-sdk-field-label');
    expect(caption?.textContent).toBe('');
    expect(caption?.hidden).toBe(true);
    const area = editor.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(area.value).toBe('Goal');
    expect(area.placeholder).toBe('Write in Markdown');
  });
});