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
  mountSelect,
  mountSpinner,
  mountTextField,
} from '@openchamber/sdk/ui';


import { branchHintFor, summarizeForChat } from '../background/helpers.ts';
import {
  createPreviewCache,
  groupSelectOptions,
  hasActivePanelFilters,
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
  PEOPLE_OPTIONS,
  PRESET_DEFS,
  presetToFilters,
  stateOptionsOf,
} from './view.ts';
import type { MentionPerson } from './mention-chip.ts';
import { mountGroupedSelect, type GroupedSelectOption } from './select.ts';
import { installPanelStyle } from './styles.ts';
import { createPanelClient } from './client.ts';
import { createAttachmentController } from './attachments.ts';
import { createCommentsController } from './comments.ts';
import { createTransitionsController } from './transitions.ts';
import { renderIssueDetail } from './detail.ts';
import { createListController, LIST_KEYS } from './list.ts';
import { createSearchController } from './search.ts';
import {
  createEditingController,
} from './editing.ts';
import { openCommandPalette } from './palette.ts';
import { buildPaletteItems } from './commands.ts';
import { isTypingTarget } from './keyboard.ts';
import {
  el,
  iconButton,
  REFRESH_ICON,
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
let items: GuestTrackerItemSummary[] = [];
let cursor: string | null = null;
let hasMore = false;
let loading = false;
let selected: GuestTrackerItem | null = null;
let requestSeq = 0;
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
    search: searchUi.getSearch(),
    activePreset,
    activeSavedFilter,
  });
}

function currentViewIsAlreadySaved(): boolean {
  const snapshot = { project: projectFilter, state: stateFilter, people: peopleFilter, search: searchUi.getSearch() };
  return PRESET_DEFS.some((preset) => presetMatchesSnapshot(preset, snapshot))
    || savedFilters.some((filter) => quickFilterMatchesSnapshot(filter, snapshot));
}

function syncClearButton(): void {
  const active = currentFiltersActive();
  clearBox.classList.toggle('oc-hidden', !active);
  saveViewButton.update({ disabled: !active || currentViewIsAlreadySaved() });
}

function clearAllFilters(): void {
  projectFilter = null;
  stateFilter = 'all';
  peopleFilter = 'any';
  activePreset = null;
  activeSavedFilter = null;
  projectSelect.update({ value: 'all' });
  stateSelect.update({ value: stateFilter });
  updatePeopleSelect();
  searchUi.clear();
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
  searchUi.setValue(filter.query);
  syncClearButton();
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
    searchUi.refreshPreview();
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
    query: searchUi.getSearch().trim().slice(0, 300),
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

const searchUi = createSearchController({
  parent: filters,
  storage: host.storage,
  previewCache,
  getAccountName: () => accountName,
  isConnected: () => connected,
  getPeopleFilterUsername: () => selectedPersonUsername(),
  clearQuickSelection,
  onReload: () => void reload(),
  onSelect: (identifier) => void selectItem(identifier),
  onApplyJql: (jql) => applyPreviewFilters(jql),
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

const moreBox = el('div', 'oc-more oc-hidden');
listPane.append(moreBox);
const moreButton = mountButton(moreBox, {
  label: 'Show more',
  variant: 'outline',
  size: 'sm',
  disabled: true,
  onClick: () => void read(true),
});

const list = createListController({
  listBox,
  getItems: () => items,
  getSelected: () => selected,
  getLoading: () => loading,
  getHasMore: () => hasMore,
  onSelect: (identifier) => void selectItem(identifier),
  onMoreState: (showMore, isLoading) => {
    moreBox.classList.toggle('oc-hidden', !showMore);
    moreButton.update({ disabled: !showMore || isLoading, loading: isLoading });
  },
});

const paintList = (): void => {
  list.paint();
};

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

const applyPreset = async (id: string): Promise<void> => {
  const preset = presetToFilters(id);
  activePreset = id;
  activeSavedFilter = null;
  syncPresetButtons();
  paintSavedFilters();
  peopleFilter = preset.people === 'created' || preset.people === 'any' ? preset.people : 'me';
  stateFilter = preset.state;
  updatePeopleSelect();
  stateSelect.update({ value: stateFilter });
  searchUi.setValue(preset.query);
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

const resolveMentionPerson = (username: string): MentionPerson => {
  const lower = username.toLowerCase();
  const catalogPerson = peopleCatalog.find((option) => option.id.toLowerCase() === `user:${lower}`);
  if (catalogPerson) return { username, name: catalogPerson.label, avatarUrl: null };
  const currentUser = editing.getCurrentUser();
  if (currentUser && currentUser.username.toLowerCase() === lower) {
    return { username, name: currentUser.name, avatarUrl: null };
  }
  const recentPerson = recentPeople.find((person) => person.username.toLowerCase() === lower);
  if (recentPerson) return { username, name: recentPerson.name, avatarUrl: null };
  return { username, name: username, avatarUrl: null };
};

const editing = createEditingController({
  api,
  isConnected: () => connected,
  getSelected: () => selected,
  getItems: () => items,
  getKnownIssueUrl: () => knownIssueUrl,
  detailScroll,
  loadPeopleCatalog: async () => {
    await loadPeopleCatalog();
  },
  getPeopleCatalog: () => peopleCatalog,
  onPeopleFound: (incoming) => {
    peopleCatalog = mergePersonOptions(peopleCatalog, incoming);
    updatePeopleSelect();
  },
  getPeopleProject: () => peopleProjectParam(),
  getRecentPeople: () => recentPeople,
  rememberPerson: (person) => {
    recentPeople = rememberRecentPerson(recentPeople, person);
    void persistRecentPeople();
  },
  toast: (options) => host.toast(options),
  onRepaint: () => paintDetail(),
  onUpdated: async (item) => {
    await read(false);
    await selectItem(item.identifier);
  },
  invalidatePreview: (identifier) => previewCache.invalidate(identifier),
});

const comments = createCommentsController({
  api,
  toast: (options) => host.toast(options),
  getIssueUrl: () => selected?.url ?? items[0]?.url ?? knownIssueUrl,
  getPeopleProject: () => peopleProjectParam(),
  getPeopleCatalog: () => peopleCatalog,
  loadPeopleCatalog: async () => {
    await loadPeopleCatalog();
  },
  onPeopleFound: (incoming) => {
    peopleCatalog = mergePersonOptions(peopleCatalog, incoming);
    updatePeopleSelect();
  },
  getCurrentUser: () => editing.getCurrentUser(),
  getRecentPeople: () => recentPeople,
  resolvePerson: (username) => resolveMentionPerson(username),
  onRepaint: () => paintDetail(),
  onPosted: async (item) => {
    previewCache.invalidate(item.identifier);
    await selectItem(item.identifier);
  },
});

const transitions = createTransitionsController({
  api,
  isConnected: () => connected,
  toast: (options) => host.toast(options),
  onTransitioned: async (item, targetLabel) => {
    previewCache.invalidate(item.identifier);
    await host.toast({ kind: 'success', message: `Moved ${item.identifier} to ${targetLabel}` });
    await read(false);
    await selectItem(item.identifier);
  },
});

const paintDetail = (): void => {
  renderIssueDetail({
    selected,
    connected,
    editing,
    comments,
    transitions,
    attachments,
    detailPane,
    listPane,
    detailScroll,
    detailFooter,
    resolveMentionPerson,
    openUrl: (url) => void host.openUrl(url),
    onBack: () => {
      selected = null;
      editing.resetEditState();
      paintDetail();
      paintList();
      if (connected) listPane.classList.remove('oc-hidden');
    },
    onSelect: (id) => void selectItem(id),
    onRefresh: (item) => {
      previewCache.invalidate(item.identifier);
      attachments.invalidate(item.identifier);
      editing.invalidateMeta(item.identifier);
      void selectItem(item.identifier);
    },
    onCopyIssueLink: () => void copyIssueLink(),
    onCopyBranch: () => void copyBranch(),
    onStartWork: () => void startWork(),
    onLinkChat: linkSelectedToChat,
    onSummarize: () => void summarizeToChat(),
  });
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
    const query = searchUi.getQuery();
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
  searchUi.cancelReload();
  selected = null;
  editing.resetEditState();
  comments.reset();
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
        editing.resetIssue();
        comments.reset();
      }
      if (!selected) {
        editing.resetEditState();
        showError(`Jira issue ${identifier} was not found or is not visible.`);
      }
    }
  } catch (error) {
    selected = null;
    editing.resetEditState();
    showError(errorText(error));
  }
  paintDetail();
  paintList();
};

let paletteClose: (() => void) | null = null;

const closeDetailPane = (): void => {
  selected = null;
  editing.resetEditState();
  comments.closeMentionMenu();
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
    editing.invalidateMeta(selected.identifier);
    void selectItem(selected.identifier);
    return;
  }
  void reload();
};

const linkSelectedToChat = (): void => {
  if (!connected || !selected) return;
  void host.attach(chipOf(selected)).catch(() => {
    if (selected) void host.compose({ text: selected.url, mode: 'append' });
  });
};

const openPalette = (): void => {
  if (paletteClose) return;
  const paletteItems = buildPaletteItems({
    connected,
    quickActions,
    detailScroll,
    selected,
    inlineMetaKey: editing.inlineMetaKey,
    inlineMeta: editing.inlineMeta,
    pencilEntries: [...editing.pencilEntries],
    currentFiltersActive,
    currentViewIsAlreadySaved,
    refreshIssues,
    applyPreset: (id) => void applyPreset(id),
    clearAllFilters,
    openSaveFilter,
    copyIssueLink: () => void copyIssueLink(),
    copyBranch: () => void copyBranch(),
    startWork: () => void startWork(),
    linkToChat: linkSelectedToChat,
    summarizeToChat: () => void summarizeToChat(),
    closeDetailPane,
    openUrl: (url) => void host.openUrl(url),
  });
  paletteClose = openCommandPalette(paletteItems, () => {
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
  if (!selected && items.length > 0 && event.target !== listBox && LIST_KEYS.has(event.key)) {
    if (event.key === 'Enter') {
      event.preventDefault();
      list.openActive();
      return;
    }
    if (list.moveActive(event.key)) event.preventDefault();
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
  void searchUi.hydrateRecent();
  void hydrateSavedFilters();
  void hydrateRecentPeople();
  void reload();
});

window.addEventListener('pagehide', () => attachments.dispose(), { once: true });

host.onConnection((connection) => {
  connected = connection.connected;
  accountName = connection.connected ? connection.account : null;
  paintStatus();
  searchUi.syncConnection();
  void searchUi.hydrateRecent();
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
