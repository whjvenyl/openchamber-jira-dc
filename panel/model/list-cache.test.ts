import { describe, expect, test } from 'bun:test';
import type { GuestTrackerItemSummary } from '@openchamber/sdk';

import {
  PANEL_LIST_CACHE_MAX_BYTES,
  fitPanelListCache,
  panelListCacheKey,
  panelListRequestKey,
  parsePanelListCache,
} from './list-cache.ts';

const summary = (key: string, title = `Issue ${key}`): GuestTrackerItemSummary => ({
  provider: 'ext-jira-datacenter',
  id: key,
  identifier: key,
  title,
  url: `https://jira.example.com/browse/${key}`,
  state: { id: '3', name: 'In Progress', category: 'in-progress' },
  priority: 'high',
  labels: [{ id: 'Frontend', name: 'Frontend', color: null }],
  fields: [{ id: 'issue-type', label: 'Type', value: 'Task' }],
  assignee: { name: 'Rivera Alex', avatarUrl: 'data:image/svg+xml;base64,AAAA' },
  container: { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform', kind: 'project' },
  parent: {
    provider: 'ext-jira-datacenter', id: 'ORBIT-1', identifier: 'ORBIT-1', title: 'Parent',
    url: 'https://jira.example.com/browse/ORBIT-1', state: null,
  },
  updatedAt: '2026-12-29T12:00:00.000Z',
});

describe('panel list cache model', () => {
  test('builds distinct storage and request keys', () => {
    expect(panelListCacheKey('Demo Account')).toBe('jira:list-cache:Demo Account');
    expect(panelListCacheKey(null)).toBe('jira:list-cache:anon');
    const base = { state: 'open', people: 'me' as const };
    expect(panelListRequestKey(base)).toBe(panelListRequestKey({ ...base }));
    expect(panelListRequestKey(base)).not.toBe(panelListRequestKey({ ...base, containerId: 'ORBIT' }));
    expect(panelListRequestKey(base)).not.toBe(panelListRequestKey({ ...base, query: 'jql: project = ORBIT' }));
    expect(panelListRequestKey(base)).not.toBe(panelListRequestKey({ ...base, state: 'all' }));
  });

  test('compacts row fields, drops large nested data and round-trips', () => {
    const key = panelListRequestKey({ state: 'open', people: 'me', containerId: 'ORBIT' });
    const fitted = fitPanelListCache({ key, items: [summary('ORBIT-210')], cursor: '50', hasMore: true });
    expect(fitted).not.toBeNull();
    expect(fitted!.items[0]).toEqual({
      provider: 'ext-jira-datacenter',
      id: 'ORBIT-210',
      identifier: 'ORBIT-210',
      title: 'Issue ORBIT-210',
      url: 'https://jira.example.com/browse/ORBIT-210',
      state: { id: '3', name: 'In Progress', category: 'in-progress' },
      priority: 'high',
      labels: [{ id: 'Frontend', name: 'Frontend', color: null }],
      assignee: { name: 'Rivera Alex', avatarUrl: null },
      container: { id: 'ORBIT', key: 'ORBIT', name: 'Orbit Platform', kind: 'project' },
      updatedAt: '2026-12-29T12:00:00.000Z',
    });
    expect(fitted!.items[0]!.fields).toBeUndefined();
    expect(fitted!.items[0]!.parent).toBeUndefined();
    expect(parsePanelListCache(JSON.parse(JSON.stringify(fitted)))).toEqual(fitted);
  });

  test('trims items to fit the host storage byte limit', () => {
    const items = Array.from({ length: 40 }, (_, index) => summary(`ORBIT-${index + 1}`, `Issue ${index + 1}`));
    const fitted = fitPanelListCache({ key: 'view', items, cursor: null, hasMore: false }, 3_000);
    expect(fitted).not.toBeNull();
    expect(fitted!.items.length).toBeGreaterThan(0);
    expect(fitted!.items.length).toBeLessThan(items.length);
    expect(fitted!.items[0]?.identifier).toBe('ORBIT-1');
    expect(new TextEncoder().encode(JSON.stringify(fitted)).length).toBeLessThanOrEqual(3_000);
    expect(fitPanelListCache({ key: 'view', items, cursor: null, hasMore: false }, PANEL_LIST_CACHE_MAX_BYTES)?.items).toHaveLength(40);
    expect(fitPanelListCache({ key: 'view', items: [summary('ORBIT-1')], cursor: null, hasMore: false }, 10)).toBeNull();
  });

  test('rejects corrupt cache values and skips invalid entries', () => {
    expect(parsePanelListCache(null)).toBeNull();
    expect(parsePanelListCache({ key: '', items: [summary('ORBIT-1')] })).toBeNull();
    expect(parsePanelListCache({ key: 'view', items: [] })).toBeNull();
    const parsed = parsePanelListCache({
      key: 'view',
      cursor: 7,
      hasMore: 'yes',
      items: [null, { id: 'broken' }, summary('ORBIT-2', 'Kept')],
    });
    expect(parsed).toEqual({
      key: 'view',
      cursor: null,
      hasMore: false,
      items: [expect.objectContaining({ identifier: 'ORBIT-2', title: 'Kept' })],
    });
  });
});
