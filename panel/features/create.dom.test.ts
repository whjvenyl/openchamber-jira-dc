import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { PanelClient } from '../client/api.ts';
import { createCreateController } from './create.ts';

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

const waitFor = async (check: () => boolean, label: string): Promise<void> => {
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`Timed out waiting for ${label}`);
};

const meta = (projectKey = 'ORBIT', issueTypeId = '1') => ({
  projects: [
    { key: 'ENG', name: 'Engineering' },
    { key: 'ORBIT', name: 'Orbit Platform' },
  ],
  projectKey,
  issueTypes: [{ id: '1', name: 'Task' }, { id: '2', name: 'Bug' }],
  issueTypeId,
  fields: [
    { id: 'summary', name: 'Summary', kind: 'text' as const, required: true, value: '', selected: [], options: [] },
    { id: 'description', name: 'Description', kind: 'textarea' as const, required: false, value: '', selected: [], options: [] },
    {
      id: 'customfield_10010', name: 'Customer tier', kind: 'select' as const, required: false,
      value: '', selected: [], options: [{ id: 'gold', name: 'Gold' }, { id: 'silver', name: 'Silver' }],
    },
  ],
});

describe('create issue controller', () => {
  test('loads create metadata, reloads fields for issue type changes and submits the form', async () => {
    const metaCalls: Array<Record<string, unknown>> = [];
    const created: Array<Record<string, unknown>> = [];
    const toasts: string[] = [];
    const completed: string[] = [];
    const api = {
      createMeta: async (input: { issueUrl: string; project?: string; issueType?: string }) => {
        metaCalls.push(input);
        return meta(input.project ?? 'ORBIT', input.issueType ?? '1');
      },
      create: async (input: { issueUrl: string; project: string; issueType: string; fields: Record<string, unknown> }) => {
        created.push(input);
        return { identifier: 'ORBIT-300', key: 'ORBIT-300', url: 'https://jira.example.com/browse/ORBIT-300' };
      },
    } as unknown as PanelClient;
    const controller = createCreateController({
      api,
      isConnected: () => true,
      getIssueUrl: () => 'https://jira.example.com/browse/ORBIT-210',
      getDefaultProject: () => 'ORBIT',
      toast: (options) => { toasts.push(options.message); },
      onCreated: (result) => { completed.push(result.identifier); },
    });
    controller.open();
    expect(controller.isOpen()).toBe(true);
    await waitFor(() => document.querySelector('.oc-create-dialog')?.textContent?.includes('Customer tier') ?? false, 'create fields');
    expect(metaCalls[0]).toEqual({ issueUrl: 'https://jira.example.com/browse/ORBIT-210', project: 'ORBIT' });

    const typeSelect = document.querySelector<HTMLSelectElement>('select[aria-label="Issue type"]')!;
    typeSelect.value = '2';
    typeSelect.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    await waitFor(() => metaCalls.length === 2 && metaCalls[1]?.issueType === '2', 'issue type metadata reload');
    expect(metaCalls[1]).toMatchObject({ project: 'ORBIT', issueType: '2' });

    const summary = document.querySelector<HTMLInputElement>('.oc-create-field input')!;
    summary.value = 'Create issue from the panel';
    summary.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    const tier = document.querySelector<HTMLSelectElement>('.oc-create-fields select')!;
    tier.value = 'silver';
    tier.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    const createButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-create-actions button'))
      .find((button) => button.textContent?.includes('Create issue'));
    expect(createButton).toBeTruthy();
    expect(createButton!.disabled).toBe(false);
    createButton!.click();
    await waitFor(() => created.length === 1, 'create request');
    expect(created[0]).toEqual({
      issueUrl: 'https://jira.example.com/browse/ORBIT-210',
      project: 'ORBIT',
      issueType: '2',
      fields: {
        summary: 'Create issue from the panel',
        customfield_10010: 'silver',
      },
    });
    await waitFor(() => completed.length === 1, 'created callback');
    expect(completed).toEqual(['ORBIT-300']);
    expect(toasts).toContain('Created ORBIT-300');
    expect(document.querySelector('.oc-create-dialog')).toBeNull();
    expect(controller.isOpen()).toBe(false);
  });

  test('keeps the dialog open and renders the service refusal', async () => {
    const api = {
      createMeta: async () => meta(),
      create: async () => { throw new Error('Jira rejected the new issue: Regions is required.'); },
    } as unknown as PanelClient;
    const controller = createCreateController({
      api,
      isConnected: () => true,
      getIssueUrl: () => 'https://jira.example.com/browse/ORBIT-210',
      getDefaultProject: () => 'ORBIT',
      toast: () => {},
      onCreated: () => {},
    });
    controller.open();
    await waitFor(() => document.querySelector('.oc-create-dialog')?.textContent?.includes('Summary') ?? false, 'create fields');
    const summary = document.querySelector<HTMLInputElement>('.oc-create-field input')!;
    summary.value = 'Needs regions';
    const createButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-create-actions button'))
      .find((button) => button.textContent?.includes('Create issue'))!;
    createButton.click();
    await waitFor(() => document.querySelector('.oc-create-dialog')?.textContent?.includes('Regions is required') ?? false, 'error line');
    expect(document.querySelector('.oc-create-dialog')).not.toBeNull();
    expect(controller.isOpen()).toBe(true);
    const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-create-actions button'))
      .find((button) => button.textContent?.includes('Cancel'))!;
    cancel.click();
    expect(controller.isOpen()).toBe(false);
  });

  test('provides people and label pickers, checkbox multi-select and client-side required validation', async () => {
    const peopleCalls: Array<Record<string, unknown>> = [];
    const labelCalls: Array<Record<string, unknown>> = [];
    const created: Array<Record<string, unknown>> = [];
    const api = {
      createMeta: async () => ({
        projects: [{ key: 'ORBIT', name: 'Orbit Platform' }],
        projectKey: 'ORBIT',
        issueTypes: [{ id: '1', name: 'Task' }],
        issueTypeId: '1',
        fields: [
          { id: 'summary', name: 'Summary', kind: 'text', required: true, value: '', selected: [], options: [] },
          { id: 'assignee', name: 'Assignee', kind: 'user', required: false, value: '', selected: [], options: [] },
          { id: 'labels', name: 'Labels', kind: 'text', required: false, value: '', selected: [], options: [] },
          {
            id: 'customfield_10011', name: 'Regions', kind: 'multiselect', required: true,
            value: '', selected: [], options: [{ id: 'eu', name: 'Europe' }, { id: 'na', name: 'North America' }],
          },
        ],
      }),
      people: async (input: Record<string, unknown>) => {
        peopleCalls.push(input);
        return { people: [{ username: 'mchen', name: 'Chen Maya' }, { username: 'arivera', name: 'Rivera Alex' }] };
      },
      labels: async (input: Record<string, unknown>) => {
        labelCalls.push(input);
        return { labels: ['Frontend', 'Backend'] };
      },
      create: async (input: Record<string, unknown>) => {
        created.push(input);
        return { identifier: 'ORBIT-301', key: 'ORBIT-301', url: 'https://jira.example.com/browse/ORBIT-301' };
      },
    } as unknown as PanelClient;
    const controller = createCreateController({
      api,
      isConnected: () => true,
      getIssueUrl: () => 'https://jira.example.com/browse/ORBIT-210',
      getDefaultProject: () => 'ORBIT',
      toast: () => {},
      onCreated: () => {},
    });
    controller.open();
    await waitFor(() => document.querySelector('.oc-create-dialog')?.textContent?.includes('Regions') ?? false, 'create fields');
    const dialog = document.querySelector('.oc-create-dialog')!;
    const createButton = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.oc-create-actions button'))
      .find((button) => button.textContent?.includes('Create issue'))!;

    createButton.click();
    await waitFor(() => dialog.textContent?.includes('Summary is required.') ?? false, 'client required error');
    expect(created).toEqual([]);

    const userInput = dialog.querySelector<HTMLInputElement>('.oc-create-user input')!;
    dialog.querySelector<HTMLButtonElement>('.oc-create-user .oc-create-pick')!.click();
    await waitFor(() => Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-choice-popup .oc-sdk-option'))
      .some((button) => button.textContent?.includes('Chen Maya')), 'people picker');
    const person = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-choice-popup .oc-sdk-option'))
      .find((button) => button.textContent?.includes('Chen Maya'))!;
    person.click();
    expect(userInput.value).toBe('mchen');

    const labelsTrigger = dialog.querySelector<HTMLButtonElement>('button[data-create-field="labels"]')!;
    labelsTrigger.click();
    await waitFor(() => Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-choice-popup .oc-sdk-option'))
      .some((button) => button.textContent?.includes('Frontend')), 'label picker');
    const frontend = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-choice-popup .oc-sdk-option'))
      .find((button) => button.textContent?.includes('Frontend'))!;
    frontend.click();
    const saveLabels = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-choice-popup .oc-choice-footer button'))
      .find((button) => button.textContent?.trim() === 'Save')!;
    saveLabels.click();
    expect(labelsTrigger.textContent).toBe('Frontend');

    const checkboxes = Array.from(dialog.querySelectorAll<HTMLInputElement>('.oc-create-checkboxes input[type="checkbox"]'));
    expect(checkboxes).toHaveLength(2);
    checkboxes[1]!.checked = true;
    const summaryInput = dialog.querySelector<HTMLInputElement>('.oc-create-fields input.oc-sdk-input')!;
    summaryInput.value = 'Hardened create flow';
    summaryInput.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    createButton.click();
    await waitFor(() => created.length === 1, 'create request');
    expect(peopleCalls[0]).toMatchObject({ issueUrl: 'https://jira.example.com/browse/ORBIT-210', project: 'ORBIT', query: '' });
    expect(labelCalls[0]).toMatchObject({ issueUrl: 'https://jira.example.com/browse/ORBIT-210', query: '' });
    expect(created[0]).toEqual({
      issueUrl: 'https://jira.example.com/browse/ORBIT-210',
      project: 'ORBIT',
      issueType: '1',
      fields: {
        summary: 'Hardened create flow',
        assignee: 'mchen',
        labels: ['Frontend'],
        customfield_10011: ['na'],
      },
    });
  });
});