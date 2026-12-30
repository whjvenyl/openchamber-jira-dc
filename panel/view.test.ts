import { describe, expect, test } from 'bun:test';

import {
  ageOf,
  createPreviewCache,
  dedupeRecent,
  detailMetaRows,
  issueKeyFromInput,
  mergeProjectOptions,
  projectOptionsFrom,
  stateLook,
  commentsCountLabel,
  childrenProgress,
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

  test('builds metadata rows for the issue peek without repeating state or comments', () => {
    expect(detailMetaRows(item)).toEqual([
      { kind: 'parent', label: 'Parent', item: item.parent! },
      { kind: 'assignee', label: 'Assignee', name: 'Mona Lisa', avatarUrl: null },
      { kind: 'text', label: 'Project', value: 'Project One' },
      { kind: 'text', label: 'Priority', value: 'high' },
      { kind: 'text', label: 'Sprint', value: 'Sprint 4' },
      { kind: 'text', label: 'Updated', value: '2 h ago' },
      { kind: 'labels', label: 'Labels', labels: ['backend'] },
    ]);
    expect(stateLook('in-progress')).toEqual({ icon: 'progress', color: 'var(--oc-info)' });
    expect(stateLook('done').icon).toBe('check');
    expect(stateLook('canceled').icon).toBe('cross');
    expect(stateLook(null).icon).toBe('circle');
    expect(commentsCountLabel(3)).toBe('3');
    expect(childrenProgress(item)).toBeNull();
    expect(childrenProgress({
      ...item,
      children: [
        { provider: 'ext-jira-datacenter', id: 'PROJ-2', identifier: 'PROJ-2', title: 'Child done', url: 'https://jira.example.com/browse/PROJ-2', state: { id: '3', name: 'Done', category: 'done' } },
        { provider: 'ext-jira-datacenter', id: 'PROJ-3', identifier: 'PROJ-3', title: 'Child open', url: 'https://jira.example.com/browse/PROJ-3', state: { id: '1', name: 'Open', category: 'todo' } },
      ],
    })).toEqual({ done: 1, total: 2, more: false });
  });

  test('builds and merges project filter options with key labels and name hints', () => {
    const fromItems = projectOptionsFrom([
      { id: 'SBIM', key: 'SBIM', name: 'SUPERB Immobilien / PPM' },
      { id: 'JEAP', key: 'JEAP', name: 'jEAP' },
      { id: 'not a project', key: null, name: 'Board' },
    ]);
    expect(fromItems).toEqual([
      { id: 'JEAP', label: 'JEAP', hint: 'jEAP' },
      { id: 'SBIM', label: 'SBIM', hint: 'SUPERB Immobilien / PPM' },
    ]);
    const merged = mergeProjectOptions(fromItems, projectOptionsFrom([
      { id: 'ENG', key: 'eng', name: 'Engineering' },
      { id: 'JEAP', key: 'JEAP', name: 'jEAP' },
    ]));
    expect(merged.map((option) => option.id)).toEqual(['ENG', 'JEAP', 'SBIM']);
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

  test('extracts issue keys from bare keys and pasted Jira URLs only', () => {
    expect(issueKeyFromInput('PROJ-1')).toBe('PROJ-1');
    expect(issueKeyFromInput('  proj-12  ')).toBe('PROJ-12');
    expect(issueKeyFromInput('https://jira.example.com/jira/browse/ENG-42')).toBe('ENG-42');
    expect(issueKeyFromInput('https://jira.example.com/jira/browse/PISA-210/')).toBe('PISA-210');
    expect(issueKeyFromInput('https://jira.example.com/secure/IssueNavigator.jspa?selectedIssue=OPS-7')).toBe('OPS-7');
    expect(issueKeyFromInput('https://evil.example.com/other/PROJ-1')).toBeNull();
    expect(issueKeyFromInput('login timeout')).toBeNull();
    expect(issueKeyFromInput('javascript:alert(1)')).toBeNull();
    expect(issueKeyFromInput('')).toBeNull();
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
