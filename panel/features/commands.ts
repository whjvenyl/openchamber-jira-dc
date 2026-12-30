// Command palette entries for the Jira panel. Building the list is kept pure
// with explicit callbacks so the palette UI and command definitions stay apart.

import type { GuestTrackerItem } from '@openchamber/sdk';
import type { EditMeta } from '../../src/shared/edit-contract.ts';

import { branchHintFor } from '../../background/helpers.ts';
import type { PaletteItem } from './palette.ts';
import { PRESET_DEFS } from '../model/index.ts';

export type PaletteCommandContext = {
  connected: boolean;
  quickActions: HTMLElement;
  detailScroll: HTMLElement;
  selected: GuestTrackerItem | null;
  inlineMetaKey: string | null;
  inlineMeta: EditMeta | null;
  pencilEntries: Array<{ field: string; button: HTMLButtonElement }>;
  currentFiltersActive: () => boolean;
  currentViewIsAlreadySaved: () => boolean;
  refreshIssues: () => void;
  openCreate: () => void;
  applyPreset: (id: string) => void;
  clearAllFilters: () => void;
  openSaveFilter: () => void;
  copyIssueLink: () => void;
  copyBranch: () => void;
  startWork: () => void;
  linkToChat: () => void;
  summarizeToChat: () => void;
  closeDetailPane: () => void;
  openUrl: (url: string) => void;
};

export const buildPaletteItems = (ctx: PaletteCommandContext): PaletteItem[] => {
  const {
    connected,
    quickActions,
    detailScroll,
    selected,
    inlineMetaKey,
    inlineMeta,
    pencilEntries,
    currentFiltersActive,
    currentViewIsAlreadySaved,
    refreshIssues,
    openCreate,
    applyPreset,
    clearAllFilters,
    openSaveFilter,
    copyIssueLink,
    copyBranch,
    startWork,
    summarizeToChat,
    closeDetailPane,
  } = ctx;
  const entries: PaletteItem[] = [];
  const push = (entry: PaletteItem): void => {
    entries.push(entry);
  };
  const iconButtons = Array.from(quickActions.querySelectorAll<HTMLButtonElement>('button'));
  if (connected) {
    const refreshButton = iconButtons.find((button) => (button.getAttribute('aria-label') ?? button.title).toLowerCase().includes('refresh'));
    push({
      id: 'refresh',
      label: 'Refresh issues',
      hint: 'Reload the list',
      group: 'Actions',
      run: () => refreshButton ? refreshButton.click() : refreshIssues(),
    });
    push({
      id: 'create-issue',
      label: 'Create issue',
      hint: 'New Jira issue',
      group: 'Actions',
      run: () => openCreate(),
    });
  }
  for (const preset of PRESET_DEFS) {
    push({
      id: `preset:${preset.id}`,
      label: preset.label,
      hint: 'Quick filter',
      group: 'Quick filters',
      run: () => void applyPreset(preset.id),
    });
  }
  if (currentFiltersActive()) {
    push({
      id: 'clear-filters',
      label: 'Clear filters',
      hint: 'Reset scope, state, people and search',
      group: 'Actions',
      run: () => clearAllFilters(),
    });
    if (!currentViewIsAlreadySaved()) {
      push({
        id: 'save-view',
        label: 'Save view',
        hint: 'Save the current filters',
        group: 'Actions',
        run: () => openSaveFilter(),
      });
    }
  }
  if (!selected) return entries;
  const item = selected;
  if (item.state?.name && connected) {
    push({
      id: 'change-state',
      label: 'Change state',
      hint: item.state.name,
      group: 'Issue',
      run: () => detailScroll.querySelector<HTMLButtonElement>('.oc-state-pill-button')?.click(),
    });
  }
  const meta = selected && inlineMetaKey === selected.identifier ? inlineMeta : null;
  const priorityLabel = meta?.priorityOptions.find((option) => option.id === meta.priority)?.name ?? '';
  const fieldEntries: Array<{ field: string; label: string; hint: string }> = [
    { field: 'summary', label: 'Edit title', hint: 'Summary' },
    { field: 'description', label: 'Edit description', hint: 'Markdown' },
    { field: 'priority', label: 'Edit priority', hint: priorityLabel },
    { field: 'assignee', label: 'Edit assignee', hint: meta?.assigneeLabel ?? '' },
    { field: 'labels', label: 'Edit labels', hint: meta?.labels ?? '' },
    { field: 'dueDate', label: 'Edit due date', hint: meta?.dueDate ?? '' },
    { field: 'components', label: 'Edit components', hint: '' },
    { field: 'fixVersions', label: 'Edit fix versions', hint: '' },
    { field: 'storyPoints', label: 'Edit story points', hint: meta?.storyPoints?.value ?? '' },
    ...((meta?.customFields ?? [])
      .filter((field) => field.editable)
      .map((field) => ({ field: `custom:${field.id}`, label: `Edit ${field.name}`, hint: field.kind }))),
  ];
  for (const entry of fieldEntries) {
    const pencil = pencilEntries.find((candidate) => candidate.field === entry.field && !candidate.button.classList.contains('oc-hidden'));
    if (!pencil || !connected) continue;
    push({
      id: `edit:${entry.field}`,
      label: entry.label,
      ...(entry.hint ? { hint: entry.hint } : {}),
      group: 'Issue',
      run: () => pencil.button.click(),
    });
  }
  if (connected) {
    push({
      id: 'comment',
      label: 'Add comment',
      hint: 'Write below the thread',
      group: 'Actions',
      run: () => {
        const textarea = detailScroll.querySelector<HTMLTextAreaElement>('.oc-comment-form textarea');
        if (!textarea) return;
        textarea.scrollIntoView?.({ block: 'nearest' });
        textarea.focus();
      },
    });
  }
  push({
    id: 'copy-link',
    label: 'Copy issue link',
    hint: item.identifier,
    group: 'Actions',
    run: () => void copyIssueLink(),
  });
  push({
    id: 'copy-branch',
    label: 'Copy branch name',
    hint: branchHintFor(item),
    group: 'Actions',
    run: () => void copyBranch(),
  });
  if (connected) {
    push({
      id: 'start-work',
      label: 'Start agent…',
      hint: 'Choose project and start an agent session',
      group: 'Actions',
      run: () => void startWork(),
    });
    push({
      id: 'link-chat',
      label: 'Link issue to chat',
      hint: 'Attach issue chip',
      group: 'Actions',
      run: () => ctx.linkToChat(),
    });
  }
  push({
    id: 'summarize',
    label: 'Add summary to chat',
    hint: 'Description + newest comments',
    group: 'Actions',
    run: () => void summarizeToChat(),
  });
  if (item.url) {
    push({
      id: 'open-jira',
      label: 'Open in Jira',
      hint: item.identifier,
      group: 'Actions',
      run: () => {
        if (item.url) void ctx.openUrl(item.url);
      },
    });
  }
  push({
    id: 'back',
    label: 'Back to issue list',
    hint: 'Escape',
    group: 'Navigation',
    run: () => closeDetailPane(),
  });
  return entries;
};

