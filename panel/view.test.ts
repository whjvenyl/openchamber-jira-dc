import { describe, expect, test } from 'bun:test';

import {
  ageOf,
  createPreviewCache,
  dedupeRecent,
  detailRows,
  presetToFilters,
  recentKey,
  rowOf,
  shouldStoreRecent,
  stateOptionsOf,
} from './view.ts';
import type { GuestTrackerItem } from '@openchamber/sdk';

const item: GuestTrackerItem = {
  provider: 'ext-jira-datacenter',
  id: 'PROJ-1',
  identifier: 'PROJ-1',
  title: 'Fix login timeout',
  url: 'https://jira.example.com/browse/PROJ-1',
  state: { id: '1', name: 'Open', category: 'todo' },
  priority: 'high',
  container: { id: 'PROJ', key: 'PROJ', name: 'Project One', kind: 'project' },
  assignee: { name: 'Mona Lisa', avatarUrl: null },
  labels: [{ id: 'backend', name: 'backend', color: null }],
  fields: [{ id: 'sprint', label: 'Sprint', value: 'Sprint 4' }],
  updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
  description: 'Steps',
  comments: [{ id: '1', body: 'Hi', createdAt: null, author: null }],
  parent: { provider: 'ext-jira-datacenter', id: 'PROJ-0', identifier: 'PROJ-0', title: 'Parent task', url: 'https://jira.example.com/browse/PROJ-0', state: null },
};

describe('Jira rail panel helpers', () => {
  test('builds list rows with key, project/priority, age and state badge', () => {
    const row = rowOf(item, Date.parse(item.updatedAt ?? '') + 2 * 60 * 60 * 1000);
    expect(row).toMatchObject({
      id: 'PROJ-1',
      leading: 'PROJ-1',
      title: 'Fix login timeout',
      subtitle: 'Project One · high',
      badge: { label: 'Open', tone: 'neutral' },
    });
    expect(ageOf(new Date().toISOString())).toBe('now');
  });

  test('builds metadata rows for the issue peek', () => {
    expect(detailRows(item)).toEqual([
      { label: 'State', value: 'Open' },
      { label: 'Priority', value: 'high' },
      { label: 'Project', value: 'Project One' },
      { label: 'Assignee', value: 'Mona Lisa' },
      { label: 'Parent', value: 'PROJ-0 · Parent task' },
      { label: 'Labels', value: 'backend' },
      { label: 'Comments', value: '1' },
      { label: 'Sprint', value: 'Sprint 4' },
    ]);
  });

  test('maps state options, presets and recent searches', () => {
    expect(stateOptionsOf(['open', 'all', 'in-progress']).map((option) => option.id)).toEqual(['open', 'all', 'in-progress']);
    expect(presetToFilters('my-bugs')).toMatchObject({ people: 'me', state: 'open', query: 'my open bugs' });
    expect(recentKey('Mona')).toBe('jira:recent:Mona');
    expect(recentKey(null)).toBe('jira:recent:anon');
    expect(shouldStoreRecent('login')).toBe(true);
    expect(shouldStoreRecent('  ')).toBe(false);
    expect(shouldStoreRecent('x'.repeat(101))).toBe(false);
    expect(shouldStoreRecent('My open')).toBe(false);
    expect(dedupeRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    expect(dedupeRecent(['a', 'b', 'c'], 'd')).toEqual(['d', 'a', 'b']);
  });

  test('caches tracker previews and treats a disconnected answer as null', async () => {
    let calls = 0;
    const cache = createPreviewCache(async (id) => {
      calls += 1;
      return id === 'PROJ-1' ? { connected: true as const, item } : { connected: false as const };
    }, 60_000);
    expect(await cache.fetch('PROJ-1')).toBe(item);
    expect(await cache.fetch('PROJ-1')).toBe(item);
    expect(calls).toBe(1);
    expect(await cache.fetch('OTHER-1')).toBeNull();
    cache.clear();
    expect(await cache.fetch('PROJ-1')).toBe(item);
    expect(calls).toBe(3);
  });
});
