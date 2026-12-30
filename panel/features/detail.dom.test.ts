import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { EditMeta } from '../../src/shared/edit-contract.ts';
import type { GuestTrackerItem } from '@openchamber/sdk';

import type { PanelClient } from '../client/api.ts';
import type { AttachmentController } from './attachments.ts';
import type { CommentsController } from './comments.ts';
import { createDetailDisclosureController, renderIssueDetail } from './detail.ts';
import { createEditingController, type EditingController } from './editing.ts';
import type { LinksController } from './links.ts';
import type { TransitionsController } from './transitions.ts';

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

const longDescription = Array.from({ length: 14 }, (_, index) => `## Section ${index + 1}\n\nDetails for section ${index + 1} with enough markdown text to make a long description.`).join('\n\n');

const item: GuestTrackerItem = {
  provider: 'ext-jira-datacenter',
  id: 'PROJ-1',
  identifier: 'PROJ-1',
  title: 'Foundation epic',
  url: 'https://jira.example.com/browse/PROJ-1',
  state: { id: '1', name: 'Open', category: 'todo' },
  assignee: { name: 'Rivera Alex', avatarUrl: null },
  container: { id: 'PROJ', key: 'PROJ', name: 'Project One', kind: 'project' },
  description: longDescription,
  fields: [
    { id: 'issue-type', label: 'Type', value: 'Epic' },
    { id: 'story-points', label: 'Story points', value: '20' },
    { id: 'reporter', label: 'Reporter', value: 'Chen Maya' },
    { id: 'sprint', label: 'Sprint', value: 'Sprint 4' },
  ],
  updatedAt: new Date().toISOString(),
};

const meta: EditMeta = {
  identifier: 'PROJ-1',
  summary: 'Foundation epic',
  description: longDescription,
  assignee: 'arivera',
  assigneeLabel: 'Rivera Alex',
  priority: '',
  priorityOptions: [],
  labels: '',
  dueDate: '',
  components: { selected: [], options: [] },
  fixVersions: { selected: [], options: [] },
  storyPoints: { label: 'Story points', value: '20' },
  editable: {
    summary: true, description: true, assignee: true, priority: false,
    labels: false, dueDate: false, components: false, fixVersions: false, storyPoints: true,
  },
  customFields: [
    {
      id: 'customfield_1', name: 'Acceptance criteria', kind: 'textarea', required: false,
      value: `## Acceptance criteria\n\n${Array.from({ length: 12 }, (_, index) => `- Criterion ${index + 1} with enough detail to fill the rendered field section.`).join('\n')}`,
      selected: [], options: [], editable: true,
    },
    {
      id: 'customfield_2', name: 'Customer tier', kind: 'select', required: false,
      value: 'gold', selected: [], options: [{ id: 'gold', name: 'Gold' }], editable: true,
    },
    {
      id: 'customfield_3', name: 'Target end', kind: 'date', required: false,
      value: '2027-02-09', selected: [], options: [], editable: true,
    },
    {
      id: 'customfield_4', name: 'Account', kind: 'text', required: false,
      value: '', selected: [], options: [], editable: true,
    },
    {
      id: 'customfield_5', name: 'PSP Element', kind: 'text', required: false,
      value: '', selected: [], options: [], editable: true,
    },
    {
      id: 'customfield_6', name: 'Requirement status', kind: 'select', required: false,
      value: '', selected: [], options: [], editable: true,
    },
    {
      id: 'customfield_7', name: 'Long plain note', kind: 'text', required: false,
      value: 'Long plain note value. '.repeat(12), selected: [], options: [], editable: true,
    },
    {
      id: 'customfield_8', name: 'Definition of done', kind: 'textarea', required: false,
      value: '', selected: [], options: [], editable: true,
    },
  ],
};

describe('issue detail progressive disclosure', () => {
  test('collapses extra fields, long custom values, long descriptions and resets per issue', async () => {
    const detailPane = document.createElement('div');
    const listPane = document.createElement('div');
    const detailScroll = document.createElement('div');
    const detailFooter = document.createElement('div');
    document.body.append(detailPane, listPane, detailScroll, detailFooter);
    const api = {
      meta: async () => meta,
      update: async () => ({ identifier: 'PROJ-1', updated: true as const }),
      me: async () => ({ user: { username: 'arivera', name: 'Rivera Alex' } }),
      people: async () => ({ people: [] }),
      labels: async () => ({ labels: [] }),
    } as unknown as PanelClient;
    const editing = createEditingController({
      api,
      isConnected: () => true,
      getSelected: () => item,
      getItems: () => [item],
      getKnownIssueUrl: () => item.url,
      detailScroll,
      loadPeopleCatalog: async () => {},
      getPeopleCatalog: () => [],
      onPeopleFound: () => {},
      getPeopleProject: () => ({}),
      getRecentPeople: () => [],
      rememberPerson: () => {},
      toast: () => {},
      onRepaint: () => {},
      onUpdated: async () => {},
      invalidatePreview: () => {},
    });
    await editing.ensureEditMeta(item);
    const disclosure = createDetailDisclosureController();
    const comments = {
      renderSection: () => { const node = document.createElement('div'); node.className = 'comments-stub'; return node; },
      closeMentionMenu: () => {},
      reset: () => {},
    } as unknown as CommentsController;
    const attachments = { begin: () => 1, load: async () => {} } as unknown as AttachmentController;
    const links = { load: async () => {} } as unknown as LinksController;
    const transitions = { open: async () => {} } as unknown as TransitionsController;

    const paint = (): void => {
      renderIssueDetail({
        selected: item,
        connected: true,
        editing,
        comments,
        transitions,
        attachments,
        links,
        disclosure,
        detailPane,
        listPane,
        detailScroll,
        detailFooter,
        resolveMentionPerson: (username) => ({ username, name: username, avatarUrl: null }),
        openUrl: () => {},
        onBack: () => {},
        onSelect: () => {},
        onRefresh: () => {},
        onRepaint: paint,
        onCopyIssueLink: () => {},
        onCopyBranch: () => {},
        onStartWork: () => {},
        onLinkChat: () => {},
        onSummarize: () => {},
      });
    };
    paint();

    const rowLabels = (): string[] => Array.from(detailScroll.querySelectorAll('.oc-detail-rows dt')).map((node) => node.textContent ?? '');
    const labels = rowLabels();
    expect(labels).toContain('Assignee');
    expect(labels).toContain('Project');
    expect(labels).toContain('Priority');
    expect(labels).toContain('Type');
    expect(labels).toContain('Story points');
    expect(labels).toContain('Due date');
    expect(labels).toContain('Updated');
    expect(labels).not.toContain('Reporter');
    expect(labels).not.toContain('Sprint');
    expect(labels).not.toContain('Acceptance criteria');
    expect(labels).not.toContain('Definition of done');
    expect(labels).toContain('Customer tier');
    expect(labels).toContain('Target end');
    expect(labels).toContain('Long plain note');
    expect(labels).not.toContain('Account');
    expect(labels).not.toContain('PSP Element');
    expect(labels).not.toContain('Requirement status');
    expect(detailScroll.querySelector('.oc-detail-toggle')?.textContent).toBe('Show 5 more fields');
    expect(detailScroll.querySelector('.oc-detail-toggle')?.getAttribute('aria-expanded')).toBe('false');
    expect(detailScroll.querySelector('.oc-detail-meta > .oc-detail-rows')).not.toBeNull();
    expect(detailScroll.querySelector('.oc-detail-meta > .oc-detail-more > .oc-detail-toggle')).not.toBeNull();
    const longValueLine = detailScroll.querySelector('.oc-meta-value-line');
    expect(longValueLine?.querySelector('.oc-meta-value-text')).not.toBeNull();
    expect(longValueLine?.querySelector('.oc-field-pencil')).not.toBeNull();
    expect(detailScroll.querySelector('.oc-meta-long-actions .oc-field-pencil')).toBeNull();

    const descriptionSection = detailScroll.querySelector('.oc-detail-description-section');
    expect(descriptionSection?.querySelector('.oc-detail-section-title')?.textContent).toBe('Description');
    expect(descriptionSection?.querySelector('.oc-detail-section-head button[title="Edit description"]')).toBeTruthy();
    expect(detailScroll.querySelector('.oc-description')?.classList.contains('oc-clamped')).toBe(true);
    expect(detailScroll.querySelector('.oc-description-toggle')?.textContent).toBe('Expand');
    expect(detailScroll.querySelector('.oc-value-toggle')?.textContent).toBe('Expand');
    expect(detailScroll.querySelector('.oc-description-toggle')?.classList.contains('oc-disclosure')).toBe(true);
    expect(detailScroll.querySelector('.oc-description-toggle .oc-disclosure-icon')).not.toBeNull();
    expect(detailScroll.querySelector('.oc-meta-value-text')?.classList.contains('oc-clamped')).toBe(true);
    const richSections = Array.from(detailScroll.querySelectorAll('.oc-detail-rich-field'));
    expect(richSections.map((node) => node.querySelector('.oc-detail-section-title')?.textContent)).toEqual(['Acceptance criteria', 'Definition of done']);
    const emptyRichSection = richSections[1]!;
    expect(emptyRichSection.querySelector('.oc-muted')?.textContent).toBe('None');
    expect(emptyRichSection.querySelector('.oc-md')).toBeNull();
    expect(emptyRichSection.querySelector('button[title="Edit definition of done"]')).toBeTruthy();
    const richSection = richSections[0]!;
    expect(richSection.querySelector('.oc-detail-section-title')?.textContent).toBe('Acceptance criteria');
    expect(richSection?.querySelector('.oc-md h4')?.textContent).toBe('Acceptance criteria');
    expect(richSection?.querySelector('.oc-md ul li')?.textContent).toContain('Criterion 1');
    expect(richSection?.querySelector('.oc-field-toggle')?.textContent).toBe('Expand');
    expect(richSection?.querySelector('.oc-description')?.classList.contains('oc-clamped')).toBe(true);
    expect(richSection?.querySelector('button[title="Edit acceptance criteria"]')).toBeTruthy();

    detailScroll.querySelector<HTMLButtonElement>('.oc-detail-toggle')!.click();
    expect(rowLabels()).toContain('Reporter');
    expect(rowLabels()).toContain('Sprint');
    expect(rowLabels()).toContain('Account');
    expect(rowLabels()).toContain('PSP Element');
    expect(rowLabels()).toContain('Requirement status');
    expect(detailScroll.querySelector('.oc-detail-toggle')?.textContent).toBe('Show fewer fields');
    expect(detailScroll.querySelector('.oc-detail-toggle')?.getAttribute('aria-expanded')).toBe('true');

    detailScroll.querySelector<HTMLButtonElement>('.oc-description-toggle')!.click();
    expect(detailScroll.querySelector('.oc-description')?.classList.contains('oc-clamped')).toBe(false);
    expect(detailScroll.querySelector('.oc-description-toggle')?.textContent).toBe('Collapse');
    expect(detailScroll.querySelector('.oc-description-toggle')?.getAttribute('aria-expanded')).toBe('true');

    detailScroll.querySelector<HTMLButtonElement>('.oc-value-toggle')!.click();
    expect(detailScroll.querySelector('.oc-meta-value-text')?.classList.contains('oc-clamped')).toBe(false);
    expect(detailScroll.querySelector('.oc-value-toggle')?.textContent).toBe('Collapse');

    detailScroll.querySelector<HTMLButtonElement>('.oc-field-toggle')!.click();
    const expandedRichSection = detailScroll.querySelector('.oc-detail-rich-field');
    expect(expandedRichSection?.querySelector('.oc-description')?.classList.contains('oc-clamped')).toBe(false);
    expect(detailScroll.querySelector('.oc-field-toggle')?.textContent).toBe('Collapse');

    disclosure.reset();
    paint();
    expect(detailScroll.querySelector('.oc-description')?.classList.contains('oc-clamped')).toBe(true);
    expect(detailScroll.querySelector('.oc-detail-toggle')?.textContent).toBe('Show 5 more fields');
  });

  test('groups chat actions in an Add to chat menu and disposes it on repaint', () => {
    const detailPane = document.createElement('div');
    const listPane = document.createElement('div');
    const detailScroll = document.createElement('div');
    const detailFooter = document.createElement('div');
    document.body.append(detailPane, listPane, detailScroll, detailFooter);
    const calls: string[] = [];
    const editing = {
      inlineEdit: null,
      inlineMetaKey: null,
      inlineMeta: null,
      beginPencils: () => {},
      registerPencil: () => {},
      renderInlineFieldEditor: () => document.createElement('div'),
      syncPencilVisibility: () => {},
      ensureEditMeta: async () => {},
      openInlineEdit: async () => {},
      openPopoverField: async () => {},
    } as unknown as EditingController;
    const comments = {
      renderSection: () => document.createElement('div'),
      closeMentionMenu: () => {},
      reset: () => {},
    } as unknown as CommentsController;
    const attachments = { begin: () => 1, load: async () => {} } as unknown as AttachmentController;
    const links = { load: async () => {} } as unknown as LinksController;
    const transitions = { open: async () => {} } as unknown as TransitionsController;
    const paint = (): void => {
      renderIssueDetail({
        selected: item,
        connected: true,
        editing,
        comments,
        transitions,
        attachments,
        links,
        disclosure: createDetailDisclosureController(),
        detailPane,
        listPane,
        detailScroll,
        detailFooter,
        resolveMentionPerson: (username) => ({ username, name: username, avatarUrl: null }),
        openUrl: () => {},
        onBack: () => {},
        onSelect: () => {},
        onRefresh: () => {},
        onRepaint: paint,
        onCopyIssueLink: () => {},
        onCopyBranch: () => {},
        onStartWork: () => {},
        onLinkChat: () => calls.push('link'),
        onSummarize: () => calls.push('summary'),
      });
    };
    paint();
    const directButtons = Array.from(detailFooter.children).filter((node) => node.classList.contains('oc-sdk-btn'));
    expect(directButtons).toHaveLength(1);
    expect(detailFooter.querySelector('.oc-detail-chat-menu .oc-sdk-btn')?.textContent).toContain('Add to chat');
    expect(detailFooter.textContent).not.toContain('Summarize');
    const trigger = detailFooter.querySelector<HTMLButtonElement>('.oc-detail-chat-menu .oc-sdk-menu > button')!;
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.click();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-sdk-popup[role="menu"] .oc-sdk-option'));
    expect(items.map((node) => node.textContent)).toEqual(['Link issue to chat', 'Add summary to chat']);
    items[1]!.click();
    expect(calls).toEqual(['summary']);
    expect(document.querySelector('.oc-sdk-popup[role="menu"]')).toBeNull();
    trigger.click();
    const reopened = Array.from(document.querySelectorAll<HTMLButtonElement>('.oc-sdk-popup[role="menu"] .oc-sdk-option'));
    reopened[0]!.click();
    expect(calls).toEqual(['summary', 'link']);
    trigger.click();
    expect(document.querySelector('.oc-sdk-popup[role="menu"]')).not.toBeNull();
    paint();
    expect(document.querySelector('.oc-sdk-popup[role="menu"]')).toBeNull();
    detailPane.remove();
    listPane.remove();
    detailScroll.remove();
    detailFooter.remove();
  });
});
