// Scope/state/people filters, catalogs, saved views and quick presets for the
// Jira panel. Owns filter state and UI; search text lives in search.ts.

import type { GuestTrackerItemSummary, HostClient, JsonValue } from '@openchamber/sdk';
import { mountButton, mountSelect, mountTextField } from '@openchamber/sdk/ui';

import {
  groupSelectOptions,
  hasActivePanelFilters,
  isBoardScope,
  isFilterScope,
  isProjectScope,
  isSprintScope,
  MAX_SAVED_FILTERS,
  mergePersonOptions,
  mergeProjectOptions,
  parsePanelLastView,
  parseSavedQuickFilters,
  panelLastViewKey,
  personOptionsFrom,
  presetMatchesSnapshot,
  quickFilterMatchesSnapshot,
  projectOptionsFrom,
  scopeOptionsFrom,
  removeSavedQuickFilter,
  savedFiltersKey,
  upsertSavedQuickFilter,
  type PersonOption,
  type ProjectOption,
  type PanelLastView,
  type SavedQuickFilter,
  type SavedQuickFilterPerson,
  PEOPLE_OPTIONS,
  PRESET_DEFS,
  presetToFilters,
  stateOptionsOf,
} from '../model/index.ts';
import { mountGroupedSelect, type GroupedSelectOption } from '../ui/select.ts';
import type { PanelClient } from '../client/api.ts';
import { rawJqlFromQuery } from '../../src/shared/jql.ts';
import type { EditBoardScopesData } from '../../src/shared/edit-contract.ts';
import { el, iconButton, REFRESH_ICON } from '../ui/dom.ts';

export type FiltersControllerOptions = {
  parent: HTMLElement;
  api: PanelClient;
  storage: HostClient['storage'];
  isConnected: () => boolean;
  getAccountName: () => string | null;
  getIssueUrl: () => string | null;
  getItems: () => readonly GuestTrackerItemSummary[];
  getSearch: () => string;
  setSearchValue: (value: string) => void;
  clearSearch: () => void;
  refreshPreview: () => void;
  toast: (options: { kind: 'info' | 'success' | 'error'; message: string; copy?: { text: string } }) => Promise<void>;
  onReload: () => void;
  onRefresh: () => void;
};

export const createFiltersController = (options: FiltersControllerOptions) => {
  const host = { storage: options.storage, toast: options.toast };
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let stateFilter = 'open';
  let peopleFilter = 'me';
  let projectFilter: string | null = null;
  let projectCatalog: ProjectOption[] = [];
  let scopeBoards: ProjectOption[] = [];
  let scopeSprints: ProjectOption[] = [];
  let scopeProjects: ProjectOption[] = [];
  let scopeQuery = '';
  let scopeSeq = 0;
  let scopeSearchTimer: ReturnType<typeof setTimeout> | null = null;
  let scopeHasMore = false;
  let scopeNextStartAt: number | null = null;
  let scopeLoadingMore = false;
  let favouriteFilters: Array<{ id: string; name: string }> = [];
  let projectServiceTried = false;
  let peopleCatalog: PersonOption[] = [];
  let peopleServiceTried = false;
  let activePreset: string | null = PRESET_DEFS[0]?.id ?? null;
  let savedFilters: SavedQuickFilter[] = [];
  let activeSavedFilter: string | null = null;
  let saveFilterOpen = false;
  let saveFilterName = '';
  let savedFilterSeq = 0;

  const quickHead = el('div', 'oc-quick-head');
  quickHead.append(el('span', 'oc-filter-heading', 'Quick filters'));
  options.parent.append(quickHead);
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
  iconButton(quickActions, 'Refresh issues', REFRESH_ICON, () => options.onRefresh());
  const presetBox = el('div', 'oc-presets');
  options.parent.append(presetBox);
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
      search: options.getSearch(),
      activePreset,
      activeSavedFilter,
    });
  }

  function currentViewIsAlreadySaved(): boolean {
    const snapshot = { project: projectFilter, state: stateFilter, people: peopleFilter, search: options.getSearch() };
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
    options.clearSearch();
    if (saveFilterOpen) closeSaveFilter();
    syncPresetButtons();
    paintSavedFilters();
    persistView();
    void options.onReload();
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

  function lastViewSnapshot(): PanelLastView {
    const project = projectFilter === null
      ? null
      : (() => {
        const found = projectCatalog.find((option) => option.id === projectFilter);
        return found ? { ...found } : { id: projectFilter, label: projectFilter };
      })();
    return {
      project,
      state: stateFilter,
      people: peopleFilter,
      person: selectedPerson(),
      search: options.getSearch().trim().slice(0, 300),
      activePreset,
      activeSavedFilter,
    };
  }

  async function saveLastView(): Promise<void> {
    try {
      await host.storage.set(panelLastViewKey(options.getAccountName()), lastViewSnapshot() as unknown as JsonValue);
    } catch {
      // Last-view persistence is best-effort.
    }
  }

  function persistView(): void {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      void saveLastView();
    }, 120);
  }

  async function flushLastView(): Promise<void> {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    await saveLastView();
  }

  async function restoreLastView(): Promise<void> {
    let parsed: PanelLastView | null = null;
    try {
      parsed = parsePanelLastView(await host.storage.get(panelLastViewKey(options.getAccountName())));
    } catch {
      parsed = null;
    }
    if (!parsed) return;
    if (parsed.project) projectCatalog = mergeProjectOptions(projectCatalog, [parsed.project]);
    projectFilter = parsed.project?.id ?? null;
    stateFilter = parsed.state;
    peopleFilter = parsed.people;
    if (parsed.person) {
      peopleCatalog = mergePersonOptions(
        peopleCatalog,
        personOptionsFrom([{ username: parsed.person.username, name: parsed.person.name }]),
      );
    }
    activePreset = parsed.activePreset;
    if (activePreset && !PRESET_DEFS.some((preset) => preset.id === activePreset)) activePreset = null;
    activeSavedFilter = parsed.activeSavedFilter;
    updateProjectSelect();
    stateSelect.update({ value: stateFilter });
    updatePeopleSelect();
    syncPresetButtons();
    paintSavedFilters();
    options.setSearchValue(parsed.search);
    syncClearButton();
    options.refreshPreview();
  }

  function clearQuickSelection(): void {
    const hadSaved = activeSavedFilter !== null;
    activePreset = null;
    activeSavedFilter = null;
    syncPresetButtons();
    if (hadSaved) paintSavedFilters();
    persistView();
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
    options.setSearchValue(filter.query);
    syncClearButton();
    persistView();
    void options.onReload();
  }

  function removeSavedFilter(id: string): void {
    const target = savedFilters.find((entry) => entry.id === id);
    if (!target) return;
    savedFilters = removeSavedQuickFilter(savedFilters, id);
    if (activeSavedFilter === id) activeSavedFilter = null;
    paintSavedFilters();
    persistView();
    void persistSavedFilters();
    void host.toast({ kind: 'success', message: `Removed quick filter “${target.name}”` }).catch(() => {});
  }

  async function persistSavedFilters(): Promise<void> {
    try {
      await host.storage.set(savedFiltersKey(options.getAccountName()), savedFilters);
    } catch {
      // storage is optional for this view
    }
  }

  const filterRow = el('div', 'oc-filter-row');
  options.parent.append(filterRow);

  const selectedScopeOption = (): ProjectOption | null => {
    if (projectFilter === null) return null;
    const found = projectCatalog.find((option) => option.id === projectFilter);
    return found ? { ...found } : { id: projectFilter, label: projectFilter };
  };

  const withSelectedScope = (options: ProjectOption[], match: (id: string) => boolean): ProjectOption[] => {
    if (projectFilter === null || !match(projectFilter) || options.some((option) => option.id === projectFilter)) {
      return options;
    }
    const selected = selectedScopeOption();
    return selected ? [selected, ...options] : options;
  };

  const projectSelectOptions = (): GroupedSelectOption[] => {
    const defined: ProjectOption[] = [
      { id: 'all', label: 'All projects' },
      ...favouriteFilters.map((filter) => ({
        id: `filter-${filter.id}`,
        label: filter.name,
        hint: 'Favourite filter',
      })),
    ];
    const selected = selectedScopeOption();
    if (selected && isFilterScope(selected.id) && !defined.some((option) => option.id === selected.id)) {
      defined.push({ ...selected, hint: 'Favourite filter' });
    }
    return groupSelectOptions([
      { id: 'defined-projects', label: 'Defined filters', options: defined },
      { id: 'boards', label: 'Boards', options: withSelectedScope(scopeBoards, isBoardScope) },
      { id: 'sprints', label: 'Active sprints', options: withSelectedScope(scopeSprints, isSprintScope) },
      { id: 'projects', label: 'Projects', options: withSelectedScope(scopeProjects, isProjectScope) },
    ]);
  };
  const updateProjectSelect = (): void => {
    projectSelect.update({
      options: projectSelectOptions(),
      value: projectFilter ?? 'all',
      loadingMore: scopeLoadingMore,
      loadMoreLabel: 'Load more boards',
      onLoadMore: scopeHasMore ? () => loadMoreScopes() : undefined,
    });
  };

  const projectSelect = mountGroupedSelect(filterRow, {
    label: 'Scope',
    value: projectFilter ?? 'all',
    options: projectSelectOptions(),
    searchable: true,
    searchPlaceholder: 'Search projects, boards, sprints',
    onSearch: (value) => scheduleScopeRemoteSearch(value),
    onLoadMore: () => loadMoreScopes(),
    onClose: () => handleScopeClosed(),
    loadMoreLabel: 'Load more boards',
    onChange: (id) => {
      if (id.startsWith('group:')) return;
      applyScopeSelection(id);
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
      void options.onReload();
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
      const issueUrl = options.getIssueUrl();
      if (!issueUrl) return;
      try {
        const answer = await options.api.people({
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
      options.refreshPreview();
      void options.onReload();
    },
  });


  function applyScopeSelection(id: string): void {
    projectFilter = id === 'all' ? null : id;
    projectSelect.update({ value: projectFilter ?? 'all' });
    if (isFilterScope(projectFilter)) {
      stateFilter = 'all';
      peopleFilter = 'any';
      stateSelect.update({ value: stateFilter });
      updatePeopleSelect();
    }
    peopleServiceTried = false;
    clearQuickSelection();
    options.refreshPreview();
    void options.onReload();
  }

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
  options.parent.append(saveFilterBox);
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
    if (!options.isConnected() || !currentFiltersActive() || currentViewIsAlreadySaved()) return;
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
      query: options.getSearch().trim().slice(0, 300),
      project,
    });
    savedFilters = result.list;
    activePreset = null;
    activeSavedFilter = result.saved.id;
    syncPresetButtons();
    paintSavedFilters();
    persistView();
    void persistSavedFilters();
    closeSaveFilter();
    void host.toast({ kind: 'success', message: `${result.replaced ? 'Updated' : 'Saved'} quick filter “${name}”` }).catch(() => {});
  }

  const applyScopePage = (answer: EditBoardScopesData, append: boolean): void => {
    const boards = scopeOptionsFrom(answer.boards);
    const sprints = scopeOptionsFrom(answer.sprints);
    const projects = scopeOptionsFrom(answer.projects);
    if (append) {
      scopeBoards = mergeProjectOptions(scopeBoards, boards);
      scopeSprints = mergeProjectOptions(scopeSprints, sprints);
      scopeProjects = mergeProjectOptions(scopeProjects, projects);
    } else {
      scopeBoards = boards;
      scopeSprints = sprints;
      scopeProjects = projects;
    }
    projectCatalog = mergeProjectOptions(projectCatalog, [...scopeBoards, ...scopeSprints, ...scopeProjects]);
    scopeHasMore = answer.hasMoreBoards;
    scopeNextStartAt = answer.nextBoardStartAt;
  };

  async function loadScopePage(queryText: string, append: boolean): Promise<void> {
    const issueUrl = options.getIssueUrl();
    if (!issueUrl) return;
    const seq = ++scopeSeq;
    const startAt = append ? scopeNextStartAt ?? 0 : 0;
    if (append) {
      scopeLoadingMore = true;
      updateProjectSelect();
    }
    try {
      const answer = await options.api.boardScopes({
        issueUrl,
        ...(queryText !== '' ? { query: queryText } : {}),
        ...(startAt > 0 ? { startAt } : {}),
      });
      if (seq !== scopeSeq) return;
      applyScopePage(answer, append);
    } catch (error) {
      if (seq !== scopeSeq) return;
      if (append) {
        await host.toast({ kind: 'error', message: error instanceof Error ? error.message : String(error) }).catch(() => {});
      } else {
        throw error;
      }
    } finally {
      if (seq === scopeSeq) {
        scopeLoadingMore = false;
        updateProjectSelect();
      }
    }
  }

  function scheduleScopeRemoteSearch(value: string): void {
    if (scopeSearchTimer) clearTimeout(scopeSearchTimer);
    const queryText = value.trim();
    scopeSearchTimer = setTimeout(() => {
      scopeSearchTimer = null;
      scopeQuery = queryText;
      void loadScopePage(queryText, false).catch(() => {});
    }, 180);
  }

  function loadMoreScopes(): void {
    if (!scopeHasMore || scopeNextStartAt === null || scopeLoadingMore) return;
    void loadScopePage(scopeQuery, true).catch(() => {});
  }

  function handleScopeClosed(): void {
    if (scopeQuery === '') return;
    scopeQuery = '';
    void loadScopePage('', false).catch(() => {});
  }

  const absorbProjectsFromItems = (): void => {
    const containers = options.getItems().flatMap((item) => (item.container ? [item.container] : []));
    if (containers.length === 0) return;
    const incoming = projectOptionsFrom(containers);
    const mergedCatalog = mergeProjectOptions(projectCatalog, incoming);
    const mergedProjects = mergeProjectOptions(scopeProjects, incoming);
    const sameCatalog = mergedCatalog.length === projectCatalog.length
      && mergedCatalog.every((option, index) => option.id === projectCatalog[index]?.id && option.hint === projectCatalog[index]?.hint);
    const sameProjects = mergedProjects.length === scopeProjects.length
      && mergedProjects.every((option, index) => option.id === scopeProjects[index]?.id && option.hint === scopeProjects[index]?.hint);
    if (sameCatalog && sameProjects) return;
    projectCatalog = mergedCatalog;
    scopeProjects = mergedProjects;
    updateProjectSelect();
  };

  const loadProjectCatalog = async (): Promise<void> => {
    if (projectServiceTried) return;
    const issueUrl = options.getIssueUrl();
    if (!issueUrl) return;
    projectServiceTried = true;
    const [scopesResult, filtersResult] = await Promise.allSettled([
      options.api.boardScopes({ issueUrl }),
      options.api.filters(issueUrl),
    ]);
    if (scopesResult.status === 'fulfilled') {
      applyScopePage(scopesResult.value, false);
    }
    if (filtersResult.status === 'fulfilled') {
      const next = filtersResult.value.filters.map((filter) => ({ id: filter.id, name: filter.name }));
      favouriteFilters = next;
    }
    updateProjectSelect();
  };

  const loadPeopleCatalog = async (): Promise<void> => {
    if (peopleServiceTried) return;
    const issueUrl = options.getIssueUrl();
    if (!issueUrl) return;
    peopleServiceTried = true;
    try {
      const answer = await options.api.people({
        issueUrl,
        ...peopleProjectParam(),
      });
      const currentSelected = peopleFilter.startsWith('user:')
        ? peopleCatalog.find((option) => option.id === peopleFilter) ?? null
        : null;
      const incoming = personOptionsFrom(answer.people);
      const merged = mergePersonOptions(currentSelected ? [currentSelected] : [], incoming);
      if (merged.length === 0) {
        const derived = personOptionsFrom(options.getItems().flatMap((item) => (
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
        const derived = personOptionsFrom(options.getItems().flatMap((item) => (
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
    void options.onReload();
  };


  const validateSavedFilterSelection = (): void => {
    if (activeSavedFilter && !savedFilters.some((entry) => entry.id === activeSavedFilter)) {
      activeSavedFilter = null;
      syncPresetButtons();
      paintSavedFilters();
    }
  };

  const hydrateSavedFilters = async (): Promise<void> => {
    try {
      savedFilters = parseSavedQuickFilters(await host.storage.get(savedFiltersKey(options.getAccountName())));
    } catch {
      savedFilters = [];
    }
    validateSavedFilterSelection();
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
    options.setSearchValue(preset.query);
    syncClearButton();
    if (preset.jql) {
      void host.toast({ kind: 'info', message: preset.jql, copy: { text: preset.jql } }).catch(() => {});
    }
    persistView();
    await options.onReload();
  };

  const listRequest = (query: string | null): { query?: string; state: string; people: 'any' | 'me' | 'created'; containerId?: string } => {
    if (query !== null && rawJqlFromQuery(query) !== null) {
      return { query: query.trim(), state: 'all', people: 'any' };
    }
    const personUsername = selectedPersonUsername();
    const personClause = personUsername === null ? null : `assignee = "${escapeJqlValue(personUsername)}"`;
    const requestQuery = personClause === null
      ? query
      : (query !== null && query.trim() !== '' ? `${query} ${personClause}` : personClause);
    const peopleMode = peopleFilter === 'created'
      ? 'created'
      : (peopleFilter === 'any' || personUsername !== null ? 'any' : 'me');
    return {
      ...(requestQuery !== null ? { query: requestQuery } : {}),
      state: stateFilter,
      people: peopleMode,
      ...(projectFilter !== null ? { containerId: projectFilter } : {}),
    };
  };

  const onPeopleFound = (incoming: PersonOption[]): void => {
    peopleCatalog = mergePersonOptions(peopleCatalog, incoming);
    updatePeopleSelect();
  };

  const setStateOptions = (stateFilters: readonly string[]): void => {
    stateSelect.update({ options: stateOptionsOf(stateFilters), value: stateFilter });
  };

  const resetCatalogs = (): void => {
    projectServiceTried = false;
    peopleServiceTried = false;
    if (scopeSearchTimer) {
      clearTimeout(scopeSearchTimer);
      scopeSearchTimer = null;
    }
    scopeQuery = '';
    scopeSeq += 1;
    scopeLoadingMore = false;
  };

  return {
    quickActions,
    currentFiltersActive,
    currentViewIsAlreadySaved,
    clearAllFilters,
    applyPreset,
    openSaveFilter,
    closeSaveFilter,
    applyPreviewFilters,
    clearQuickSelection,
    absorbProjectsFromItems,
    loadProjectCatalog,
    loadPeopleCatalog,
    getSelectedPersonUsername: selectedPersonUsername,
    peopleProjectParam,
    getPeopleCatalog: () => peopleCatalog,
    onPeopleFound,
    updatePeopleSelect,
    hydrateSavedFilters,
    validateSavedFilterSelection,
    restoreLastView,
    persistView,
    flushLastView,
    setStateOptions,
    resetCatalogs,
    listRequest,
  };
};

export type FiltersController = ReturnType<typeof createFiltersController>;
