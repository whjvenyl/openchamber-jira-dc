// Jira rail panel: quick access to issues assigned to you or found by key /
// search beside the chat, mirroring OpenChamber's native tracker patterns with
// the SDK UI kit and host tokens. Reads through host.tracker so the credential
// never reaches the frame.

import {
  connectHost,
  type GuestTrackerItem,
  type GuestTrackerItemSummary,
  type HostReadyContext,
} from '@openchamber/sdk';
import {
  applyHostReady,
  mountButton,
  mountEmpty,
  mountSearchField,
  mountSelect,
  mountSpinner,
  mountTextField,
} from '@openchamber/sdk/ui';

import type { EditMeta } from '../src/shared/edit-contract.ts';

import { branchHintFor, detectKeys, summarizeForChat } from '../background/helpers.ts';
import {
  createPreviewCache,
  dedupeRecent,
  ageOf,
  applyCommentMentions,
  childrenProgress,
  insertMentionToken,
  mentionQueryAtCaret,
  commentsCountLabel,
  detailMetaRows,
  groupSelectOptions,
  hasActivePanelFilters,
  issueKeyFromInput,
  isProjectScope,
  MAX_SAVED_FILTERS,
  mergePersonOptions,
  mergeProjectOptions,
  parseRecentPeople,
  parseSavedQuickFilters,
  personOptionsFrom,
  presetMatchesSnapshot,
  quickFilterMatchesSnapshot,
  projectOptionsFrom,
  scopeOptionsFrom,
  recentPeopleKey,
  removeSavedQuickFilter,
  rememberRecentPerson,
  savedFiltersKey,
  upsertSavedQuickFilter,
  type PersonOption,
  type ProjectOption,
  type RecentPerson,
  type SavedQuickFilter,
  type SavedQuickFilterPerson,
  stateLook,
  PEOPLE_OPTIONS,
  PRESET_DEFS,
  presetToFilters,
  recentKey,
  shouldStoreRecent,
  stateOptionsOf,
} from './view.ts';
import { previewJql } from './jql-assist.ts';
import { openChoicePopover, type ChoiceOption } from './choice-popover.ts';
import { openMentionPopup, type MentionOption, type MentionPopupHandle } from './mention-popup.ts';
import { decorateMentionLinks, type MentionPerson } from './mention-chip.ts';
import { mountGroupedSelect, type GroupedSelectOption } from './select.ts';
import { renderMarkdown } from './markdown.ts';
import { installPanelStyle } from './styles.ts';
import { createPanelClient } from './client.ts';
import { createAttachmentController } from './attachments.ts';
import { openCommandPalette, type PaletteItem } from './palette.ts';
import { isTypingTarget } from './keyboard.ts';
import {
  el,
  svgNode,
  stateGlyphSvg,
  statePill,
  avatarNode,
  personNode,
  relatedButton,
  iconButton,
  COPY_ICON,
  EXTERNAL_ICON,
  REFRESH_ICON,
  PENCIL_ICON,
  CHEVRON_DOWN_ICON,
} from './dom.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');

const api = createPanelClient(host);
const attachments = createAttachmentController(api, host);

const previewCache = createPreviewCache((id) => host.tracker.get(id), 60_000);

let ready = false;
let connected = false;
let accountName: string | null = null;
let stateFilter = 'open';
let peopleFilter = 'me';
let search = '';
let query: string | null = null;
let items: GuestTrackerItemSummary[] = [];
let cursor: string | null = null;
let hasMore = false;
let loading = false;
let selected: GuestTrackerItem | null = null;
let requestSeq = 0;
let suggestSeq = 0;
let recent: string[] = [];
let recentTimer: ReturnType<typeof setTimeout> | null = null;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;
let latestPreview: { jql: string; warning?: string } = { jql: '' };
let projectFilter: string | null = null;
let projectCatalog: ProjectOption[] = [];
let projectServiceTried = false;
let peopleCatalog: PersonOption[] = [];
let peopleServiceTried = false;
let knownIssueUrl: string | null = null;
let activePreset: string | null = PRESET_DEFS[0]?.id ?? null;
let savedFilters: SavedQuickFilter[] = [];
let activeSavedFilter: string | null = null;
let saveFilterOpen = false;
let saveFilterName = '';
let savedFilterSeq = 0;
let recentPeople: RecentPerson[] = [];
let currentUser: { username: string; name: string } | null = null;
let currentUserKey: string | null = null;

type InlineField = 'summary' | 'description' | 'priority' | 'dueDate' | 'storyPoints';
type PopoverField = 'assignee' | 'labels' | 'components' | 'fixVersions';
type EditableField = InlineField | PopoverField;
type InlineEdit = { field: InlineField; value: string; meta: EditMeta };
let inlineEdit: InlineEdit | null = null;
let inlineSaving = false;
let inlineError: string | null = null;
let inlineMetaKey: string | null = null;
let inlineMeta: EditMeta | null = null;
let pencilEntries: Array<{ field: EditableField; button: HTMLButtonElement }> = [];
const metaRequests = new Map<string, Promise<EditMeta | null>>();
const metaFailed = new Set<string>();
let commentDraft = '';
const commentMentions = new Map<string, string>();
let commentPosting = false;
let commentError: string | null = null;
let mentionState: { start: number; query: string; options: MentionOption[]; active: number } | null = null;
let mentionPopup: MentionPopupHandle | null = null;
let mentionSeq = 0;
let mentionTimer: ReturnType<typeof setTimeout> | null = null;

const chipOf = (item: GuestTrackerItemSummary) => ({
  providerId: item.provider,
  id: item.identifier,
  title: item.title,
  url: item.url,
  kind: 'issue' as const,
});
installPanelStyle();

const shell = el('div', 'oc-panel');
root.append(shell);

const statusCard = el('div', 'oc-status-card oc-hidden');
shell.append(statusCard);

const listPane = el('div', 'oc-list-pane');
shell.append(listPane);

const filters = el('div', 'oc-filters');
listPane.append(filters);

const quickHead = el('div', 'oc-quick-head');
quickHead.append(el('span', 'oc-filter-heading', 'Quick filters'));
filters.append(quickHead);
const quickActions = el('div', 'oc-quick-actions');
quickHead.append(quickActions);
const clearBox = el('span', 'oc-quick-clear oc-hidden');
quickActions.append(clearBox);
mountButton(clearBox, {
  label: 'Clear',
  variant: 'ghost',
  size: 'xs',
  onClick: () => clearAllFilters(),
});
const saveViewButton = mountButton(quickActions, {
  label: 'Save view',
  variant: 'ghost',
  size: 'xs',
  onClick: () => openSaveFilter(),
});
iconButton(quickActions, 'Refresh issues', REFRESH_ICON, () => {
  previewCache.clear();
  projectServiceTried = false;
  peopleServiceTried = false;
  if (selected) {
    void selectItem(selected.identifier);
    return;
  }
  void reload();
});
const presetBox = el('div', 'oc-presets');
filters.append(presetBox);
const presetButtons: Array<{ id: string; handle: ReturnType<typeof mountButton> }> = [];
const syncPresetButtons = (): void => {
  for (const button of presetButtons) {
    button.handle.update({ variant: button.id === activePreset ? 'secondary' : 'ghost' });
  }
  syncClearButton();
};
for (const preset of PRESET_DEFS) {
  const handle = mountButton(presetBox, {
    label: preset.label,
    variant: preset.id === activePreset ? 'secondary' : 'ghost',
    size: 'xs',
    onClick: () => void applyPreset(preset.id),
  });
  presetButtons.push({ id: preset.id, handle });
}
const savedDivider = el('span', 'oc-preset-sep oc-hidden');
const savedPillBox = el('span', 'oc-saved-presets oc-hidden');
presetBox.append(savedDivider, savedPillBox);

function paintSavedFilters(): void {
  savedPillBox.replaceChildren();
  const hasSaved = savedFilters.length > 0;
  savedDivider.classList.toggle('oc-hidden', !hasSaved);
  savedPillBox.classList.toggle('oc-hidden', !hasSaved);
  for (const filter of savedFilters) {
    const wrap = el('span', 'oc-saved-pill');
    wrap.dataset.active = activeSavedFilter === filter.id ? 'true' : 'false';
    wrap.title = `Saved quick filter: ${filter.name}`;
    const applyWrap = el('span');
    mountButton(applyWrap, {
      label: filter.name,
      variant: activeSavedFilter === filter.id ? 'secondary' : 'ghost',
      size: 'xs',
      onClick: () => applySavedFilter(filter),
    });
    wrap.append(applyWrap);
    const remove = el('button', 'oc-saved-remove', '×') as HTMLButtonElement;
    remove.type = 'button';
    remove.title = `Remove quick filter ${filter.name}`;
    remove.setAttribute('aria-label', `Remove quick filter ${filter.name}`);
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      removeSavedFilter(filter.id);
    });
    wrap.append(remove);
    savedPillBox.append(wrap);
  }
  syncClearButton();
}

function currentFiltersActive(): boolean {
  return hasActivePanelFilters({
    project: projectFilter,
    state: stateFilter,
    people: peopleFilter,
    search,
    activePreset,
    activeSavedFilter,
  });
}

function currentViewIsAlreadySaved(): boolean {
  const snapshot = { project: projectFilter, state: stateFilter, people: peopleFilter, search };
  return PRESET_DEFS.some((preset) => presetMatchesSnapshot(preset, snapshot))
    || savedFilters.some((filter) => quickFilterMatchesSnapshot(filter, snapshot));
}

function syncClearButton(): void {
  const active = currentFiltersActive();
  clearBox.classList.toggle('oc-hidden', !active);
  saveViewButton.update({ disabled: !active || currentViewIsAlreadySaved() });
}

function clearAllFilters(): void {
  if (reloadTimer) {
    clearTimeout(reloadTimer);
    reloadTimer = null;
  }
  projectFilter = null;
  stateFilter = 'all';
  peopleFilter = 'any';
  search = '';
  query = null;
  activePreset = null;
  activeSavedFilter = null;
  projectSelect.update({ value: 'all' });
  stateSelect.update({ value: stateFilter });
  updatePeopleSelect();
  searchField.update({ value: '' });
  suggestBox.classList.add('oc-hidden');
  updatePreview('');
  if (saveFilterOpen) closeSaveFilter();
  syncPresetButtons();
  paintSavedFilters();
  void reload();
}

function selectedPersonUsername(): string | null {
  return peopleFilter.startsWith('user:') ? peopleFilter.slice(5) : null;
}

function selectedPerson(): SavedQuickFilterPerson | null {
  const username = selectedPersonUsername();
  if (username === null) return null;
  const option = peopleCatalog.find((entry) => entry.id === peopleFilter);
  return { username, name: option?.label ?? username };
}

function escapeJqlValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function clearQuickSelection(): void {
  const hadSaved = activeSavedFilter !== null;
  activePreset = null;
  activeSavedFilter = null;
  syncPresetButtons();
  if (hadSaved) paintSavedFilters();
}

function applySavedFilter(filter: SavedQuickFilter): void {
  activePreset = null;
  activeSavedFilter = filter.id;
  syncPresetButtons();
  paintSavedFilters();
  if (filter.person) {
    peopleCatalog = mergePersonOptions(
      peopleCatalog,
      personOptionsFrom([{ username: filter.person.username, name: filter.person.name }]),
    );
    peopleFilter = `user:${filter.person.username}`;
  } else {
    peopleFilter = filter.people === 'created' || filter.people === 'any' ? filter.people : 'me';
  }
  stateFilter = filter.state;
  updatePeopleSelect();
  stateSelect.update({ value: stateFilter });
  if (filter.project) {
    projectFilter = filter.project.id;
    projectCatalog = mergeProjectOptions(projectCatalog, [filter.project]);
  } else {
    projectFilter = null;
  }
  updateProjectSelect();
  search = filter.query;
  query = search.trim() === '' ? null : (issueKeyFromInput(search) ?? search.trim());
  searchField.update({ value: search });
  suggestBox.classList.add('oc-hidden');
  updatePreview(search);
  syncClearButton();
  if (reloadTimer) {
    clearTimeout(reloadTimer);
    reloadTimer = null;
  }
  void reload();
}

function removeSavedFilter(id: string): void {
  const target = savedFilters.find((entry) => entry.id === id);
  if (!target) return;
  savedFilters = removeSavedQuickFilter(savedFilters, id);
  if (activeSavedFilter === id) activeSavedFilter = null;
  paintSavedFilters();
  void persistSavedFilters();
  void host.toast({ kind: 'success', message: `Removed quick filter “${target.name}”` }).catch(() => {});
}

async function persistSavedFilters(): Promise<void> {
  try {
    await host.storage.set(savedFiltersKey(accountName), savedFilters);
  } catch {
    // storage is optional for this view
  }
}

const filterRow = el('div', 'oc-filter-row');
filters.append(filterRow);

const projectSelectOptions = (): GroupedSelectOption[] => groupSelectOptions([
  { id: 'defined-projects', label: 'Defined filters', options: [{ id: 'all', label: 'All projects' }] },
  { id: 'boards', label: 'Boards', options: projectCatalog.filter((option) => option.id.startsWith('board-')) },
  { id: 'sprints', label: 'Active sprints', options: projectCatalog.filter((option) => option.id.startsWith('sprint-')) },
  { id: 'projects', label: 'Projects', options: projectCatalog.filter((option) => isProjectScope(option.id)) },
]);
const updateProjectSelect = (): void => {
  projectSelect.update({ options: projectSelectOptions(), value: projectFilter ?? 'all' });
};

const projectSelect = mountGroupedSelect(filterRow, {
  label: 'Scope',
  value: projectFilter ?? 'all',
  options: projectSelectOptions(),
  searchable: true,
  searchPlaceholder: 'Search projects, boards, sprints',
  onChange: (id) => {
    if (id.startsWith('group:')) return;
    projectFilter = id === 'all' ? null : id;
    projectSelect.update({ value: projectFilter ?? 'all' });
    peopleServiceTried = false;
    clearQuickSelection();
    void reload();
  },
});
const stateSelect = mountSelect(filterRow, {
  label: 'State',
  value: stateFilter,
  options: stateOptionsOf([]),
  onChange: (id) => {
    stateFilter = id;
    stateSelect.update({ value: stateFilter });
    clearQuickSelection();
    void reload();
  },
});
const peopleSelectOptions = (): GroupedSelectOption[] => groupSelectOptions([
  {
    id: 'defined-people',
    label: 'Defined filters',
    options: PEOPLE_OPTIONS.map((option) => ({ id: option.id, label: option.label })),
  },
  { id: 'people', label: 'People', options: peopleCatalog },
]);
const updatePeopleSelect = (): void => {
  peopleSelect.update({ options: peopleSelectOptions(), value: peopleFilter });
};
let peopleSearchTimer: ReturnType<typeof setTimeout> | null = null;
let peopleSearchSeq = 0;

function peopleProjectParam(): { project?: string } {
  return projectFilter !== null && isProjectScope(projectFilter) ? { project: projectFilter } : {};
}

function schedulePeopleRemoteSearch(value: string): void {
  if (peopleSearchTimer) clearTimeout(peopleSearchTimer);
  const seq = ++peopleSearchSeq;
  const personQuery = value.trim();
  if (personQuery === '') return;
  const tokens = personQuery.split(/\s+/).filter((token) => token !== '');
  const remoteQuery = tokens.length > 1
    ? [...tokens].sort((left, right) => right.length - left.length)[0] ?? personQuery
    : personQuery;
  peopleSearchTimer = setTimeout(async () => {
    if (seq !== peopleSearchSeq) return;
    const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
    if (!issueUrl) return;
    try {
      const answer = await api.people({
        issueUrl,
        ...peopleProjectParam(),
        query: remoteQuery,
      });
      if (seq !== peopleSearchSeq) return;
      const incoming = personOptionsFrom(answer.people);
      if (incoming.length === 0) return;
      const merged = mergePersonOptions(peopleCatalog, incoming);
      const same = merged.length === peopleCatalog.length
        && merged.every((option, index) => (
          option.id === peopleCatalog[index]?.id
          && option.label === peopleCatalog[index]?.label
          && option.hint === peopleCatalog[index]?.hint
        ));
      if (same) return;
      peopleCatalog = merged;
      updatePeopleSelect();
    } catch {
      // Local matches stay visible when the remote search is unavailable.
    }
  }, 180);
}

const peopleSelect = mountGroupedSelect(filterRow, {
  label: 'People',
  value: peopleFilter,
  options: peopleSelectOptions(),
  searchable: true,
  searchPlaceholder: 'Search people',
  onSearch: (value) => schedulePeopleRemoteSearch(value),
  onChange: (id) => {
    if (id.startsWith('group:')) return;
    peopleFilter = id === 'created' || id === 'any' ? id : (id.startsWith('user:') ? id : 'me');
    updatePeopleSelect();
    clearQuickSelection();
    updatePreview(search);
    void reload();
  },
});

const saveFilterBox = el('div', 'oc-save-filter oc-hidden');
const saveFieldWrap = el('div');
const saveErrorLine = el('div', 'oc-save-error oc-hidden');
let saveConfirmHandle: ReturnType<typeof mountButton>;
const saveNameField = mountTextField(saveFieldWrap, {
  label: '',
  value: saveFilterName,
  placeholder: 'Name this view',
  helper: 'Saves the current scope, state, people and search.',
  onChange: (value) => {
    saveFilterName = value;
    saveErrorLine.classList.add('oc-hidden');
    saveConfirmHandle.update({ disabled: value.trim() === '' });
  },
});
const saveActions = el('div', 'oc-save-actions');
saveConfirmHandle = mountButton(saveActions, {
  label: 'Save',
  size: 'xs',
  disabled: true,
  onClick: () => saveCurrentView(),
});
mountButton(saveActions, {
  label: 'Cancel',
  variant: 'ghost',
  size: 'xs',
  onClick: () => closeSaveFilter(),
});
saveFilterBox.append(saveFieldWrap, saveErrorLine, saveActions);
filters.append(saveFilterBox);
const saveInput = saveFieldWrap.querySelector('input');
saveInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    saveCurrentView();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeSaveFilter();
  }
});

function showSaveError(message: string): void {
  saveErrorLine.textContent = message;
  saveErrorLine.classList.remove('oc-hidden');
}

function openSaveFilter(): void {
  if (!connected || !currentFiltersActive() || currentViewIsAlreadySaved()) return;
  if (saveFilterOpen) {
    closeSaveFilter();
    return;
  }
  saveFilterOpen = true;
  saveFilterName = '';
  saveNameField.update({ value: '' });
  saveConfirmHandle.update({ disabled: true });
  saveErrorLine.classList.add('oc-hidden');
  saveFilterBox.classList.remove('oc-hidden');
  saveInput?.focus();
}

function closeSaveFilter(): void {
  saveFilterOpen = false;
  saveFilterName = '';
  saveErrorLine.classList.add('oc-hidden');
  saveFilterBox.classList.add('oc-hidden');
}

function saveCurrentView(): void {
  if (!currentFiltersActive()) {
    showSaveError('The default view is always available. Change a filter before saving a view.');
    return;
  }
  if (currentViewIsAlreadySaved()) {
    showSaveError('This view already matches a quick filter. Change a filter before saving a new one.');
    return;
  }
  const name = saveFilterName.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (name === '') {
    showSaveError('Give this quick filter a name.');
    return;
  }
  const existingIndex = savedFilters.findIndex((entry) => entry.name.toLowerCase() === name.toLowerCase());
  if (existingIndex < 0 && savedFilters.length >= MAX_SAVED_FILTERS) {
    showSaveError(`You can keep up to ${MAX_SAVED_FILTERS} saved quick filters. Remove one first.`);
    return;
  }
  const project = projectFilter === null
    ? null
    : (() => {
      const found = projectCatalog.find((option) => option.id === projectFilter);
      return found ? { ...found } : { id: projectFilter, label: projectFilter };
    })();
  const id = existingIndex >= 0
    ? savedFilters[existingIndex]!.id
    : `user-${Date.now().toString(36)}-${savedFilterSeq++}`;
  const person = selectedPerson();
  const result = upsertSavedQuickFilter(savedFilters, {
    id,
    name,
    people: person ? 'any' : peopleFilter,
    person,
    state: stateFilter,
    query: search.trim().slice(0, 300),
    project,
  });
  savedFilters = result.list;
  activePreset = null;
  activeSavedFilter = result.saved.id;
  syncPresetButtons();
  paintSavedFilters();
  void persistSavedFilters();
  closeSaveFilter();
  void host.toast({ kind: 'success', message: `${result.replaced ? 'Updated' : 'Saved'} quick filter “${name}”` }).catch(() => {});
}

const absorbProjectsFromItems = (): void => {
  const containers = items.flatMap((item) => (item.container ? [item.container] : []));
  if (containers.length === 0) return;
  const merged = mergeProjectOptions(projectCatalog, projectOptionsFrom(containers));
  const same = merged.length === projectCatalog.length
    && merged.every((option, index) => option.id === projectCatalog[index]?.id && option.hint === projectCatalog[index]?.hint);
  if (same) return;
  projectCatalog = merged;
  updateProjectSelect();
};

const loadProjectCatalog = async (): Promise<void> => {
  if (projectServiceTried) return;
  const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
  if (!issueUrl) return;
  projectServiceTried = true;
  try {
    const answer = await api.containers(issueUrl);
    const incoming = scopeOptionsFrom(answer.containers);
    const merged = mergeProjectOptions(projectCatalog, incoming);
    const same = merged.length === projectCatalog.length
      && merged.every((option, index) => (
        option.id === projectCatalog[index]?.id
        && option.label === projectCatalog[index]?.label
        && option.hint === projectCatalog[index]?.hint
      ));
    if (!same) {
      projectCatalog = merged;
      updateProjectSelect();
    }
  } catch {
    // The editing token is optional; projects seen in loaded issues still filter.
  }
};

const loadPeopleCatalog = async (): Promise<void> => {
  if (peopleServiceTried) return;
  const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
  if (!issueUrl) return;
  peopleServiceTried = true;
  try {
    const answer = await api.people({
      issueUrl,
      ...peopleProjectParam(),
    });
    const currentSelected = peopleFilter.startsWith('user:')
      ? peopleCatalog.find((option) => option.id === peopleFilter) ?? null
      : null;
    const incoming = personOptionsFrom(answer.people);
    const merged = mergePersonOptions(currentSelected ? [currentSelected] : [], incoming);
    if (merged.length === 0) {
      const derived = personOptionsFrom(items.flatMap((item) => (
        item.assignee?.name ? [{ username: item.assignee.name, name: item.assignee.name }] : []
      )));
      if (derived.length > 0) {
        peopleCatalog = mergePersonOptions(currentSelected ? [currentSelected] : [], derived);
        updatePeopleSelect();
        return;
      }
    }
    peopleCatalog = merged;
    updatePeopleSelect();
  } catch {
    if (peopleCatalog.length === 0) {
      const derived = personOptionsFrom(items.flatMap((item) => (
        item.assignee?.name ? [{ username: item.assignee.name, name: item.assignee.name }] : []
      )));
      if (derived.length > 0) {
        peopleCatalog = derived;
        updatePeopleSelect();
      }
    }
  }
};

const searchWrap = el('div');
filters.append(searchWrap);
const suggestBox = el('div', 'oc-suggest oc-hidden');
filters.append(suggestBox);
const jqlPreviewBox = el('div', 'oc-jql-preview oc-hidden');
const jqlPreviewLabel = el('div', 'oc-jql-label', 'JQL preview');
const jqlPreviewText = el('div', 'oc-jql-text');
const jqlPreviewWarning = el('div', 'oc-jql-warning');
const jqlPreviewActions = el('div', 'oc-jql-actions');
jqlPreviewBox.append(jqlPreviewLabel, jqlPreviewText, jqlPreviewWarning, jqlPreviewActions);
filters.append(jqlPreviewBox);
const recentBox = el('div', 'oc-recents oc-hidden');
filters.append(recentBox);

let applyButton: ReturnType<typeof mountButton>;
let updatePreview: (value: string) => void = () => {};
let searchField: ReturnType<typeof mountSearchField>;

const applyPreviewFilters = (jql: string) => {
  const explicitAssignee = /assignee\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(jql);
  const currentUserAssignee = /assignee\s*=\s*currentUser\(\)/i.test(jql);
  if (currentUserAssignee) {
    peopleFilter = 'me';
  } else if (explicitAssignee?.[1]) {
    const username = explicitAssignee[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    const personId = `user:${username}`;
    if (!peopleCatalog.some((option) => option.id === personId)) {
      peopleCatalog = mergePersonOptions(peopleCatalog, personOptionsFrom([{ username, name: username }]));
    }
    peopleFilter = personId;
  } else {
    peopleFilter = 'any';
  }
  updatePeopleSelect();
  const nextState = jql.includes('statusCategory != Done') ? 'open' : 'all';
  stateFilter = nextState;
  stateSelect.update({ value: stateFilter });
  const projectMatch = /project\s*=\s*"([A-Za-z][A-Za-z0-9_]*)"/.exec(jql);
  if (projectMatch?.[1]) {
    const key = projectMatch[1].toUpperCase();
    projectFilter = key;
    projectCatalog = mergeProjectOptions(projectCatalog, projectOptionsFrom([{ id: key, key, name: key }]));
    updateProjectSelect();
  }
  clearQuickSelection();
  void reload();
};

applyButton = mountButton(jqlPreviewActions, {
  label: 'Apply',
  variant: 'secondary',
  size: 'xs',
  disabled: true,
  onClick: () => {
    if (!connected || !latestPreview.jql || latestPreview.warning) return;
    applyPreviewFilters(latestPreview.jql);
  },
});

searchField = mountSearchField(searchWrap, {
  value: search,
  placeholder: 'Search, or paste an issue ID or link',
  label: 'Search Jira issues',
  onChange: (value) => {
    search = value;
    const key = issueKeyFromInput(value);
    query = value.trim() === '' ? null : (key ?? value.trim());
    clearQuickSelection();
    scheduleSuggest(value);
    updatePreview(value);
    scheduleRecentPersist(value);
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => void reload(), 180);
  },
});

const searchInput = searchWrap.querySelector('input');
searchInput?.addEventListener('paste', (event) => {
  const clipboard = (event as ClipboardEvent).clipboardData;
  const key = issueKeyFromInput(clipboard?.getData('text') ?? '');
  if (key === null) return;
  event.preventDefault();
  search = key;
  query = key;
  searchField.update({ value: key });
  suggestBox.classList.add('oc-hidden');
  updatePreview(key);
  scheduleRecentPersist(key);
  if (reloadTimer) {
    clearTimeout(reloadTimer);
    reloadTimer = null;
  }
  previewCache.invalidate(key);
  void selectItem(key);
});

const spinnerBox = el('div', 'oc-spinner oc-hidden');
listPane.append(spinnerBox);
mountSpinner(spinnerBox, { label: 'Reading Jira…', size: 'sm' });

const errorLine = el('p', 'oc-error oc-hidden');
listPane.append(errorLine);

const listScroll = el('div', 'oc-list-scroll');
listPane.append(listScroll);
const listBox = el('div', 'oc-issue-list');
listBox.setAttribute('role', 'listbox');
listBox.setAttribute('aria-label', 'Jira issues');
listBox.tabIndex = 0;
listScroll.append(listBox);
let activeRowId: string | null = null;

const setActiveRow = (id: string | null): void => {
  activeRowId = id;
  let activeNode: HTMLElement | null = null;
  for (const child of Array.from(listBox.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const on = child.dataset.id === id;
    child.dataset.active = on ? 'true' : 'false';
    if (on) activeNode = child;
  }
  if (activeNode) {
    listBox.setAttribute('aria-activedescendant', activeNode.id);
    activeNode.scrollIntoView?.({ block: 'nearest' });
  } else {
    listBox.removeAttribute('aria-activedescendant');
  }
};

const priorityText = (priority: string): string => `${priority.charAt(0).toUpperCase()}${priority.slice(1)}`;

const listKeys = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter']);

const moveListActive = (key: string): boolean => {
  if (items.length === 0) return false;
  const currentId = activeRowId ?? selected?.identifier ?? items[0]?.identifier ?? null;
  let index = items.findIndex((item) => item.identifier === currentId);
  if (index < 0) index = key === 'End' ? items.length - 1 : 0;
  if (key === 'ArrowDown') index = Math.min(items.length - 1, index + 1);
  else if (key === 'ArrowUp') index = Math.max(0, index - 1);
  else if (key === 'Home') index = 0;
  else if (key === 'End') index = items.length - 1;
  else return index >= 0;
  setActiveRow(items[index]?.identifier ?? null);
  return index >= 0;
};

listBox.addEventListener('keydown', (event) => {
  if (items.length === 0) return;
  if (!listKeys.has(event.key)) return;
  if (event.key === 'Enter') {
    if (event.target !== listBox) return;
    const currentId = activeRowId ?? items[0]?.identifier ?? null;
    const item = items.find((entry) => entry.identifier === currentId) ?? items[0];
    if (item) {
      event.preventDefault();
      void selectItem(item.identifier);
    }
    return;
  }
  event.preventDefault();
  moveListActive(event.key);
});

const moreBox = el('div', 'oc-more oc-hidden');
listPane.append(moreBox);
const moreButton = mountButton(moreBox, {
  label: 'Show more',
  variant: 'outline',
  size: 'sm',
  disabled: true,
  onClick: () => void read(true),
});

const detailPane = el('div', 'oc-detail-pane oc-hidden');
shell.append(detailPane);
const detailScroll = el('div', 'oc-detail-scroll');
detailPane.append(detailScroll);
detailScroll.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest('a');
  if (!(anchor instanceof HTMLAnchorElement) || !anchor.closest('.oc-md')) return;
  const href = anchor.getAttribute('href') ?? '';
  if (href === '' || href.startsWith('#')) return;
  event.preventDefault();
  void Promise.resolve(host.openUrl(href)).catch(() => {
    try {
      window.open(href, '_blank', 'noopener,noreferrer');
    } catch {
      // The host refused the URL and this frame cannot open windows.
    }
  });
});
const detailFooter = el('div', 'oc-detail-footer oc-hidden');
detailPane.append(detailFooter);

const paintRecent = (): void => {
  recentBox.replaceChildren();
  if (recent.length === 0) {
    recentBox.classList.add('oc-hidden');
    return;
  }
  recentBox.classList.remove('oc-hidden');
  recentBox.append(el('span', 'oc-chip-label', 'Recent'));
  for (const value of recent) {
    mountButton(recentBox, {
      label: value,
      variant: 'ghost',
      size: 'xs',
      onClick: () => {
        const key = issueKeyFromInput(value);
        search = key ?? value;
        query = key ?? value;
        searchField.update({ value: search });
        updatePreview(search);
        void reload();
      },
    });
  }
  mountButton(recentBox, {
    label: 'Clear',
    variant: 'ghost',
    size: 'xs',
    onClick: () => void clearRecent(),
  });
};

const clearRecent = async (): Promise<void> => {
  recent = [];
  paintRecent();
  try {
    await host.storage.delete(recentKey(accountName));
  } catch {
    // storage is optional for this view
  }
};

const hydrateRecent = async (): Promise<void> => {
  try {
    const stored = await host.storage.get(recentKey(accountName));
    if (Array.isArray(stored)) {
      recent = (stored as unknown[])
        .filter((value): value is string => typeof value === 'string' && value.trim() !== '' && value.trim().length <= 100)
        .slice(0, 3);
    } else {
      recent = [];
    }
  } catch {
    recent = [];
  }
  paintRecent();
};

const hydrateRecentPeople = async (): Promise<void> => {
  try {
    recentPeople = parseRecentPeople(await host.storage.get(recentPeopleKey(accountName)));
  } catch {
    recentPeople = [];
  }
};

const persistRecentPeople = async (): Promise<void> => {
  try {
    await host.storage.set(recentPeopleKey(accountName), recentPeople);
  } catch {
    // storage is optional for this view
  }
};

const hydrateSavedFilters = async (): Promise<void> => {
  try {
    savedFilters = parseSavedQuickFilters(await host.storage.get(savedFiltersKey(accountName)));
  } catch {
    savedFilters = [];
  }
  if (activeSavedFilter && !savedFilters.some((entry) => entry.id === activeSavedFilter)) activeSavedFilter = null;
  paintSavedFilters();
};

const scheduleRecentPersist = (value: string): void => {
  if (!shouldStoreRecent(value)) return;
  const trimmed = value.trim();
  if (recentTimer) clearTimeout(recentTimer);
  recentTimer = setTimeout(async () => {
    recent = dedupeRecent(recent, trimmed);
    paintRecent();
    try {
      await host.storage.set(recentKey(accountName), recent);
    } catch {
      // storage is optional for this view
    }
  }, 200);
};

const applyPreset = async (id: string): Promise<void> => {
  const preset = presetToFilters(id);
  activePreset = id;
  activeSavedFilter = null;
  syncPresetButtons();
  paintSavedFilters();
  peopleFilter = preset.people === 'created' || preset.people === 'any' ? preset.people : 'me';
  stateFilter = preset.state;
  search = preset.query;
  query = preset.query.trim() === '' ? null : (issueKeyFromInput(preset.query) ?? preset.query.trim());
  updatePeopleSelect();
  stateSelect.update({ value: stateFilter });
  searchField.update({ value: search });
  suggestBox.classList.add('oc-hidden');
  updatePreview(search);
  syncClearButton();
  if (preset.jql) {
    void host.toast({ kind: 'info', message: preset.jql, copy: { text: preset.jql } }).catch(() => {});
  }
  await reload();
};

const showError = (message: string | null): void => {
  errorLine.textContent = message ?? '';
  errorLine.classList.toggle('oc-hidden', message === null || message.trim() === '');
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

updatePreview = (value: string): void => {
  const preview = previewJql(value, selectedPersonUsername());
  latestPreview = preview;
  if (value.trim() === '' || (preview.jql === '' && !preview.warning)) {
    jqlPreviewBox.classList.add('oc-hidden');
    applyButton.update({ disabled: true });
    return;
  }
  jqlPreviewBox.classList.remove('oc-hidden');
  if (preview.warning) {
    jqlPreviewText.textContent = '';
    jqlPreviewWarning.textContent = preview.warning;
    jqlPreviewWarning.style.display = '';
    applyButton.update({ disabled: true });
  } else {
    jqlPreviewText.textContent = preview.jql;
    jqlPreviewWarning.textContent = '';
    jqlPreviewWarning.style.display = 'none';
    applyButton.update({ disabled: !connected || !!preview.warning || !preview.jql });
  }
};

const scheduleSuggest = (value: string): void => {
  const seq = ++suggestSeq;
  const keys = detectKeys(value).slice(0, 5);
  if (keys.length === 0) {
    suggestBox.classList.add('oc-hidden');
    suggestBox.replaceChildren();
    return;
  }
  setTimeout(async () => {
    if (seq !== suggestSeq) return;
    const fetched = (await Promise.all(keys.map((key) => previewCache.fetch(key).catch(() => null))))
      .filter((item): item is GuestTrackerItem => item !== null)
      .slice(0, 5);
    if (seq !== suggestSeq) return;
    suggestBox.replaceChildren();
    if (fetched.length === 0) {
      suggestBox.classList.add('oc-hidden');
      return;
    }
    for (const item of fetched) {
      const row = el('button', 'oc-suggest-row') as HTMLButtonElement;
      row.type = 'button';
      row.append(
        el('span', 'oc-suggest-key', item.identifier),
        el('span', 'oc-suggest-title', item.title),
        el('span', 'oc-suggest-state', item.state?.name ?? ''),
      );
      row.addEventListener('click', () => {
        search = item.identifier;
        query = item.identifier;
        searchField.update({ value: search });
        suggestBox.classList.add('oc-hidden');
        updatePreview(search);
        void selectItem(item.identifier);
      });
      suggestBox.append(row);
    }
    suggestBox.classList.remove('oc-hidden');
  }, 200);
};

const copyIssueLink = async (): Promise<void> => {
  if (!selected?.url) return;
  const url = selected.url;
  try {
    await host.writeClipboard(url);
    await host.toast({ kind: 'success', message: 'Copied issue link' });
    return;
  } catch {
    // fall through to navigator clipboard
  }
  try {
    await navigator.clipboard.writeText(url);
    await host.toast({ kind: 'success', message: 'Copied issue link' });
  } catch {
    await host.toast({ kind: 'error', message: 'Could not copy issue link' }).catch(() => {});
  }
};

const paintStatus = (): void => {
  if (connected) {
    statusCard.classList.add('oc-hidden');
    statusCard.replaceChildren();
    listPane.classList.remove('oc-hidden');
  } else {
    statusCard.classList.remove('oc-hidden');
    statusCard.replaceChildren();
    mountEmpty(statusCard, {
      title: 'No Jira account',
      body: 'Connect an account in Settings → Integrations → Extension accounts.',
    });
    listPane.classList.add('oc-hidden');
    detailPane.classList.add('oc-hidden');
  }
};

const paintList = (): void => {
  const selectedId = selected?.identifier ?? null;
  listBox.replaceChildren();
  if (items.length === 0) {
    listBox.append(el('div', 'oc-list-empty', 'No issues match these filters.'));
  } else {
    for (const item of items) {
      const row = el('button', 'oc-issue-row') as HTMLButtonElement;
      row.type = 'button';
      row.id = `jira-row-${item.identifier}`;
      row.dataset.id = item.identifier;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', item.identifier === selectedId ? 'true' : 'false');
      row.tabIndex = -1;
      row.title = `${item.identifier} · ${item.title}`;
      const glyph = stateGlyphSvg(item.state?.category, 'oc-issue-state');
      glyph.setAttribute('aria-label', item.state?.name ?? 'Issue');
      const main = el('span', 'oc-issue-main');
      main.append(el('span', 'oc-issue-title', item.title));
      const sub = el('span', 'oc-issue-sub');
      sub.append(el('span', 'oc-issue-key', item.identifier));
      if (item.assignee?.name) {
        const assignee = el('span', 'oc-issue-assignee');
        assignee.append(
          avatarNode(item.assignee.name, item.assignee.avatarUrl, 'oc-avatar-sm'),
          el('span', 'oc-issue-assignee-name', item.assignee.name),
        );
        sub.append(assignee);
      }
      const age = ageOf(item.updatedAt);
      if (age !== '') sub.append(el('span', 'oc-issue-meta', age));
      if (item.priority && item.priority !== 'none') sub.append(el('span', 'oc-issue-meta', priorityText(item.priority)));
      for (const label of (item.labels ?? []).slice(0, 2)) {
        const tag = el('span', 'oc-issue-label');
        tag.append(el('span', 'oc-label-dot'), el('span', undefined, label.name));
        sub.append(tag);
      }
      main.append(sub);
      row.append(glyph, main);
      row.addEventListener('click', () => void selectItem(item.identifier));
      listBox.append(row);
    }
  }
  const desiredActive = activeRowId && items.some((item) => item.identifier === activeRowId)
    ? activeRowId
    : selectedId;
  setActiveRow(desiredActive);
  moreBox.classList.toggle('oc-hidden', !hasMore);
  moreButton.update({ disabled: !hasMore || loading, loading });
};

const postComment = async (item: GuestTrackerItem): Promise<void> => {
  const body = applyCommentMentions(commentDraft.trim(), commentMentions).trim();
  if (body === '' || commentPosting) return;
  commentPosting = true;
  commentError = null;
  paintDetail();
  try {
    await api.comment(item, body);
    commentDraft = '';
    commentMentions.clear();
    commentPosting = false;
    previewCache.invalidate(item.identifier);
    await host.toast({ kind: 'success', message: `Commented on ${item.identifier}` });
    await selectItem(item.identifier);
  } catch (error) {
    commentPosting = false;
    commentError = errorText(error);
    paintDetail();
  }
};

const inlineFieldLabel = (field: EditableField): string => {
  switch (field) {
    case 'summary': return 'Summary';
    case 'description': return 'Description';
    case 'assignee': return 'Assignee';
    case 'priority': return 'Priority';
    case 'labels': return 'Labels';
    case 'dueDate': return 'Due date';
    case 'components': return 'Components';
    case 'fixVersions': return 'Fix versions';
    case 'storyPoints': return 'Story points';
  }
};

const inlineFieldValue = (meta: EditMeta, field: InlineField): string => {
  switch (field) {
    case 'summary': return meta.summary;
    case 'description': return meta.description;
    case 'priority': return meta.priority;
    case 'dueDate': return meta.dueDate;
    case 'storyPoints': return meta.storyPoints?.value ?? '';
  }
};

const isPopoverField = (field: EditableField): field is PopoverField =>
  field === 'assignee' || field === 'labels' || field === 'components' || field === 'fixVersions';

const loadInlineMeta = async (item: GuestTrackerItem): Promise<EditMeta | null> => {
  if (inlineMetaKey === item.identifier && inlineMeta) return inlineMeta;
  try {
    const meta = await api.meta(item);
    inlineMetaKey = item.identifier;
    inlineMeta = meta;
    return meta;
  } catch (error) {
    await host.toast({ kind: 'error', message: errorText(error) }).catch(() => {});
    return null;
  }
};

const cancelInlineEdit = (): void => {
  if (inlineSaving) return;
  inlineEdit = null;
  inlineError = null;
  paintDetail();
};

const openInlineEdit = async (item: GuestTrackerItem, field: InlineField): Promise<void> => {
  if (!connected || !selected || inlineSaving) return;
  const meta = await loadInlineMeta(item);
  if (!meta || !selected || selected.identifier !== item.identifier) return;
  if (!meta.editable[field]) {
    await host.toast({ kind: 'error', message: `${inlineFieldLabel(field)} is not editable for this issue.` }).catch(() => {});
    return;
  }
  inlineEdit = { field, value: inlineFieldValue(meta, field), meta };
  inlineError = null;
  paintDetail();
  setTimeout(() => {
    detailScroll.querySelector<HTMLElement>('[data-inline-input="true"]')?.focus();
  }, 0);
};

const saveInlineEdit = async (): Promise<void> => {
  if (!selected || !inlineEdit || inlineSaving) return;
  const item = selected;
  const edit = inlineEdit;
  inlineSaving = true;
  inlineError = null;
  paintDetail();
  try {
    await api.update(item, { [edit.field]: edit.value });
    inlineSaving = false;
    inlineEdit = null;
    inlineError = null;
    inlineMeta = null;
    inlineMetaKey = null;
    metaFailed.delete(item.identifier);
    previewCache.invalidate(item.identifier);
    await host.toast({ kind: 'success', message: `Updated ${inlineFieldLabel(edit.field).toLowerCase()}` });
    await read(false);
    await selectItem(item.identifier);
  } catch (error) {
    inlineSaving = false;
    inlineError = errorText(error);
    paintDetail();
  }
};

const applyFieldUpdate = async (
  item: GuestTrackerItem,
  field: EditableField,
  value: unknown,
  label = inlineFieldLabel(field).toLowerCase(),
): Promise<void> => {
  await api.update(item, { [field]: value });
  inlineMeta = null;
  inlineMetaKey = null;
  previewCache.invalidate(item.identifier);
  await host.toast({ kind: 'success', message: `Updated ${label}` });
  await read(false);
  await selectItem(item.identifier);
};

const serverKeyOf = (item: GuestTrackerItem): string => {
  try {
    const url = new URL(item.url);
    const lower = url.pathname.toLowerCase();
    const browse = lower.indexOf('/browse/');
    return `${url.origin}${browse >= 0 ? url.pathname.slice(0, browse) : ''}`;
  } catch {
    return item.url;
  }
};

const loadCurrentUser = async (item: GuestTrackerItem): Promise<{ username: string; name: string } | null> => {
  const key = serverKeyOf(item);
  if (currentUser && currentUserKey === key) return currentUser;
  try {
    const answer = await api.me(item.url);
    currentUser = answer.user;
    currentUserKey = key;
    return currentUser;
  } catch {
    return null;
  }
};

const openPopoverField = async (item: GuestTrackerItem, field: PopoverField, anchor: HTMLElement): Promise<void> => {
  if (!connected || !selected) return;
  const meta = await loadInlineMeta(item);
  if (!meta || !selected || selected.identifier !== item.identifier) return;
  if (!meta.editable[field]) {
    await host.toast({ kind: 'error', message: `${inlineFieldLabel(field)} is not editable for this issue.` }).catch(() => {});
    return;
  }
  if (field === 'assignee') {
    await loadPeopleCatalog();
    const me = await loadCurrentUser(item);
    const meLower = me?.username.toLowerCase() ?? null;
    const currentLower = meta.assignee.toLowerCase();
    const pinned: ChoiceOption[] = [];
    if (me) {
      pinned.push({
        id: '__me__',
        label: 'Assigned to me',
        hint: me.name,
        selected: meta.assignee !== '' && currentLower === meLower,
      });
    }
    pinned.push({ id: '__unassigned__', label: 'Unassigned', selected: meta.assignee === '' });

    const recentOptions: ChoiceOption[] = [];
    const seenPeople = new Set<string>();
    if (meLower) seenPeople.add(`user:${meLower}`);
    for (const person of recentPeople) {
      const id = `user:${person.username}`;
      if (seenPeople.has(id.toLowerCase())) continue;
      seenPeople.add(id.toLowerCase());
      recentOptions.push({
        id,
        label: person.name,
        hint: person.username,
        selected: meta.assignee !== '' && person.username.toLowerCase() === currentLower,
      });
      if (recentOptions.length >= 5) break;
    }
    const peopleOptions: ChoiceOption[] = peopleCatalog
      .filter((option) => option.id.startsWith('user:'))
      .filter((option) => !seenPeople.has(option.id.toLowerCase()))
      .map((option) => ({
        ...option,
        selected: meta.assignee !== '' && option.id.slice(5).toLowerCase() === currentLower,
      }));
    if (meta.assignee !== '' && !pinned.some((option) => option.selected)
      && !recentOptions.some((option) => option.selected)
      && !peopleOptions.some((option) => option.selected)) {
      peopleOptions.unshift({
        id: `user:${meta.assignee}`,
        label: meta.assigneeLabel ?? meta.assignee,
        hint: meta.assignee,
        selected: true,
      });
    }
    const options: ChoiceOption[] = [];
    const pushGroup = (id: string, label: string, entries: ChoiceOption[]): void => {
      if (entries.length === 0) return;
      options.push({ id: `group:${id}`, label, disabled: true }, ...entries);
    };
    pushGroup('pinned', 'Pinned', pinned);
    pushGroup('recent', 'Recently used', recentOptions);
    pushGroup('people', 'People', peopleOptions);

    openChoicePopover({
      anchor,
      placeholder: 'Search people',
      emptyText: 'No people found',
      options,
      remoteSearch: async (query) => {
        const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
        if (!issueUrl) return [];
        const tokens = query.trim().split(/\s+/).filter((token) => token !== '');
        const remoteQuery = tokens.length > 1
          ? [...tokens].sort((left, right) => right.length - left.length)[0] ?? query.trim()
          : query.trim();
        if (remoteQuery === '') return [];
        try {
          const answer = await api.people({
            issueUrl,
            ...peopleProjectParam(),
            query: remoteQuery,
          });
          const incoming = personOptionsFrom(answer.people);
          if (incoming.length > 0) {
            peopleCatalog = mergePersonOptions(peopleCatalog, incoming);
            updatePeopleSelect();
          }
          return incoming.map((option) => ({
            ...option,
            selected: meta.assignee !== '' && option.id.slice(5).toLowerCase() === currentLower,
          }));
        } catch {
          return [];
        }
      },
      onPick: (option) => {
        let username = '';
        let personName = '';
        if (option.id === '__unassigned__') {
          username = '';
        } else if (option.id === '__me__') {
          if (!me) return;
          username = me.username;
          personName = me.name;
        } else {
          username = option.id.replace(/^user:/, '');
          personName = option.label;
        }
        if (username !== '' && (!me || username.toLowerCase() !== me.username.toLowerCase())) {
          recentPeople = rememberRecentPerson(recentPeople, { username, name: personName || username });
          void persistRecentPeople();
        }
        void applyFieldUpdate(item, 'assignee', username, 'assignee').catch((error) => {
          void host.toast({ kind: 'error', message: errorText(error) }).catch(() => {});
        });
      },
    });
    return;
  }
  if (field === 'labels') {
    const currentLabels = meta.labels.split(',').map((label) => label.trim()).filter((label) => label !== '');
    const isSelected = (label: string): boolean =>
      currentLabels.some((entry) => entry.toLowerCase() === label.toLowerCase());
    const known = new Map<string, string>();
    for (const label of currentLabels) known.set(label.toLowerCase(), label);
    for (const loaded of items) {
      for (const label of loaded.labels ?? []) {
        if (label.name.trim() !== '') known.set(label.name.toLowerCase(), label.name);
      }
    }
    const options: ChoiceOption[] = [...known.values()]
      .sort((left, right) => left.localeCompare(right))
      .map((label) => ({ id: label, label, selected: isSelected(label) }));
    openChoicePopover({
      anchor,
      placeholder: 'Search labels',
      emptyText: 'No labels found',
      multi: true,
      allowCreate: true,
      options,
      remoteSearch: async (query) => {
        const issueUrl = item.url ?? knownIssueUrl;
        if (!issueUrl || query.trim() === '') return [];
        try {
          const answer = await api.labels({ issueUrl, identifier: item.identifier, query: query.trim() });
          return answer.labels
            .filter((label) => label.trim() !== '')
            .map((label) => ({ id: label, label, selected: isSelected(label) }));
        } catch {
          return [];
        }
      },
      onSave: async (selectedIds) => {
        await applyFieldUpdate(item, 'labels', selectedIds, 'labels');
      },
    });
    return;
  }
  const isComponents = field === 'components';
  const source = isComponents ? meta.components : meta.fixVersions;
  const options: ChoiceOption[] = source.options.map((option) => ({
    id: option.id,
    label: option.name,
    selected: source.selected.includes(option.id),
  }));
  openChoicePopover({
    anchor,
    placeholder: isComponents ? 'Search components' : 'Search fix versions',
    emptyText: isComponents ? 'No components found' : 'No fix versions found',
    multi: true,
    options,
    onSave: async (selectedIds) => {
      await applyFieldUpdate(item, field, selectedIds, isComponents ? 'components' : 'fix versions');
    },
  });
};

const openStateMenu = async (item: GuestTrackerItem, anchor: HTMLElement): Promise<void> => {
  if (!connected) return;
  try {
    const answer = await api.transitions(item);
    const currentId = item.state?.id ?? null;
    const seen = new Set<string>();
    const options: ChoiceOption[] = [];
    for (const transition of answer.transitions) {
      if (currentId !== null && transition.toId === currentId) continue;
      const key = transition.toId ?? transition.id;
      if (seen.has(key)) continue;
      seen.add(key);
      options.push({
        id: transition.id,
        label: transition.toName,
        ...(transition.name !== transition.toName ? { hint: transition.name } : {}),
        category: transition.toCategory,
      });
    }
    if (options.length === 0) {
      await host.toast({ kind: 'info', message: 'No workflow transitions are available for this issue.' }).catch(() => {});
      return;
    }
    openChoicePopover({
      anchor,
      placeholder: 'Search states',
      emptyText: 'No transitions found',
      options,
      variant: 'state',
      searchable: options.length > 8,
      renderIcon: (option) => stateGlyphSvg(option.category),
      onPick: (option) => {
        void (async () => {
          try {
            await api.transition(item, option.id);
            previewCache.invalidate(item.identifier);
            await host.toast({ kind: 'success', message: `Moved ${item.identifier} to ${option.label}` });
            await read(false);
            await selectItem(item.identifier);
          } catch (error) {
            await host.toast({ kind: 'error', message: errorText(error) }).catch(() => {});
          }
        })();
      },
    });
  } catch (error) {
    await host.toast({ kind: 'error', message: errorText(error) }).catch(() => {});
  }
};

const fieldPencilButton = (label: string, onClick: (anchor: HTMLButtonElement) => void): HTMLButtonElement => {
  const button = el('button', 'oc-field-pencil') as HTMLButtonElement;
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(svgNode(PENCIL_ICON));
  button.addEventListener('click', () => onClick(button));
  return button;
};

const inlineFieldForRow = (row: ReturnType<typeof detailMetaRows>[number]): EditableField | null => {
  if (row.kind === 'assignee') return 'assignee';
  if (row.kind === 'labels') return 'labels';
  if (row.kind !== 'text') return null;
  if (row.fieldId === 'components') return 'components';
  if (row.fieldId === 'fix-version') return 'fixVersions';
  if (row.fieldId === 'story-points') return 'storyPoints';
  if (row.fieldId === 'due-date' || row.label === 'Due date') return 'dueDate';
  if (row.fieldId === 'priority' || row.label === 'Priority') return 'priority';
  return null;
};

const renderInlineFieldEditor = (field: InlineField, edit: InlineEdit): HTMLElement => {
  const wrap = el('div', field === 'summary' ? 'oc-inline-field oc-inline-title' : 'oc-inline-field');
  const setValue = (value: string): void => {
    if (inlineEdit && inlineEdit.field === field) inlineEdit.value = value;
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelInlineEdit();
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void saveInlineEdit();
    }
  };
  const actions = el('div', 'oc-inline-actions');
  mountButton(actions, {
    label: 'Save',
    size: 'xs',
    loading: inlineSaving,
    onClick: () => void saveInlineEdit(),
  });
  mountButton(actions, {
    label: 'Cancel',
    variant: 'ghost',
    size: 'xs',
    disabled: inlineSaving,
    onClick: () => cancelInlineEdit(),
  });
  if (field === 'description') {
    const fieldWrap = el('div');
    wrap.append(fieldWrap);
    mountTextField(fieldWrap, {
      label: 'Description',
      value: edit.value,
      multiline: true,
      rows: 8,
      placeholder: 'Markdown',
      helper: 'Markdown is converted to Jira wiki markup on save.',
      disabled: inlineSaving,
      onChange: setValue,
    });
    const area = fieldWrap.querySelector('textarea');
    if (area) {
      area.dataset.inlineInput = 'true';
      area.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelInlineEdit();
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void saveInlineEdit();
        }
      });
    }
    if (inlineError) wrap.append(el('p', 'oc-inline-error', inlineError));
    wrap.append(actions);
    return wrap;
  }
  const row = el('div', 'oc-inline-row');
  if (field === 'priority') {
    const select = el('select', 'oc-sdk-input') as HTMLSelectElement;
    select.dataset.inlineInput = 'true';
    select.disabled = inlineSaving;
    for (const option of edit.meta.priorityOptions) {
      const node = document.createElement('option');
      node.value = option.id;
      node.textContent = option.name;
      if (option.id === edit.value) node.selected = true;
      select.append(node);
    }
    select.addEventListener('change', () => setValue(select.value));
    select.addEventListener('keydown', onKeyDown);
    row.append(select);
  } else {
    const input = el('input', 'oc-sdk-input') as HTMLInputElement;
    input.type = 'text';
    input.value = edit.value;
    input.disabled = inlineSaving;
    input.dataset.inlineInput = 'true';
    input.placeholder = field === 'storyPoints'
      ? 'Number'
      : (field === 'dueDate' ? 'YYYY-MM-DD' : 'Summary');
    if (field === 'storyPoints') input.title = 'Leave blank to clear';
    input.addEventListener('input', () => setValue(input.value));
    input.addEventListener('keydown', onKeyDown);
    row.append(input);
  }
  row.append(actions);
  wrap.append(row);
  if (inlineError) wrap.append(el('p', 'oc-inline-error', inlineError));
  return wrap;
};

const syncPencilVisibility = (): void => {
  const meta = selected && inlineMetaKey === selected.identifier ? inlineMeta : null;
  for (const entry of pencilEntries) {
    const editable = meta !== null && meta.editable[entry.field] === true;
    entry.button.classList.toggle('oc-hidden', !editable);
  }
};

const ensureEditMeta = async (item: GuestTrackerItem): Promise<void> => {
  if (!connected) return;
  if (inlineMetaKey === item.identifier && inlineMeta) {
    syncPencilVisibility();
    return;
  }
  if (metaFailed.has(item.identifier)) {
    syncPencilVisibility();
    return;
  }
  let pending = metaRequests.get(item.identifier);
  if (!pending) {
    pending = api.meta(item).then((meta) => {
      if (selected && selected.identifier === item.identifier) {
        inlineMetaKey = item.identifier;
        inlineMeta = meta;
        metaFailed.delete(item.identifier);
        syncPencilVisibility();
      }
      return meta;
    }).catch(() => {
      metaFailed.add(item.identifier);
      return null;
    }).finally(() => {
      metaRequests.delete(item.identifier);
      if (selected?.identifier === item.identifier) syncPencilVisibility();
    });
    metaRequests.set(item.identifier, pending);
  }
  await pending;
};

const closeMentionMenu = (): void => {
  if (mentionTimer) {
    clearTimeout(mentionTimer);
    mentionTimer = null;
  }
  mentionSeq += 1;
  const popup = mentionPopup;
  mentionPopup = null;
  mentionState = null;
  popup?.close();
};

const foldSearchText = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const filterMentionOptions = (options: readonly PersonOption[], query: string): MentionOption[] => {
  const needle = foldSearchText(query.trim());
  return options
    .filter((option) => {
      if (needle === '') return true;
      const text = foldSearchText(`${option.label} ${option.hint ?? ''} ${option.id.replace(/^user:/, '')}`);
      return text.includes(needle);
    })
    .slice(0, 10)
    .map((option) => ({ id: option.id, label: option.label, ...(option.hint ? { hint: option.hint } : {}) }));
};

const searchPeopleForMention = async (query: string): Promise<PersonOption[]> => {
  const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
  if (!issueUrl) return [];
  const tokens = query.trim().split(/\s+/).filter((token) => token !== '');
  const remoteQuery = tokens.length > 1
    ? [...tokens].sort((left, right) => right.length - left.length)[0] ?? query.trim()
    : query.trim();
  if (remoteQuery === '') return [];
  try {
    const answer = await api.people({
      issueUrl,
      ...peopleProjectParam(),
      query: remoteQuery,
    });
    const incoming = personOptionsFrom(answer.people);
    if (incoming.length > 0) {
      peopleCatalog = mergePersonOptions(peopleCatalog, incoming);
      updatePeopleSelect();
    }
    return incoming;
  } catch {
    return [];
  }
};

const resolveMentionPerson = (username: string): MentionPerson => {
  const lower = username.toLowerCase();
  const catalogPerson = peopleCatalog.find((option) => option.id.toLowerCase() === `user:${lower}`);
  if (catalogPerson) return { username, name: catalogPerson.label, avatarUrl: null };
  if (currentUser && currentUser.username.toLowerCase() === lower) {
    return { username, name: currentUser.name, avatarUrl: null };
  }
  const recentPerson = recentPeople.find((person) => person.username.toLowerCase() === lower);
  if (recentPerson) return { username, name: recentPerson.name, avatarUrl: null };
  return { username, name: username, avatarUrl: null };
};

const insertMention = (textarea: HTMLTextAreaElement, option: MentionOption): void => {
  if (!mentionState || !selected) return;
  const username = option.id.startsWith('user:') ? option.id.slice(5) : option.id;
  const caret = textarea.selectionStart ?? commentDraft.length;
  const inserted = insertMentionToken(commentDraft, caret, mentionState.start, option.label);
  commentMentions.set(option.label, username);
  closeMentionMenu();
  textarea.value = inserted.text;
  textarea.focus();
  textarea.setSelectionRange(inserted.caret, inserted.caret);
  commentDraft = inserted.text;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
};

const showMentionMenu = (textarea: HTMLTextAreaElement, start: number, query: string): void => {
  const options = filterMentionOptions(peopleCatalog, query);
  mentionState = { start, query, options, active: 0 };
  if (!mentionPopup) {
    mentionPopup = openMentionPopup({
      anchor: textarea,
      options,
      activeIndex: 0,
      emptyText: 'No people found',
      onPick: (option) => insertMention(textarea, option),
      onClose: () => {
        mentionPopup = null;
        mentionState = null;
      },
    });
  } else {
    mentionPopup.update(options, 0);
  }
  const seq = ++mentionSeq;
  if (mentionTimer) clearTimeout(mentionTimer);
  mentionTimer = setTimeout(async () => {
    if (seq !== mentionSeq || !mentionState) return;
    let incoming: PersonOption[] = [];
    if (query === '') {
      if (peopleCatalog.length === 0) {
        incoming = await searchPeopleForMention('');
        if (incoming.length === 0 && knownIssueUrl) {
          await loadPeopleCatalog();
        }
      }
    } else {
      incoming = await searchPeopleForMention(query);
    }
    if (seq !== mentionSeq || !mentionState) return;
    const merged = incoming.length > 0 ? mergePersonOptions(peopleCatalog, incoming) : peopleCatalog;
    const nextOptions = filterMentionOptions(merged, mentionState.query);
    mentionState.options = nextOptions;
    mentionState.active = Math.min(mentionState.active, Math.max(0, nextOptions.length - 1));
    mentionPopup?.update(nextOptions, mentionState.active);
  }, 180);
};

const paintDetail = (): void => {
  closeMentionMenu();
  const detailSeq = attachments.begin();
  pencilEntries = [];
  detailScroll.replaceChildren();
  detailFooter.replaceChildren();
  detailFooter.classList.add('oc-hidden');
  if (!selected) {
    detailPane.classList.add('oc-hidden');
    if (connected) listPane.classList.remove('oc-hidden');
    return;
  }
  detailPane.classList.remove('oc-hidden');
  listPane.classList.add('oc-hidden');

  const item = selected;
  const top = el('div', 'oc-detail-top');
  mountButton(top, {
    label: 'Back',
    variant: 'ghost',
    size: 'xs',
    onClick: () => {
      selected = null;
      inlineEdit = null;
      inlineError = null;
      inlineSaving = false;
      paintDetail();
      paintList();
      if (connected) listPane.classList.remove('oc-hidden');
    },
  });
  const keyWrap = el('div', 'oc-detail-key');
  if (item.state?.name) {
    const stateButton = el('button', 'oc-state-pill-button') as HTMLButtonElement;
    stateButton.type = 'button';
    stateButton.title = 'Change state';
    stateButton.setAttribute('aria-label', `Change state (currently ${item.state.name})`);
    stateButton.style.setProperty('--oc-state-color', stateLook(item.state.category).color);
    stateButton.append(statePill(item.state.category, item.state.name), svgNode(CHEVRON_DOWN_ICON, 'oc-state-pill-chevron'));
    stateButton.addEventListener('click', () => void openStateMenu(item, stateButton));
    keyWrap.append(stateButton);
  }
  keyWrap.append(el('span', 'oc-detail-key-code', item.identifier));
  top.append(keyWrap);
  const registerPencil = (field: EditableField, button: HTMLButtonElement): HTMLButtonElement => {
    pencilEntries.push({ field, button });
    return button;
  };
  const headActions = el('div', 'oc-detail-head-actions');
  registerPencil('summary', iconButton(headActions, 'Edit title', PENCIL_ICON, () => void openInlineEdit(item, 'summary')));
  iconButton(headActions, 'Refresh issue', REFRESH_ICON, () => {
    previewCache.invalidate(item.identifier);
    attachments.invalidate(item.identifier);
    inlineMeta = null;
    inlineMetaKey = null;
    metaFailed.delete(item.identifier);
    void selectItem(item.identifier);
  });
  iconButton(headActions, 'Copy issue link', COPY_ICON, () => void copyIssueLink());
  if (item.url) {
    const provider = el('button', 'oc-provider-link') as HTMLButtonElement;
    provider.type = 'button';
    provider.title = 'Open in Jira Data Center';
    provider.append(el('span', 'oc-provider-label', 'Jira Data Center'), svgNode(EXTERNAL_ICON));
    provider.addEventListener('click', () => {
      if (item.url) void host.openUrl(item.url);
    });
    headActions.append(provider);
  }
  top.append(headActions);
  detailScroll.append(top);
  if (inlineEdit?.field === 'summary') {
    detailScroll.append(renderInlineFieldEditor('summary', inlineEdit));
  } else {
    detailScroll.append(el('h2', 'oc-detail-title', item.title));
  }

  const editButtonFor = (field: EditableField): HTMLButtonElement => registerPencil(field, fieldPencilButton(
    `Edit ${inlineFieldLabel(field).toLowerCase()}`,
    (anchor) => {
      if (isPopoverField(field)) void openPopoverField(item, field, anchor);
      else void openInlineEdit(item, field);
    },
  ));
  const rows = el('dl', 'oc-detail-rows');
  for (const row of detailMetaRows(item)) {
    const dt = el('dt', undefined, row.label);
    const dd = el('dd');
    const editableField = inlineFieldForRow(row);
    if (editableField && !isPopoverField(editableField) && inlineEdit?.field === editableField) {
      dd.append(renderInlineFieldEditor(editableField, inlineEdit));
      rows.append(dt, dd);
      continue;
    }
    if (row.kind === 'parent') {
      dd.append(relatedButton(row.item, (id) => void selectItem(id)));
    } else if (row.kind === 'assignee') {
      const valueWrap = el('span', 'oc-meta-value');
      if (row.name) valueWrap.append(personNode(row.name, row.avatarUrl));
      else valueWrap.append(el('span', 'oc-muted', 'Unassigned'));
      if (editableField) valueWrap.append(editButtonFor(editableField));
      dd.append(valueWrap);
    } else if (row.kind === 'labels') {
      const valueWrap = el('span', 'oc-meta-value');
      if (row.labels.length > 0) {
        const wrap = el('span', 'oc-labels');
        for (const label of row.labels) {
          const chip = el('span', 'oc-label');
          chip.append(el('span', 'oc-label-dot'), el('span', undefined, label));
          wrap.append(chip);
        }
        valueWrap.append(wrap);
      } else {
        valueWrap.append(el('span', 'oc-muted', 'None'));
      }
      if (editableField) valueWrap.append(editButtonFor(editableField));
      dd.append(valueWrap);
    } else {
      const valueWrap = el('span', 'oc-meta-value');
      valueWrap.append(el('span', row.value === 'None' ? 'oc-muted' : undefined, row.value));
      if (editableField) valueWrap.append(editButtonFor(editableField));
      dd.append(valueWrap);
    }
    rows.append(dt, dd);
  }
  const branchHint = branchHintFor(item);
  rows.append(el('dt', undefined, 'Branch'));
  const branchDd = el('dd');
  const branchWrap = el('span', 'oc-branch');
  branchWrap.append(el('code', undefined, branchHint));
  mountButton(branchWrap, {
    label: 'Copy',
    variant: 'ghost',
    size: 'xs',
    onClick: () => void copyBranch(),
  });
  branchDd.append(branchWrap);
  rows.append(branchDd);
  detailScroll.append(rows);

  const descriptionWrap = el('div', 'oc-description-wrap');
  if (inlineEdit?.field === 'description') {
    descriptionWrap.append(renderInlineFieldEditor('description', inlineEdit));
  } else {
    const description = (item.description ?? '').trim();
    if (description !== '') {
      const body = el('div', 'oc-description oc-md');
      body.append(renderMarkdown(document, description));
      decorateMentionLinks(body, resolveMentionPerson);
      descriptionWrap.append(body);
    } else {
      descriptionWrap.append(el('p', 'oc-muted', 'No description.'));
    }
    descriptionWrap.append(registerPencil('description', fieldPencilButton('Edit description', () => void openInlineEdit(item, 'description'))));
  }
  detailScroll.append(descriptionWrap);

  const attachmentsSection = el('section', 'oc-detail-section oc-hidden');
  const attachmentsTitle = el('h3', 'oc-detail-section-title', 'Attachments');
  const attachmentsBody = el('div', 'oc-attachments');
  attachmentsSection.append(attachmentsTitle, attachmentsBody);
  detailScroll.append(attachmentsSection);

  const children = item.children ?? [];
  if (children.length > 0) {
    const section = el('section', 'oc-detail-section');
    const title = el('h3', 'oc-detail-section-title', 'Sub-issues');
    const progress = childrenProgress(item);
    if (progress) {
      title.append(el('span', 'oc-section-count', progress.more ? `${progress.total}+` : `${progress.done}/${progress.total}`));
    }
    section.append(title);
    const childList = el('ul', 'oc-children');
    for (const child of children) {
      const row = el('li');
      row.append(relatedButton(child, (id) => void selectItem(id)));
      childList.append(row);
    }
    section.append(childList);
    if (item.childrenMore && item.url) {
      const openAll = el('button', 'oc-link-btn', 'Open all sub-issues in Jira') as HTMLButtonElement;
      openAll.type = 'button';
      openAll.addEventListener('click', () => {
        if (item.url) void host.openUrl(item.url);
      });
      section.append(openAll);
    }
    detailScroll.append(section);
  }

  const comments = item.comments ?? [];
  const section = el('section', 'oc-detail-section');
  const title = el('h3', 'oc-detail-section-title', 'Comments');
  if (comments.length > 0) title.append(el('span', 'oc-section-count', commentsCountLabel(comments.length)));
  section.append(title);
  if (comments.length === 0) {
    section.append(el('p', 'oc-muted', 'No comments yet.'));
  } else {
    const commentList = el('div', 'oc-comments');
    for (const comment of comments) {
      const article = el('article', 'oc-comment');
      const head = el('div', 'oc-comment-head');
      head.append(personNode(comment.author?.name ?? 'Unknown', comment.author?.avatarUrl ?? null));
      const time = ageOf(comment.createdAt ?? undefined);
      if (time !== '') head.append(el('span', 'oc-comment-time', time));
      article.append(head);
      const body = el('div', 'oc-comment-body oc-md');
      body.append(renderMarkdown(document, comment.body ?? ''));
      decorateMentionLinks(body, resolveMentionPerson);
      article.append(body);
      commentList.append(article);
    }
    section.append(commentList);
  }
  if (connected) {
    const form = el('div', 'oc-comment-form');
    if (commentError) form.append(el('p', 'oc-edit-error', commentError));
    const fieldWrap = el('div');
    form.append(fieldWrap);
    let postHandle: ReturnType<typeof mountButton>;
    mountTextField(fieldWrap, {
      label: 'Leave a comment',
      value: commentDraft,
      multiline: true,
      rows: 3,
      placeholder: 'Write a comment in Markdown — @ to mention',
      helper: 'Markdown is converted to Jira wiki markup when posted.',
      disabled: commentPosting,
      onChange: (value) => {
        commentDraft = value;
        postHandle.update({ disabled: commentPosting || value.trim() === '' });
      },
    });
    const mentionPreview = el('div', 'oc-mention-preview oc-hidden');
    form.append(mentionPreview);
    const paintCommentMentions = (): void => {
      for (const name of [...commentMentions.keys()]) {
        if (!commentDraft.includes(`@${name}`)) commentMentions.delete(name);
      }
      mentionPreview.replaceChildren();
      if (commentMentions.size === 0) {
        mentionPreview.classList.add('oc-hidden');
        return;
      }
      mentionPreview.classList.remove('oc-hidden');
      mentionPreview.append(el('span', 'oc-chip-label', 'Mentions'));
      for (const [name, username] of commentMentions) {
        const person = resolveMentionPerson(username);
        const chip = el('span', 'oc-mention-chip');
        chip.title = `${name} (${username})`;
        chip.append(avatarNode(person.name, person.avatarUrl ?? null, 'oc-avatar-sm'), el('span', 'oc-mention-chip-name', `@${person.name}`));
        mentionPreview.append(chip);
      }
    };
    paintCommentMentions();
    const commentTextarea = fieldWrap.querySelector('textarea');
    if (commentTextarea) {
      const area = commentTextarea;
      area.addEventListener('input', () => {
        paintCommentMentions();
        const caret = area.selectionStart ?? commentDraft.length;
        const match = mentionQueryAtCaret(commentDraft, caret);
        if (!match) {
          closeMentionMenu();
          return;
        }
        showMentionMenu(area, match.start, match.query);
      });
      area.addEventListener('keydown', (event) => {
        if (!mentionState) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const count = mentionState.options.length;
          if (count === 0) return;
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          mentionState.active = (mentionState.active + delta + count) % count;
          mentionPopup?.update(mentionState.options, mentionState.active);
        } else if (event.key === 'Enter' || event.key === 'Tab') {
          if (mentionState.options.length === 0) return;
          event.preventDefault();
          const option = mentionState.options[mentionState.active] ?? mentionState.options[0];
          if (option) insertMention(area, option);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          closeMentionMenu();
        }
      });
    }
    const actions = el('div', 'oc-comment-actions');
    postHandle = mountButton(actions, {
      label: 'Post comment',
      size: 'xs',
      loading: commentPosting,
      disabled: commentPosting || commentDraft.trim() === '',
      onClick: () => void postComment(item),
    });
    form.append(actions);
    section.append(form);
  }
  detailScroll.append(section);

  detailFooter.replaceChildren();
  detailFooter.classList.remove('oc-hidden');
  mountButton(detailFooter, {
    label: 'Start work',
    variant: 'default',
    size: 'xs',
    disabled: !connected,
    onClick: () => void startWork(),
  });
  mountButton(detailFooter, {
    label: 'Link to chat',
    variant: 'outline',
    size: 'xs',
    disabled: !connected,
    onClick: () => {
      if (!connected || !selected) return;
      void host.attach(chipOf(selected)).catch(() => {
        if (selected) void host.compose({ text: selected.url, mode: 'append' });
      });
    },
  });
  mountButton(detailFooter, {
    label: 'Summarize',
    variant: 'ghost',
    size: 'xs',
    disabled: !selected,
    onClick: () => void summarizeToChat(),
  });
  syncPencilVisibility();
  void ensureEditMeta(item);
  void attachments.load(item, attachmentsSection, attachmentsTitle, attachmentsBody, detailSeq);
};

const copyBranch = async (): Promise<void> => {
  if (!selected) return;
  const hint = branchHintFor(selected);
  try {
    await host.writeClipboard(hint);
    await host.toast({ kind: 'success', message: `Copied ${hint}` });
    return;
  } catch {
    // fall through to the composer
  }
  try {
    await navigator.clipboard.writeText(hint);
    await host.toast({ kind: 'success', message: `Copied ${hint}` });
  } catch {
    void host.compose({ text: hint, mode: 'append' }).catch(() => {});
  }
};

const startWork = async (): Promise<void> => {
  if (!connected || !selected) return;
  const item = selected;
  const hint = branchHintFor(item);
  try {
    const started = await host.startSession({
      ...chipOf(item),
      worktree: { kind: 'new', name: hint },
      navigation: 'open',
    });
    if (started.sessionId === null) {
      throw new Error(`Worktree ${started.directory} was created, but the session could not start (${started.failure}).`);
    }
    await host.toast({
      kind: started.linked === false ? 'info' : 'success',
      message: started.linked === false ? `Started ${hint}, but the issue link was not saved` : `Started ${hint}`,
    });
  } catch {
    await copyBranch();
  }
};

const summarizeToChat = async (): Promise<void> => {
  if (!selected) return;
  const item = selected;
  const text = summarizeForChat(item);
  try {
    await host.compose({ text, mode: 'append' });
    await host.toast({ kind: 'success', message: `Added ${item.identifier} to the composer` });
  } catch {
    try {
      await host.attach(chipOf(item));
    } catch {
      await host.toast({ kind: 'error', message: 'Could not insert summary' }).catch(() => {});
    }
  }
};

const read = async (append: boolean): Promise<void> => {
  if (append && loading) return;
  const seq = ++requestSeq;
  loading = true;
  showError(null);
  spinnerBox.classList.remove('oc-hidden');
  paintList();
  try {
    const personUsername = selectedPersonUsername();
    const personClause = personUsername === null ? null : `assignee = "${escapeJqlValue(personUsername)}"`;
    const requestQuery = personClause === null
      ? query
      : (query !== null && query.trim() !== '' ? `${query} ${personClause}` : personClause);
    const peopleMode = peopleFilter === 'created'
      ? 'created'
      : (peopleFilter === 'any' || personUsername !== null ? 'any' : 'me');
    const answer = await host.tracker.list({
      ...(requestQuery !== null ? { query: requestQuery } : {}),
      ...(append && cursor !== null ? { cursor } : {}),
      state: stateFilter,
      people: peopleMode,
      priority: 'all',
      ...(projectFilter !== null ? { containerId: projectFilter } : {}),
    });
    if (seq !== requestSeq) return;
    if (!answer.connected) {
      connected = false;
      items = [];
      cursor = null;
      hasMore = false;
      paintStatus();
      paintList();
      return;
    }
    if (!append) items = [];
    const known = new Set(items.map((item) => item.id));
    items = [...items, ...answer.items.filter((item) => !known.has(item.id))];
    cursor = answer.cursor;
    hasMore = answer.hasMore;
    if (items[0]?.url) knownIssueUrl = items[0].url;
    absorbProjectsFromItems();
    void loadProjectCatalog();
    void loadPeopleCatalog();
  } catch (error) {
    if (seq !== requestSeq) return;
    if (!append) items = [];
    cursor = null;
    hasMore = false;
    showError(errorText(error));
  } finally {
    if (seq === requestSeq) {
      loading = false;
      spinnerBox.classList.add('oc-hidden');
      paintList();
    }
  }
};

const reload = async (): Promise<void> => {
  if (reloadTimer) {
    clearTimeout(reloadTimer);
    reloadTimer = null;
  }
  selected = null;
  inlineEdit = null;
  inlineError = null;
  inlineSaving = false;
  commentDraft = '';
  commentMentions.clear();
  commentPosting = false;
  commentError = null;
  paintDetail();
  await read(false);
};

const selectItem = async (identifier: string): Promise<void> => {
  const previousId = selected?.identifier ?? null;
  paintList();
  try {
    const answer = await host.tracker.get(identifier);
    if (!answer.connected) {
      connected = false;
      selected = null;
      paintStatus();
    } else {
      selected = answer.item;
      if (selected?.url) knownIssueUrl = selected.url;
      if (selected && selected.identifier !== previousId) {
        inlineEdit = null;
        inlineError = null;
        inlineSaving = false;
        inlineMeta = null;
        inlineMetaKey = null;
        commentDraft = '';
        commentMentions.clear();
        commentPosting = false;
        commentError = null;
      }
      if (!selected) {
        inlineEdit = null;
        inlineError = null;
        showError(`Jira issue ${identifier} was not found or is not visible.`);
      }
    }
  } catch (error) {
    selected = null;
    inlineEdit = null;
    inlineError = null;
    showError(errorText(error));
  }
  paintDetail();
  paintList();
};

let paletteClose: (() => void) | null = null;

const closeDetailPane = (): void => {
  selected = null;
  inlineEdit = null;
  inlineError = null;
  inlineSaving = false;
  closeMentionMenu();
  paintDetail();
  paintList();
  if (connected) listPane.classList.remove('oc-hidden');
  listBox.focus();
};

const refreshIssues = (): void => {
  previewCache.clear();
  projectServiceTried = false;
  peopleServiceTried = false;
  if (selected) {
    inlineMeta = null;
    inlineMetaKey = null;
    metaFailed.delete(selected.identifier);
    void selectItem(selected.identifier);
    return;
  }
  void reload();
};

const buildPaletteItems = (): PaletteItem[] => {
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
  const fieldEntries: Array<{ field: EditableField; label: string; hint: string }> = [
    { field: 'summary', label: 'Edit title', hint: 'Summary' },
    { field: 'description', label: 'Edit description', hint: 'Markdown' },
    { field: 'priority', label: 'Edit priority', hint: priorityLabel },
    { field: 'assignee', label: 'Edit assignee', hint: meta?.assigneeLabel ?? '' },
    { field: 'labels', label: 'Edit labels', hint: meta?.labels ?? '' },
    { field: 'dueDate', label: 'Edit due date', hint: meta?.dueDate ?? '' },
    { field: 'components', label: 'Edit components', hint: '' },
    { field: 'fixVersions', label: 'Edit fix versions', hint: '' },
    { field: 'storyPoints', label: 'Edit story points', hint: meta?.storyPoints?.value ?? '' },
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
      label: 'Start work',
      hint: 'Create worktree and session',
      group: 'Actions',
      run: () => void startWork(),
    });
    push({
      id: 'link-chat',
      label: 'Link to chat',
      hint: item.identifier,
      group: 'Actions',
      run: () => {
        if (!connected || !selected) return;
        void host.attach(chipOf(selected)).catch(() => {
          if (selected) void host.compose({ text: selected.url, mode: 'append' });
        });
      },
    });
  }
  push({
    id: 'summarize',
    label: 'Summarize issue to chat',
    hint: item.identifier,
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
        if (item.url) void host.openUrl(item.url);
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

const openPalette = (): void => {
  if (paletteClose) return;
  paletteClose = openCommandPalette(buildPaletteItems(), () => {
    paletteClose = null;
  });
};

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.altKey) return;
  if (paletteClose) return;
  if (attachments.isLightboxOpen()) return;
  if (isTypingTarget(event.target)) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('.oc-sdk-popup, .oc-palette, .oc-filters')) return;

  if (event.key === '/' && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    openPalette();
    return;
  }
  if (event.key === 'Escape' && selected) {
    event.preventDefault();
    closeDetailPane();
    return;
  }
  if (!selected && items.length > 0 && event.target !== listBox && listKeys.has(event.key)) {
    if (event.key === 'Enter') {
      const currentId = activeRowId ?? items[0]?.identifier ?? null;
      const item = items.find((entry) => entry.identifier === currentId) ?? items[0];
      if (item) {
        event.preventDefault();
        void selectItem(item.identifier);
      }
      return;
    }
    if (moveListActive(event.key)) event.preventDefault();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.altKey) return;
  const mod = event.ctrlKey || event.metaKey;
  if (!mod || !event.shiftKey) return;
  if (!selected || detailPane.classList.contains('oc-hidden')) return;
  const key = event.key.toLowerCase();
  if (key === 'o') {
    if (!connected || !selected.url) return;
    event.preventDefault();
    void host.openUrl(selected.url);
  } else if (key === 'c') {
    event.preventDefault();
    void copyBranch();
  } else if (key === 's') {
    if (!connected || !selected) return;
    event.preventDefault();
    void startWork();
  }
});

host.onReady((context: HostReadyContext) => {
  ready = true;
  applyHostReady(context, document.documentElement);
  connected = context.connection.connected;
  accountName = context.connection.connected ? context.connection.account : null;
  paintStatus();
  void host.tracker.filters().then((answer) => {
    stateSelect.update({ options: stateOptionsOf(answer.stateFilters), value: stateFilter });
  }).catch(() => {});
  void hydrateRecent();
  void hydrateSavedFilters();
  void hydrateRecentPeople();
  void reload();
});

window.addEventListener('pagehide', () => attachments.dispose(), { once: true });

host.onConnection((connection) => {
  connected = connection.connected;
  accountName = connection.connected ? connection.account : null;
  paintStatus();
  applyButton.update({ disabled: !connected || !!latestPreview.warning || !latestPreview.jql });
  void hydrateRecent();
  void hydrateSavedFilters();
  void hydrateRecentPeople();
  if (!connection.connected) {
    closeSaveFilter();
    items = [];
    cursor = null;
    hasMore = false;
    selected = null;
    paintList();
    paintDetail();
    return;
  }
  if (ready) void reload();
});
