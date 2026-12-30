// Compact last-view cache for immediate panel rendering before the next
// tracker read finishes. The host storage limit is 64 KiB per value, so only
// list-row fields are kept and the item count is trimmed to fit.

import type { GuestTrackerItemSummary } from '@openchamber/sdk';

export type PanelListRequest = {
  query?: string;
  state: string;
  people: 'any' | 'me' | 'created';
  containerId?: string;
};

export type PanelListCache = {
  key: string;
  items: GuestTrackerItemSummary[];
  cursor: string | null;
  hasMore: boolean;
};

export const PANEL_LIST_CACHE_MAX_BYTES = 48_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const textOf = (value: unknown, max = 512): string | null => (
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null
);

const CATEGORIES = new Set(['triage', 'backlog', 'todo', 'in-progress', 'done', 'canceled']);
const PRIORITIES = new Set(['none', 'urgent', 'high', 'medium', 'low']);

export const panelListCacheKey = (accountName: string | null): string =>
  `jira:list-cache:${accountName?.trim() || 'anon'}`;

export const panelListRequestKey = (request: PanelListRequest): string => JSON.stringify([
  request.containerId ?? '',
  request.state,
  request.people,
  request.query ?? '',
]);

const compactSummary = (value: unknown): GuestTrackerItemSummary | null => {
  if (!isRecord(value)) return null;
  const provider = textOf(value.provider, 128);
  const id = textOf(value.id, 256);
  const identifier = textOf(value.identifier, 128);
  const title = textOf(value.title, 1_000);
  const url = textOf(value.url, 2_048);
  if (!provider || !id || !identifier || !title || !url) return null;
  const rawState = isRecord(value.state) ? value.state : null;
  const stateName = rawState ? textOf(rawState.name, 256) : null;
  const stateCategory: 'triage' | 'backlog' | 'todo' | 'in-progress' | 'done' | 'canceled' | null =
    rawState && typeof rawState.category === 'string' && CATEGORIES.has(rawState.category)
      ? rawState.category as 'triage' | 'backlog' | 'todo' | 'in-progress' | 'done' | 'canceled'
      : null;
  const state = rawState && stateName
    ? {
      id: textOf(rawState.id, 128),
      name: stateName,
      category: stateCategory,
    }
    : null;
  const labels = Array.isArray(value.labels)
    ? value.labels.flatMap((entry) => {
      if (!isRecord(entry)) return [];
      const name = textOf(entry.name, 256);
      if (!name) return [];
      return [{
        id: textOf(entry.id, 128) ?? name,
        name,
        color: textOf(entry.color, 32),
      }];
    }).slice(0, 10)
    : [];
  const rawAssignee = isRecord(value.assignee) ? value.assignee : null;
  const assigneeName = rawAssignee ? textOf(rawAssignee.name, 256) : null;
  const assignee = assigneeName ? { name: assigneeName, avatarUrl: null } : null;
  const rawContainer = isRecord(value.container) ? value.container : null;
  const containerId = rawContainer ? textOf(rawContainer.id, 256) : null;
  const containerName = rawContainer ? textOf(rawContainer.name, 256) : null;
  const kind: 'project' | 'board' | 'sprint' | undefined =
    rawContainer && (rawContainer.kind === 'project' || rawContainer.kind === 'board' || rawContainer.kind === 'sprint')
      ? rawContainer.kind
      : undefined;
  const container = rawContainer && containerId && containerName
    ? {
      id: containerId,
      key: textOf(rawContainer.key, 128),
      name: containerName,
      ...(kind ? { kind } : {}),
    }
    : null;
  const priority = typeof value.priority === 'string' && PRIORITIES.has(value.priority)
    ? value.priority as GuestTrackerItemSummary['priority']
    : null;
  return {
    provider,
    id,
    identifier,
    title,
    url,
    state,
    priority,
    ...(labels.length > 0 ? { labels } : {}),
    assignee,
    container,
    updatedAt: textOf(value.updatedAt, 64),
  };
};

export const fitPanelListCache = (
  cache: PanelListCache,
  maxBytes = PANEL_LIST_CACHE_MAX_BYTES,
): PanelListCache | null => {
  const key = cache.key.slice(0, 1_024);
  if (key === '') return null;
  let items = cache.items
    .map(compactSummary)
    .filter((item): item is GuestTrackerItemSummary => item !== null);
  const cursor = typeof cache.cursor === 'string' ? cache.cursor.slice(0, 128) : null;
  const hasMore = cache.hasMore === true;
  while (items.length > 0) {
    const candidate: PanelListCache = { key, items, cursor, hasMore };
    const size = new TextEncoder().encode(JSON.stringify(candidate)).length;
    if (size <= maxBytes) return candidate;
    if (items.length === 1) return null;
    items = items.slice(0, Math.floor(items.length / 2));
  }
  return null;
};

export const parsePanelListCache = (value: unknown): PanelListCache | null => {
  if (!isRecord(value)) return null;
  const key = textOf(value.key, 1_024);
  if (!key || !Array.isArray(value.items)) return null;
  const items = value.items
    .map(compactSummary)
    .filter((item): item is GuestTrackerItemSummary => item !== null)
    .slice(0, 100);
  if (items.length === 0) return null;
  return {
    key,
    items,
    cursor: typeof value.cursor === 'string' ? value.cursor.slice(0, 128) : null,
    hasMore: value.hasMore === true,
  };
};
