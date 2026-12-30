// Pure helpers for the Jira rail panel: list rows, meta rows, presets, recent
// searches and preview cache. No DOM here so tests can exercise the logic.

import type { GuestTrackerItem, GuestTrackerItemSummary } from '@openchamber/sdk';

export type PanelTone = 'neutral' | 'primary' | 'info' | 'success' | 'warning' | 'error';

export const stateTone = (category: string | null | undefined): PanelTone => {
  switch (category) {
    case 'done':
    case 'canceled':
      return 'success';
    case 'in-progress':
      return 'info';
    case 'backlog':
    case 'triage':
      return 'warning';
    default:
      return 'neutral';
  }
};

export const ageOf = (updatedAt: string | null | undefined, now: number = Date.now()): string => {
  if (typeof updatedAt !== 'string' || updatedAt === '') return '';
  const at = Date.parse(updatedAt);
  if (Number.isNaN(at)) return '';
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} d ago`;
  const months = Math.floor(days / 30);
  return `${months} mo ago`;
};


const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]*-[0-9]+$/;

// Accepts a bare issue key or a pasted Jira issue URL (/browse/KEY or
// ?selectedIssue=KEY). Returns the normalized key, or null for normal search.
export const issueKeyFromInput = (value: string): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (ISSUE_KEY.test(trimmed)) return trimmed.toUpperCase();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const browse = /\/browse\/([A-Za-z][A-Za-z0-9_]*-[0-9]+)\/?$/i.exec(url.pathname);
  if (browse?.[1] && ISSUE_KEY.test(browse[1])) return browse[1].toUpperCase();
  const selected = url.searchParams.get('selectedIssue');
  if (selected && ISSUE_KEY.test(selected)) return selected.toUpperCase();
  return null;
};

export type PanelRow = {
  id: string;
  title: string;
  subtitle: string;
  leading: string;
  meta: string;
  badge: { label: string; tone: PanelTone };
};

export const rowOf = (item: GuestTrackerItemSummary, now: number = Date.now()): PanelRow => ({
  id: item.identifier,
  title: item.title,
  subtitle: [
    item.container?.name ?? '',
    item.priority && item.priority !== 'none' ? item.priority : '',
  ].filter((part) => part !== '').join(' · '),
  leading: item.identifier,
  meta: ageOf(item.updatedAt, now),
  badge: {
    label: item.state?.name ?? '—',
    tone: stateTone(item.state?.category),
  },
});

export type DetailMetaRow =
  | { kind: 'parent'; label: string; item: GuestTrackerItemSummary }
  | { kind: 'assignee'; label: string; name: string; avatarUrl: string | null }
  | { kind: 'labels'; label: string; labels: string[] }
  | { kind: 'text'; label: string; value: string; fieldId?: string };

// Metadata rows mirror OpenChamber's native tracker preview: state is a pill
// in the header and comments are their own section, so neither is repeated.
export const detailMetaRows = (item: GuestTrackerItem): DetailMetaRow[] => {
  const rows: DetailMetaRow[] = [];
  if (item.parent) rows.push({ kind: 'parent', label: 'Parent', item: item.parent });
  rows.push({
    kind: 'assignee',
    label: 'Assignee',
    name: item.assignee?.name ?? '',
    avatarUrl: item.assignee?.avatarUrl ?? null,
  });
  if (item.container?.name) rows.push({ kind: 'text', label: 'Project', value: item.container.name });
  rows.push({
    kind: 'text',
    label: 'Priority',
    value: item.priority && item.priority !== 'none' ? item.priority : 'None',
    fieldId: 'priority',
  });
  let dueDate = 'None';
  for (const field of item.fields ?? []) {
    if (field.id === 'due-date' || field.label.toLowerCase() === 'due date') {
      dueDate = field.value;
      continue;
    }
    rows.push({ kind: 'text', label: field.label, value: field.value, fieldId: field.id });
  }
  rows.push({ kind: 'text', label: 'Due date', value: dueDate, fieldId: 'due-date' });
  const updated = ageOf(item.updatedAt);
  if (updated !== '') rows.push({ kind: 'text', label: 'Updated', value: updated });
  const labels = (item.labels ?? []).map((label) => label.name).filter((name) => name !== '');
  rows.push({ kind: 'labels', label: 'Labels', labels });
  return rows;
};

export const stateLook = (category: string | null | undefined): { icon: 'circle' | 'progress' | 'check' | 'cross'; color: string } => {
  switch (category) {
    case 'in-progress':
      return { icon: 'progress', color: 'var(--oc-info)' };
    case 'done':
      return { icon: 'check', color: 'var(--oc-success)' };
    case 'canceled':
      return { icon: 'cross', color: 'var(--oc-error)' };
    case 'todo':
    case 'backlog':
    case 'triage':
      return { icon: 'circle', color: 'var(--oc-primary)' };
    default:
      return { icon: 'circle', color: 'var(--oc-muted)' };
  }
};

export const isImageMime = (mime: string | null | undefined): boolean =>
  typeof mime === 'string' && /^image\/(?:png|jpe?g|gif|webp|bmp|avif)$/i.test(mime.trim());

export const formatBytes = (size: number): string => {
  if (!Number.isFinite(size) || size <= 0) return '';
  if (size < 1_024) return `${Math.round(size)} B`;
  if (size < 1_048_576) {
    const value = size / 1_024;
    return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} KB`;
  }
  const value = size / 1_048_576;
  return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} MB`;
};

export const commentsCountLabel = (count: number): string => String(count);

export const childrenProgress = (item: GuestTrackerItem): { done: number; total: number; more: boolean } | null => {
  const children = item.children ?? [];
  if (item.progress) return item.progress;
  if (children.length === 0) return null;
  return {
    done: children.filter((child) => child.state?.category === 'done' || child.state?.category === 'canceled').length,
    total: children.length,
    more: item.childrenMore === true,
  };
};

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
      const normalized = rawId.toLowerCase().startsWith('board-') || rawId.toLowerCase().startsWith('sprint-')
        ? rawId.toLowerCase()
        : rawId.toUpperCase();
      const valid = isProjectScope(normalized) || isBoardScope(normalized) || isSprintScope(normalized);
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

export type PersonOption = { id: string; label: string; hint?: string };

export const personOptionsFrom = (
  people: ReadonlyArray<{ username?: string | null; name?: string | null }>,
): PersonOption[] => {
  const options = new Map<string, PersonOption>();
  for (const person of people) {
    const username = typeof person.username === 'string' ? person.username.trim().replace(/\s+/g, ' ').slice(0, 128) : '';
    if (username === '') continue;
    const display = typeof person.name === 'string' ? person.name.trim().replace(/\s+/g, ' ').slice(0, 256) : '';
    const label = display !== '' ? display : username;
    options.set(`user:${username}`, { id: `user:${username}`, label, ...(label !== username ? { hint: username } : {}) });
  }
  return [...options.values()].sort((left, right) => left.label.localeCompare(right.label) || (left.hint ?? '').localeCompare(right.hint ?? ''));
};

export const mergePersonOptions = (
  current: readonly PersonOption[],
  incoming: readonly PersonOption[],
): PersonOption[] => {
  const options = new Map<string, PersonOption>();
  for (const option of current) options.set(option.id, option);
  for (const option of incoming) {
    const previous = options.get(option.id);
    options.set(option.id, { ...previous, ...option });
  }
  return [...options.values()].sort((left, right) => left.label.localeCompare(right.label) || (left.hint ?? '').localeCompare(right.hint ?? ''));
};

export const PEOPLE_OPTIONS = [
  { id: 'me', label: 'Assigned to me' },
  { id: 'created', label: 'Created by me' },
  { id: 'any', label: 'Any person' },
] as const;

export const stateOptionsOf = (stateFilters: readonly string[]): Array<{ id: string; label: string }> => {
  const labels: Record<string, string> = {
    open: 'Open',
    all: 'All states',
    todo: 'To do',
    'in-progress': 'In progress',
    done: 'Done',
    canceled: 'Canceled',
  };
  const wanted = stateFilters.length > 0 ? [...stateFilters] : ['open', 'all', 'todo', 'in-progress', 'done'];
  return wanted
    .slice()
    .sort((left, right) => (left === 'open' ? -1 : right === 'open' ? 1 : 0))
    .map((id) => ({ id, label: labels[id] ?? id }));
};

export type PaletteEntry = { label: string; hint?: string; group?: string };

const foldText = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const filterPaletteItems = <T extends PaletteEntry>(items: readonly T[], query: string): T[] => {
  const tokens = foldText(query.trim()).split(/\s+/).filter((token) => token !== '');
  if (tokens.length === 0) return [...items];
  return items.filter((item) => {
    const words = foldText(`${item.label} ${item.hint ?? ''} ${item.group ?? ''}`).split(/\s+/).filter(Boolean);
    return tokens.every((token) => words.some((word) => word.startsWith(token)));
  });
};

export const nextFocusedIndex = (
  current: number,
  count: number,
  key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End',
): number => {
  if (count <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (current < 0 || current >= count) return key === 'ArrowDown' ? 0 : count - 1;
  if (key === 'ArrowDown') return (current + 1) % count;
  return (current - 1 + count) % count;
};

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

export const jiraMentionUsernameFromUrl = (href: string): string | null => {
  if (typeof href !== 'string' || href.trim() === '') return null;
  try {
    const url = new URL(href.trim(), 'https://jira.invalid');
    if (!/\/secure\/ViewProfile\.jspa$/i.test(url.pathname)) return null;
    const username = url.searchParams.get('name')?.trim() ?? '';
    return username === '' || username.length > 256 ? null : username;
  } catch {
    return null;
  }
};

export const mentionQueryAtCaret = (text: string, caret: number): { start: number; query: string } | null => {
  const position = Math.max(0, Math.min(text.length, caret));
  const before = text.slice(0, position);
  const match = /(^|\s)@([\p{L}\p{N}._-]*)$/u.exec(before);
  if (!match) return null;
  const query = match[2] ?? '';
  return { start: position - query.length - 1, query };
};

export const insertMentionToken = (
  text: string,
  caret: number,
  start: number,
  label: string,
): { text: string; caret: number } => {
  const position = Math.max(0, Math.min(text.length, caret));
  const before = text.slice(0, Math.max(0, Math.min(start, position)));
  const after = text.slice(position);
  const token = `@${label.trim()}`;
  const trailing = after === '' || !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
  const inserted = `${token}${trailing}`;
  return { text: `${before}${inserted}${after}`, caret: before.length + inserted.length };
};

export const applyCommentMentions = (text: string, mentions: ReadonlyMap<string, string>): string => {
  let result = text;
  const entries = [...mentions.entries()].sort((left, right) => right[0].length - left[0].length);
  for (const [name, username] of entries) {
    if (name.trim() === '' || username.trim() === '') continue;
    const token = `@${name.trim()}`;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`${escaped}(?![\\p{L}\\p{N}_])`, 'gu');
    result = result.replace(pattern, `[~${username.trim()}]`);
  }
  return result;
};

export type RecentPerson = { username: string; name: string };
export const MAX_RECENT_PEOPLE = 5;

export const recentPeopleKey = (accountName: string | null): string => `jira:recent-people:${accountName?.trim() || 'anon'}`;

export const parseRecentPeople = (value: unknown): RecentPerson[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: RecentPerson[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const username = typeof record.username === 'string' ? record.username.trim().slice(0, 128) : '';
    if (username === '' || seen.has(username.toLowerCase())) continue;
    seen.add(username.toLowerCase());
    const name = typeof record.name === 'string' && record.name.trim() !== '' ? record.name.trim().slice(0, 256) : username;
    result.push({ username, name });
    if (result.length >= MAX_RECENT_PEOPLE) break;
  }
  return result;
};

export const rememberRecentPerson = (list: readonly RecentPerson[], person: RecentPerson): RecentPerson[] => {
  const username = person.username.trim();
  if (username === '') return [...list];
  const name = person.name.trim() || username;
  const rest = list.filter((entry) => entry.username.toLowerCase() !== username.toLowerCase());
  return [{ username, name }, ...rest].slice(0, MAX_RECENT_PEOPLE);
};

export const recentKey = (accountName: string | null): string => `jira:recent:${accountName?.trim() || 'anon'}`;

export const shouldStoreRecent = (value: string): boolean => {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 100 && !PRESET_LABELS.has(trimmed);
};

export const dedupeRecent = (list: string[], value: string): string[] => {
  const filtered = list.filter((entry) => entry !== value);
  return [value, ...filtered].slice(0, 3);
};

export type PreviewCache = {
  fetch: (key: string) => Promise<GuestTrackerItem | null>;
  clear: () => void;
};

export const createPreviewCache = (
  get: (id: string) => Promise<{ connected: false } | { connected: true; item: GuestTrackerItem | null }>,
  ttlMs = 60_000,
): PreviewCache => {
  const cache = new Map<string, { item: GuestTrackerItem | null; at: number }>();
  return {
    async fetch(key: string): Promise<GuestTrackerItem | null> {
      const now = Date.now();
      const cached = cache.get(key);
      if (cached && now - cached.at < ttlMs) return cached.item;
      try {
        const answer = await get(key);
        if (!answer.connected) {
          cache.set(key, { item: null, at: now });
          return null;
        }
        const item = answer.item ?? null;
        cache.set(key, { item, at: now });
        return item;
      } catch {
        return cached?.item ?? null;
      }
    },
    clear(): void {
      cache.clear();
    },
  };
};
