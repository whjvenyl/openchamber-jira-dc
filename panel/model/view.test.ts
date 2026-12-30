import { describe, expect, test } from 'bun:test';

import {
  ageOf,
  applyCommentMentions,
  createPreviewCache,
  dedupeRecent,
  detailMetaRows,
  formatBytes,
  filterPaletteItems,
  nextFocusedIndex,
  isImageMime,
  insertMentionToken,
  issueKeyFromInput,
  jiraMentionUsernameFromUrl,
  mentionQueryAtCaret,
  mentionQueryFromStart,
  MAX_RECENT_PEOPLE,
  parseRecentPeople,
  recentPeopleKey,
  rememberRecentPerson,
  groupSelectOptions,
  hasActivePanelFilters,
  MAX_SAVED_FILTERS,
  mergePersonOptions,
  personOptionsFrom,
  parsePanelLastView,
  parseSavedQuickFilters,
  panelLastViewKey,
  presetMatchesSnapshot,
  quickFilterMatchesSnapshot,
  removeSavedQuickFilter,
  savedFiltersKey,
  upsertSavedQuickFilter,
  mergeProjectOptions,
  projectOptionsFrom,
  scopeOptionsFrom,
  stateLook,
  commentsCountLabel,
  childrenProgress,
  presetToFilters,
  recentKey,
  rowOf,
  shouldStoreRecent,
  stateOptionsOf,
} from './index.ts';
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
      { kind: 'text', label: 'Priority', value: 'high', fieldId: 'priority' },
      { kind: 'text', label: 'Sprint', value: 'Sprint 4', fieldId: 'sprint' },
      { kind: 'text', label: 'Due date', value: 'None', fieldId: 'due-date' },
      { kind: 'text', label: 'Updated', value: '2 h ago' },
      { kind: 'labels', label: 'Labels', labels: ['backend'] },
    ]);
    expect(detailMetaRows({ ...item, assignee: null, labels: [], priority: 'none' })).toContainEqual({
      kind: 'assignee', label: 'Assignee', name: '', avatarUrl: null,
    });
    expect(detailMetaRows({ ...item, labels: [] })).toContainEqual({ kind: 'labels', label: 'Labels', labels: [] });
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
      { id: 'LUMEN', key: 'LUMEN', name: 'Lumen Analytics' },
      { id: 'ACME', key: 'ACME', name: 'Acme Web' },
      { id: 'not a project', key: null, name: 'Board' },
    ]);
    expect(fromItems).toEqual([
      { id: 'ACME', label: 'ACME', hint: 'Acme Web' },
      { id: 'LUMEN', label: 'LUMEN', hint: 'Lumen Analytics' },
    ]);
    const merged = mergeProjectOptions(fromItems, projectOptionsFrom([
      { id: 'ENG', key: 'eng', name: 'Engineering' },
      { id: 'ACME', key: 'ACME', name: 'Acme Web' },
    ]));
    expect(merged.map((option) => option.id)).toEqual(['ACME', 'ENG', 'LUMEN']);
  });

  test('builds and merges searchable person options with username hints', () => {
    const options = personOptionsFrom([
      { username: 'mona', name: 'Mona Lisa' },
      { username: 'zoe', name: '' },
      { username: 'MONA', name: 'Duplicate' },
      { username: '  ', name: 'Bad' },
    ]);
    expect(options).toEqual([
      { id: 'user:MONA', label: 'Duplicate', hint: 'MONA' },
      { id: 'user:mona', label: 'Mona Lisa', hint: 'mona' },
      { id: 'user:zoe', label: 'zoe' },
    ]);
    const merged = mergePersonOptions(options, personOptionsFrom([{ username: 'alan', name: 'Alan' }]));
    expect(merged.map((option) => option.id)).toEqual(['user:alan', 'user:MONA', 'user:mona', 'user:zoe']);
  });

  test('groups select entries under disabled header rows and skips empty groups', () => {
    expect(groupSelectOptions([
      { id: 'defined', label: 'Defined filters', options: [{ id: 'all', label: 'All projects' }] },
      { id: 'projects', label: 'Projects', options: [{ id: 'ORBIT', label: 'ORBIT', hint: 'Orbit Platform' }] },
      { id: 'people', label: 'People', options: [] },
    ])).toEqual([
      { id: 'group:defined', label: 'Defined filters', disabled: true },
      { id: 'all', label: 'All projects' },
      { id: 'group:projects', label: 'Projects', disabled: true },
      { id: 'ORBIT', label: 'ORBIT', hint: 'Orbit Platform' },
    ]);
  });

  test('detects whether any filter or quick filter is active for Clear', () => {
    const cleared = { project: null, state: 'all', people: 'any', search: '', activePreset: null, activeSavedFilter: null };
    expect(hasActivePanelFilters(cleared)).toBe(false);
    expect(hasActivePanelFilters({ ...cleared, project: 'ORBIT' })).toBe(true);
    expect(hasActivePanelFilters({ ...cleared, state: 'open' })).toBe(true);
    expect(hasActivePanelFilters({ ...cleared, people: 'me' })).toBe(true);
    expect(hasActivePanelFilters({ ...cleared, search: 'login' })).toBe(true);
    expect(hasActivePanelFilters({ ...cleared, activePreset: 'my-open' })).toBe(true);
    expect(hasActivePanelFilters({ ...cleared, activeSavedFilter: 'user-1' })).toBe(true);
  });

  test('detects when the current view already matches a built-in or saved filter', () => {
    const saved = { people: 'me', person: null, state: 'open', query: 'bug', project: { id: 'ORBIT', label: 'ORBIT' } };
    expect(quickFilterMatchesSnapshot(saved, { project: 'ORBIT', state: 'open', people: 'me', search: ' bug ' })).toBe(true);
    expect(quickFilterMatchesSnapshot(saved, { project: null, state: 'open', people: 'me', search: 'bug' })).toBe(false);
    expect(quickFilterMatchesSnapshot(saved, { project: 'ORBIT', state: 'open', people: 'me', search: 'login' })).toBe(false);
    const personSaved = { people: 'any', person: { username: 'x2', name: 'X Two' }, state: 'all', query: '', project: null };
    expect(quickFilterMatchesSnapshot(personSaved, { project: null, state: 'all', people: 'user:x2', search: '' })).toBe(true);
    expect(presetMatchesSnapshot({ people: 'me', state: 'open', query: '' }, { project: null, state: 'open', people: 'me', search: '' })).toBe(true);
    expect(presetMatchesSnapshot({ people: 'me', state: 'open', query: 'bug' }, { project: 'ORBIT', state: 'open', people: 'me', search: 'bug' })).toBe(false);
  });

  test('replaces selected comment mentions with Jira wiki mention syntax', () => {
    const mentions = new Map([['Rivera Alex', 'arivera'], ['Chen Maya', 'mchen']]);
    expect(applyCommentMentions('Hi @Rivera Alex, please ask @Chen Maya.', mentions))
      .toBe('Hi [~arivera], please ask [~mchen].');
    expect(applyCommentMentions('Email foo@Rivera Alex', mentions)).toBe('Email foo[~arivera]');
    expect(applyCommentMentions('Nothing here', mentions)).toBe('Nothing here');
    const one = new Map([['Rivera Alex', 'arivera']]);
    expect(applyCommentMentions('@Rivera Alexandra and @Rivera Alex.', one)).toBe('@Rivera Alexandra and [~arivera].');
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

  test('sanitizes and remembers recently used assignee people per account', () => {
    expect(recentPeopleKey('Mona')).toBe('jira:recent-people:Mona');
    expect(recentPeopleKey(null)).toBe('jira:recent-people:anon');
    const parsed = parseRecentPeople([
      { username: 'arivera', name: 'Rivera Alex' },
      { username: 'ARIVERA', name: 'Duplicate' },
      { username: '', name: 'Bad' },
      'bad',
      { username: 'mchen', name: '' },
    ]);
    expect(parsed).toEqual([
      { username: 'arivera', name: 'Rivera Alex' },
      { username: 'mchen', name: 'mchen' },
    ]);
    let recent = parsed;
    for (let index = 0; index < 7; index += 1) {
      recent = rememberRecentPerson(recent, { username: `user${index}`, name: `User ${index}` });
    }
    expect(recent).toHaveLength(MAX_RECENT_PEOPLE);
    expect(recent[0]).toEqual({ username: 'user6', name: 'User 6' });
    expect(rememberRecentPerson(recent, { username: 'USER3', name: 'User Three' })[0]).toEqual({ username: 'USER3', name: 'User Three' });
    expect(rememberRecentPerson(recent, { username: '   ', name: 'Bad' })).toEqual(recent);
  });

  test('filters command palette entries by prefix and cycles focus', () => {
    const entries = [
      { label: 'Edit title', group: 'Issue', hint: 'Summary' },
      { label: 'Edit assignee', group: 'Issue', hint: 'Owner' },
      { label: 'Start work', group: 'Actions' },
      { label: 'My open', group: 'Quick filters' },
      { label: 'Café filter', group: 'Quick filters' },
    ];
    expect(filterPaletteItems(entries, '')).toEqual(entries);
    expect(filterPaletteItems(entries, 'ed tit').map((entry) => entry.label)).toEqual(['Edit title']);
    expect(filterPaletteItems(entries, 'issue ass').map((entry) => entry.label)).toEqual(['Edit assignee']);
    expect(filterPaletteItems(entries, 'open').map((entry) => entry.label)).toEqual(['My open']);
    expect(filterPaletteItems(entries, 'cafe').map((entry) => entry.label)).toEqual(['Café filter']);
    expect(filterPaletteItems(entries, 'tart')).toEqual([]);
    expect(nextFocusedIndex(-1, 3, 'ArrowDown')).toBe(0);
    expect(nextFocusedIndex(0, 3, 'ArrowDown')).toBe(1);
    expect(nextFocusedIndex(2, 3, 'ArrowDown')).toBe(0);
    expect(nextFocusedIndex(0, 3, 'ArrowUp')).toBe(2);
    expect(nextFocusedIndex(1, 3, 'Home')).toBe(0);
    expect(nextFocusedIndex(1, 3, 'End')).toBe(2);
    expect(nextFocusedIndex(0, 0, 'ArrowDown')).toBe(-1);
  });

  test('formats attachment sizes and detects image MIME types', () => {
    expect(formatBytes(0)).toBe('');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1_536)).toBe('1.5 KB');
    expect(formatBytes(20_480)).toBe('20 KB');
    expect(formatBytes(2_621_440)).toBe('2.5 MB');
    expect(isImageMime('image/png')).toBe(true);
    expect(isImageMime('IMAGE/JPEG')).toBe(true);
    expect(isImageMime('image/svg+xml')).toBe(false);
    expect(isImageMime('application/pdf')).toBe(false);
  });

  test('extracts usernames from Jira profile mention links only', () => {
    expect(jiraMentionUsernameFromUrl('https://jira.example.com/jira/secure/ViewProfile.jspa?name=arivera')).toBe('arivera');
    expect(jiraMentionUsernameFromUrl('/secure/ViewProfile.jspa?name=user%2Ename')).toBe('user.name');
    expect(jiraMentionUsernameFromUrl('https://jira.example.com/jira/secure/ViewProfile.jspa')).toBeNull();
    expect(jiraMentionUsernameFromUrl('https://jira.example.com/browse/PROJ-1')).toBeNull();
    expect(jiraMentionUsernameFromUrl('')).toBeNull();
  });

  test('detects mention queries at the caret and inserts mention tokens cleanly', () => {
    expect(mentionQueryAtCaret('Hello @alex', 12)).toEqual({ start: 6, query: 'alex' });
    expect(mentionQueryAtCaret('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionQueryAtCaret('Hello @alex ', 13)).toBeNull();
    expect(mentionQueryAtCaret('foo@bar', 7)).toBeNull();
    expect(mentionQueryFromStart('Hi @Tobias Christoph', 20, 3)).toEqual({ start: 3, query: 'Tobias Christoph' });
    expect(mentionQueryFromStart('Hi @Tobias Christoph ', 21, 3)).toEqual({ start: 3, query: 'Tobias Christoph ' });
    expect(mentionQueryFromStart('Hi @Tobias, please', 19, 3)).toBeNull();
    expect(mentionQueryFromStart('Hi @Tobias\nplease', 17, 3)).toBeNull();
    expect(insertMentionToken('Hi @al and more', 6, 3, 'Rivera Alex')).toEqual({
      text: 'Hi @Rivera Alex and more',
      caret: 15,
    });
    expect(insertMentionToken('Hi @al', 6, 3, 'Rivera Alex')).toEqual({
      text: 'Hi @Rivera Alex ',
      caret: 16,
    });
    expect(insertMentionToken('Hi @al.', 6, 3, 'Rivera Alex')).toEqual({
      text: 'Hi @Rivera Alex.',
      caret: 15,
    });
  });

  test('extracts issue keys from bare keys and pasted Jira URLs only', () => {
    expect(issueKeyFromInput('PROJ-1')).toBe('PROJ-1');
    expect(issueKeyFromInput('  proj-12  ')).toBe('PROJ-12');
    expect(issueKeyFromInput('https://jira.example.com/jira/browse/ENG-42')).toBe('ENG-42');
    expect(issueKeyFromInput('https://jira.example.com/jira/browse/ORBIT-210/')).toBe('ORBIT-210');
    expect(issueKeyFromInput('https://jira.example.com/secure/IssueNavigator.jspa?selectedIssue=OPS-7')).toBe('OPS-7');
    expect(issueKeyFromInput('https://evil.example.com/other/PROJ-1')).toBeNull();
    expect(issueKeyFromInput('login timeout')).toBeNull();
    expect(issueKeyFromInput('javascript:alert(1)')).toBeNull();
    expect(issueKeyFromInput('')).toBeNull();
  });

  test('builds grouped scope options for projects, boards and active sprints', () => {
    const options = scopeOptionsFrom([
      { id: 'orbit', key: 'orbit', name: 'Orbit Platform', kind: 'project' },
      { id: 'board-11', name: 'Orbit Scrum', kind: 'board', parent: { name: 'Orbit Platform' } },
      { id: 'sprint-501', name: 'Sprint 7', kind: 'sprint', parent: { name: 'Orbit Scrum' } },
      { id: 'board-bad', name: 'Bad board', kind: 'board' },
      { id: 'ENG', name: 'Engineering', kind: 'project' },
    ]);
    expect(options).toEqual([
      { id: 'ENG', label: 'ENG', hint: 'Engineering' },
      { id: 'ORBIT', label: 'ORBIT', hint: 'Orbit Platform' },
      { id: 'board-11', label: 'Orbit Scrum', hint: 'Orbit Platform' },
      { id: 'sprint-501', label: 'Sprint 7', hint: 'Orbit Scrum' },
    ]);
  });

  test('parses a persisted panel last view with sanitized scope and people', () => {
    expect(panelLastViewKey('Mona')).toBe('jira:last-view:Mona');
    expect(panelLastViewKey(null)).toBe('jira:last-view:anon');
    expect(parsePanelLastView(null)).toBeNull();
    expect(parsePanelLastView({
      project: { id: 'board-11', label: 'Orbit Scrum', hint: 'Orbit Platform' },
      state: 'all',
      people: 'user:alice',
      person: { username: 'alice', name: 'Alice Example' },
      search: 'jql: project = ORBIT',
      activePreset: 'my-bugs',
      activeSavedFilter: 'saved-1',
    })).toEqual({
      project: { id: 'board-11', label: 'Orbit Scrum', hint: 'Orbit Platform' },
      state: 'all',
      people: 'user:alice',
      person: { username: 'alice', name: 'Alice Example' },
      search: 'jql: project = ORBIT',
      activePreset: 'my-bugs',
      activeSavedFilter: 'saved-1',
    });
    expect(parsePanelLastView({ state: '', people: 'weird', project: { id: 'board-x' }, search: 42 })).toEqual({
      project: null,
      state: 'open',
      people: 'me',
      person: null,
      search: '',
      activePreset: null,
      activeSavedFilter: null,
    });
  });

  test('keeps board and sprint scope in saved quick filters', () => {
    const parsed = parseSavedQuickFilters([
      { id: 'board', name: 'Scrum board', people: 'me', state: 'open', query: '', project: { id: 'board-11', label: 'Orbit Scrum', hint: 'Orbit Platform' } },
      { id: 'sprint', name: 'Active sprint', people: 'any', state: 'all', query: '', project: { id: 'SPRINT-501', label: 'Sprint 7', hint: 'Orbit Scrum' } },
      { id: 'bad', name: 'Bad scope', people: 'me', state: 'open', query: '', project: { id: 'board-x' } },
    ]);
    expect(parsed).toEqual([
      { id: 'board', name: 'Scrum board', people: 'me', person: null, state: 'open', query: '', project: { id: 'board-11', label: 'Orbit Scrum', hint: 'Orbit Platform' } },
      { id: 'sprint', name: 'Active sprint', people: 'any', person: null, state: 'all', query: '', project: { id: 'sprint-501', label: 'Sprint 7', hint: 'Orbit Scrum' } },
      { id: 'bad', name: 'Bad scope', people: 'me', person: null, state: 'open', query: '', project: null },
    ]);
  });

  test('sanitizes, upserts and removes saved quick filters per account', () => {
    expect(savedFiltersKey('Mona')).toBe('jira:quick-filters:Mona');
    expect(savedFiltersKey(null)).toBe('jira:quick-filters:anon');
    const parsed = parseSavedQuickFilters([
      { id: 'a', name: ' My open ORBIT ', people: 'me', state: 'open', query: 'bug', project: { id: 'orbit', hint: 'Orbit Platform' } },
      { id: 'a', name: 'Duplicate id', people: 'any', state: 'all', query: '' },
      { name: 'my open orbit', people: 'me', state: 'open' },
      { name: '   ' },
      'bad',
      { id: 'b', name: 'All', people: 'unknown', state: '', query: 4 },
      { id: 'c', name: 'Mona bugs', people: 'any', person: { username: 'mona', name: 'Mona Lisa' }, state: 'open', query: '' },
    ]);
    expect(parsed).toEqual([
      { id: 'a', name: 'My open ORBIT', people: 'me', person: null, state: 'open', query: 'bug', project: { id: 'ORBIT', label: 'ORBIT', hint: 'Orbit Platform' } },
      { id: 'saved-2', name: 'Duplicate id', people: 'any', person: null, state: 'all', query: '', project: null },
      { id: 'b', name: 'All', people: 'me', person: null, state: 'open', query: '', project: null },
      { id: 'c', name: 'Mona bugs', people: 'any', person: { username: 'mona', name: 'Mona Lisa' }, state: 'open', query: '', project: null },
    ]);

    const created = upsertSavedQuickFilter(parsed, {
      id: 'new-id', name: 'Bugs', people: 'me', person: null, state: 'open', query: 'my bugs', project: null,
    });
    expect(created.replaced).toBe(false);
    expect(created.saved.id).toBe('new-id');
    expect(created.list.map((entry) => entry.name)).toEqual(['My open ORBIT', 'Duplicate id', 'All', 'Mona bugs', 'Bugs']);

    const replaced = upsertSavedQuickFilter(created.list, {
      id: 'ignored', name: 'bugs', people: 'any', person: { username: 'mona', name: 'Mona Lisa' }, state: 'all', query: 'timeout', project: { id: 'ENG', label: 'ENG' },
    });
    expect(replaced.replaced).toBe(true);
    expect(replaced.saved).toMatchObject({ id: 'new-id', name: 'bugs', people: 'any', person: { username: 'mona', name: 'Mona Lisa' }, state: 'all', query: 'timeout' });
    expect(replaced.list).toHaveLength(5);
    expect(removeSavedQuickFilter(replaced.list, 'new-id').map((entry) => entry.id)).toEqual(['a', 'saved-2', 'b', 'c']);
    expect(MAX_SAVED_FILTERS).toBe(12);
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
    cache.invalidate('PROJ-1');
    expect(await cache.fetch('PROJ-1')).toBe(item);
    expect(calls).toBe(3);
    cache.clear();
    expect(await cache.fetch('PROJ-1')).toBe(item);
    expect(calls).toBe(4);
  });
});
