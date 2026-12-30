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

export const detailRows = (item: GuestTrackerItem): Array<{ label: string; value: string }> => {
  const rows: Array<{ label: string; value: string }> = [];
  rows.push({ label: 'State', value: item.state?.name ?? '—' });
  rows.push({ label: 'Priority', value: item.priority && item.priority !== 'none' ? item.priority : 'none' });
  rows.push({ label: 'Project', value: item.container?.name ?? '—' });
  if (item.assignee?.name) rows.push({ label: 'Assignee', value: item.assignee.name });
  if (item.parent) rows.push({ label: 'Parent', value: `${item.parent.identifier} · ${item.parent.title}` });
  const labels = (item.labels ?? []).map((label) => label.name).filter((name) => name !== '');
  if (labels.length > 0) rows.push({ label: 'Labels', value: labels.join(', ') });
  const count = item.comments?.length ?? 0;
  rows.push({ label: 'Comments', value: count === 0 ? 'none' : String(count) });
  for (const field of item.fields ?? []) rows.push({ label: field.label, value: field.value });
  return rows;
};

export const PEOPLE_OPTIONS = [
  { id: 'me', label: 'Assigned to me' },
  { id: 'created', label: 'Created by me' },
  { id: 'any', label: 'Anyone' },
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

export const PRESET_DEFS = [
  { id: 'my-open', label: 'My open', people: 'me', state: 'open', query: '' },
  { id: 'in-progress', label: 'In progress', people: 'me', state: 'in-progress', query: '' },
  { id: 'my-bugs', label: 'My bugs', people: 'me', state: 'open', query: 'my open bugs' },
] as const;

export type PresetId = (typeof PRESET_DEFS)[number]['id'];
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
