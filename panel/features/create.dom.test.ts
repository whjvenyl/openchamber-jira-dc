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
});
