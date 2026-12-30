// Scope, saved quick-filter and preset helpers. Pure data only.

export type GroupedSelectOption = { id: string; label: string; hint?: string; disabled?: boolean };

// Selects in the panel are flat lists; a disabled option renders as a group
// header that keyboard navigation skips (SDK skips disabled options).
export const groupSelectOptions = (
  groups: ReadonlyArray<{ id: string; label: string; options: readonly GroupedSelectOption[] }>,
): GroupedSelectOption[] => {
  const options: GroupedSelectOption[] = [];
  for (const group of groups) {
    if (group.options.length === 0) continue;
    options.push({ id: `group:${group.id}`, label: group.label, disabled: true });
    options.push(...group.options);
  }
  return options;
};

export const hasActivePanelFilters = (state: {
  project: string | null;
  state: string;
  people: string;
  search: string;
  activePreset: string | null;
  activeSavedFilter: string | null;
}): boolean => (
  state.project !== null
  || state.state !== 'all'
  || state.people !== 'any'
  || state.search.trim() !== ''
  || state.activePreset !== null
  || state.activeSavedFilter !== null
);

export type ProjectOption = { id: string; label: string; hint?: string };

export const isProjectScope = (id: string | null | undefined): boolean => typeof id === 'string' && /^[A-Z][A-Z0-9_]+$/.test(id);
export const isBoardScope = (id: string | null | undefined): boolean => typeof id === 'string' && /^board-\d+$/.test(id);
export const isSprintScope = (id: string | null | undefined): boolean => typeof id === 'string' && /^sprint-\d+$/.test(id);
export const isFilterScope = (id: string | null | undefined): boolean => typeof id === 'string' && /^filter-\d+$/.test(id);

// Project filter options use the project key as the compact trigger label and
// the project name as the popup hint. Only real Jira project keys are kept.
export const projectOptionsFrom = (
  containers: ReadonlyArray<{ id?: string | null; key?: string | null; name?: string | null }>,
): ProjectOption[] => {
  const options = new Map<string, ProjectOption>();
  for (const container of containers) {
    const key = typeof container.key === 'string' ? container.key.trim().toUpperCase() : '';
    const id = key !== '' ? key : (typeof container.id === 'string' ? container.id.trim().toUpperCase() : '');
    if (!/^[A-Z][A-Z0-9_]+$/.test(id)) continue;
    const name = typeof container.name === 'string' ? container.name.trim() : '';
    options.set(id, { id, label: id, ...(name !== '' && name !== id ? { hint: name } : {}) });
  }
  return [...options.values()].sort((left, right) => left.label.localeCompare(right.label) || (left.hint ?? '').localeCompare(right.hint ?? ''));
};

export const scopeOptionsFrom = (
  containers: ReadonlyArray<{
    id?: string | null;
    key?: string | null;
    name?: string | null;
    kind?: string | null;
    parent?: { id?: string | null; key?: string | null; name?: string | null } | null;
  }>,
): ProjectOption[] => {
  const options = new Map<string, ProjectOption>();
  for (const container of containers) {
    const kind = container.kind === 'board' || container.kind === 'sprint' ? container.kind : 'project';
    const rawId = typeof container.id === 'string' ? container.id.trim() : '';
    const name = typeof container.name === 'string' ? container.name.trim() : '';
    if (kind === 'project') {
      const key = typeof container.key === 'string' ? container.key.trim().toUpperCase() : '';
      const id = key !== '' ? key : rawId.toUpperCase();
      if (!isProjectScope(id)) continue;
      options.set(id, { id, label: id, ...(name !== '' && name !== id ? { hint: name } : {}) });
      continue;
    }
    const id = kind === 'board' ? rawId.toLowerCase() : rawId.toLowerCase();
    if (!(kind === 'board' ? isBoardScope(id) : isSprintScope(id))) continue;
    const label = name !== '' ? name : id;
    const parentName = container.parent && typeof container.parent.name === 'string' ? container.parent.name.trim() : '';
    const hint = parentName !== '' ? parentName : (kind === 'board' ? 'Board' : 'Active sprint');
    options.set(id, { id, label, ...(hint !== '' && hint !== label ? { hint } : {}) });
  }
  return [...options.values()].sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id));
};

export const mergeProjectOptions = (
  current: readonly ProjectOption[],
  incoming: readonly ProjectOption[],
): ProjectOption[] => {
  const options = new Map<string, ProjectOption>();
  for (const option of current) options.set(option.id, option);
  for (const option of incoming) {
    const previous = options.get(option.id);
    options.set(option.id, { ...previous, ...option });
  }
  return [...options.values()].sort((left, right) => left.label.localeCompare(right.label) || (left.hint ?? '').localeCompare(right.hint ?? ''));
};

export type SavedQuickFilterPerson = { username: string; name: string };

export type SavedQuickFilter = {
  id: string;
  name: string;
  people: string;
  person: SavedQuickFilterPerson | null;
  state: string;
  query: string;
  project: ProjectOption | null;
};

export const MAX_SAVED_FILTERS = 12;

export const savedFiltersKey = (accountName: string | null): string => `jira:quick-filters:${accountName?.trim() || 'anon'}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const parseSavedQuickFilters = (value: unknown): SavedQuickFilter[] => {
  if (!Array.isArray(value)) return [];
  const result: SavedQuickFilter[] = [];
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const name = typeof entry.name === 'string'
      ? entry.name.trim().replace(/\s+/g, ' ').slice(0, 60)
      : '';
    if (name === '' || names.has(name.toLowerCase())) continue;
    const people = entry.people === 'created' || entry.people === 'any' || entry.people === 'me' ? entry.people : 'me';
    const state = typeof entry.state === 'string' && entry.state.trim() !== '' ? entry.state.trim().slice(0, 40) : 'open';
    const query = typeof entry.query === 'string' ? entry.query.slice(0, 300) : '';
    let person: SavedQuickFilterPerson | null = null;
    if (isRecord(entry.person)) {
      const username = typeof entry.person.username === 'string' ? entry.person.username.trim().slice(0, 128) : '';
      const display = typeof entry.person.name === 'string' ? entry.person.name.trim().slice(0, 256) : '';
      if (username !== '') person = { username, name: display !== '' ? display : username };
    }
    let project: ProjectOption | null = null;
    if (isRecord(entry.project)) {
      const rawId = typeof entry.project.id === 'string' ? entry.project.id.trim() : '';
      const lower = rawId.toLowerCase();
      const normalized = lower.startsWith('board-') || lower.startsWith('sprint-') || lower.startsWith('filter-')
        ? lower
        : rawId.toUpperCase();
      const valid = isProjectScope(normalized) || isBoardScope(normalized) || isSprintScope(normalized) || isFilterScope(normalized);
      if (valid) {
        const hint = typeof entry.project.hint === 'string' && entry.project.hint.trim() !== ''
          ? entry.project.hint.trim().slice(0, 256)
          : '';
        const rawLabel = typeof entry.project.label === 'string' ? entry.project.label.trim().slice(0, 256) : '';
        const label = isProjectScope(normalized) ? normalized : (rawLabel !== '' ? rawLabel : normalized);
        project = { id: normalized, label, ...(hint !== '' && hint !== normalized ? { hint } : {}) };
      }
    }
    let id = typeof entry.id === 'string' ? entry.id.trim().slice(0, 120) : '';
    if (id === '' || ids.has(id)) {
      let suffix = result.length + 1;
      while (ids.has(`saved-${suffix}`)) suffix += 1;
      id = `saved-${suffix}`;
    }
    names.add(name.toLowerCase());
    ids.add(id);
    result.push({ id, name, people, person, state, query, project });
    if (result.length >= MAX_SAVED_FILTERS) break;
  }
  return result;
};

export const upsertSavedQuickFilter = (
  list: readonly SavedQuickFilter[],
  filter: SavedQuickFilter,
): { list: SavedQuickFilter[]; saved: SavedQuickFilter; replaced: boolean } => {
  const index = list.findIndex((entry) => entry.name.toLowerCase() === filter.name.toLowerCase());
  if (index >= 0) {
    const existing = list[index]!;
    const saved = { ...filter, id: existing.id, name: filter.name.trim() };
    const next = [...list];
    next[index] = saved;
    return { list: next, saved, replaced: true };
  }
  const saved = { ...filter, name: filter.name.trim() };
  return { list: [...list, saved].slice(0, MAX_SAVED_FILTERS), saved, replaced: false };
};

export const removeSavedQuickFilter = (
  list: readonly SavedQuickFilter[],
  id: string,
): SavedQuickFilter[] => list.filter((entry) => entry.id !== id);

export const PRESET_DEFS = [
  { id: 'my-open', label: 'My open', people: 'me', state: 'open', query: '' },
  { id: 'in-progress', label: 'In progress', people: 'me', state: 'in-progress', query: '' },
  { id: 'my-bugs', label: 'My bugs', people: 'me', state: 'open', query: 'my open bugs' },
] as const;

export type PresetId = (typeof PRESET_DEFS)[number]['id'];
export type PanelFilterSnapshot = {
  project: string | null;
  state: string;
  people: string;
  search: string;
};

export const quickFilterMatchesSnapshot = (
  filter: Pick<SavedQuickFilter, 'people' | 'person' | 'state' | 'query' | 'project'>,
  snapshot: PanelFilterSnapshot,
): boolean => {
  if (snapshot.project !== (filter.project?.id ?? null)) return false;
  if (snapshot.state !== filter.state) return false;
  const people = filter.person ? `user:${filter.person.username}` : filter.people;
  if (snapshot.people !== people) return false;
  return snapshot.search.trim() === filter.query.trim();
};

export const presetMatchesSnapshot = (
  preset: { people: string; state: string; query?: string | null },
  snapshot: PanelFilterSnapshot,
): boolean => (
  snapshot.project === null
  && snapshot.people === preset.people
  && snapshot.state === preset.state
  && snapshot.search.trim() === (preset.query ?? '').trim()
);

export const PRESET_LABELS: ReadonlySet<string> = new Set(PRESET_DEFS.map((preset) => preset.label));

export const presetToFilters = (id: string): { people: string; state: string; query: string; jql: string | null } => {
  const found = PRESET_DEFS.find((preset) => preset.id === id);
  if (!found) throw new Error(`Unknown preset: ${id}`);
  return {
    people: found.people,
    state: found.state,
    query: found.query,
    jql: found.id === 'my-bugs' ? 'assignee = currentUser() AND statusCategory != Done AND issuetype = Bug' : null,
  };
};

