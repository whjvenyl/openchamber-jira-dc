import { describe, expect, test } from 'bun:test';

import {
  buildJql,
  escapeJqlString,
  isIssueKey,
  isProjectKey,
  mapPriorityName,
  mapStatusCategory,
  normalizeIssueKey,
  normalizeProjectKey,
  priorityFilterNames,
  refusalMessage,
} from './jira.ts';

describe('Jira Data Center helpers', () => {
  test('maps status categories and priorities to the tracker levels', () => {
    expect(mapStatusCategory({ key: 'new', name: 'To Do' })).toBe('todo');
    expect(mapStatusCategory({ key: 'indeterminate' })).toBe('in-progress');
    expect(mapStatusCategory({ name: 'Done' })).toBe('done');
    expect(mapStatusCategory({ key: 'unknown' })).toBeNull();
    expect(mapPriorityName('Highest')).toBe('urgent');
    expect(mapPriorityName('Major')).toBe('high');
    expect(mapPriorityName('Normal')).toBe('medium');
    expect(mapPriorityName('Lowest')).toBe('low');
    expect(mapPriorityName('Other')).toBe('none');
    expect(priorityFilterNames('high', ['Highest', 'High', 'Major', 'Low'])).toEqual(['High', 'Major']);
  });

  test('validates and normalizes Jira keys', () => {
    expect(isIssueKey('PROJ-123')).toBe(true);
    expect(isIssueKey('PROJ-')).toBe(false);
    expect(isProjectKey('PROJ')).toBe(true);
    expect(isProjectKey('bad key')).toBe(false);
    expect(normalizeIssueKey(' proj-42 ')).toBe('PROJ-42');
    expect(normalizeIssueKey('42')).toBeNull();
    expect(normalizeProjectKey(' proj ')).toBe('PROJ');
    expect(escapeJqlString('a"b\\c')).toBe('a\\"b\\\\c');
  });

  test('builds JQL for state, people, project, priority and text filters', () => {
    const built = buildJql({
      state: 'open',
      people: 'me',
      priority: 'high',
      containerId: 'PROJ',
      query: 'fix "login"',
    }, ['High', 'Major', 'Low']);
    expect(built.matchesNothing).toBe(false);
    expect(built.jql).toContain('project = "PROJ"');
    expect(built.jql).toContain('statusCategory != Done');
    expect(built.jql).toContain('assignee = currentUser()');
    expect(built.jql).toContain('priority in ("High", "Major")');
    expect(built.jql).toContain('summary ~ "fix \\"login\\""');
    expect(built.jql).toContain('ORDER BY updated DESC');

    expect(buildJql({ state: 'todo', people: 'created', priority: 'none', containerId: null }, []).jql)
      .toContain('priority is EMPTY');
    expect(buildJql({ state: 'all', people: 'me', priority: 'urgent', containerId: null }, ['High']).matchesNothing).toBe(true);
    expect(buildJql({ state: 'all', people: 'any', priority: 'all', containerId: null, query: 'PROJ-7' }, []).jql)
      .toContain('key = "PROJ-7"');
    expect(() => buildJql({ state: 'bogus', people: 'any', priority: 'all', containerId: null }, [])).toThrow('unknown state filter');
    expect(() => buildJql({ state: 'open', people: 'any', priority: 'all', containerId: 'bad key' }, [])).toThrow('not a Jira project key');
    expect(buildJql({ state: 'all', people: 'any', priority: 'all', containerId: null, savedFilter: '10001' }, []).jql)
      .toContain('filter = "10001"');
    expect(() => buildJql({ state: 'all', people: 'any', priority: 'all', containerId: null, savedFilter: 'abc' }, []))
      .toThrow('saved filter id is a number');
    expect(buildJql({ state: 'open', people: 'any', priority: 'all', containerId: 'sprint-501' }, []).jql)
      .toContain('sprint = 501');
    expect(buildJql({ state: 'open', people: 'any', priority: 'all', containerId: null, boardFilter: '777' }, []).jql)
      .toContain('filter = "777"');
    expect(() => buildJql({ state: 'open', people: 'any', priority: 'all', containerId: null, boardFilter: 'x' }, []))
      .toThrow('board filter id is a number');
  });

  test('turns Jira refusals into readable messages', () => {
    expect(refusalMessage(401, 'bad token', null)).toContain('personal access token');
    expect(refusalMessage(404, '', null)).toContain('404');
    expect(refusalMessage(429, 'slow down', 4_000)).toContain('Try again in 4 s');
    expect(refusalMessage(500, 'boom', null)).toBe('Jira answered 500: boom.');
  });
});
