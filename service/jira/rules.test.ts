import { describe, expect, test } from 'bun:test';

import {
  buildJql,
  escapeJqlString,
  extractExplicitAssignee,
  isIssueKey,
  isProjectKey,
  mapPriorityName,
  mapStatusCategory,
  normalizeIssueKey,
  normalizeProjectKey,
  parseNaturalJql,
  parseProjectKeyList,
  priorityFilterNames,
  queryMentionsPriority,
  rawJqlFromQuery,
  refusalMessage,
} from './rules.ts';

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
    expect(parseProjectKeyList('orbit, ENG; bad-key, ORBIT')).toEqual(['ORBIT', 'ENG']);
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
    expect(built.jql).toContain('text ~ "fix \\"login\\""');
    expect(built.jql).toContain('ORDER BY updated DESC');

    expect(buildJql({ state: 'todo', people: 'created', priority: 'none', containerId: null }, []).jql)
      .toContain('priority is EMPTY');
    expect(buildJql({ state: 'all', people: 'me', priority: 'urgent', containerId: null }, ['High']).matchesNothing).toBe(true);
    expect(buildJql({ state: 'all', people: 'any', priority: 'all', containerId: null, query: 'PROJ-7' }, []).jql)
      .toContain('key = "PROJ-7"');
    const natural = buildJql({
      state: 'all', people: 'any', priority: 'all', containerId: null,
      query: 'my open bugs in ENG this sprint',
    }, []).jql;
    expect(natural).toContain('assignee = currentUser()');
    expect(natural).toContain('statusCategory != Done');
    expect(natural).toContain('issuetype = Bug');
    expect(natural).toContain('sprint in openSprints()');
    expect(natural).toContain('project = "ENG"');
    expect(natural).not.toContain('text ~');
    expect(parseNaturalJql('open redirect vulnerability')).toEqual({ conditions: ['statusCategory != Done'], matched: false });
    expect(parseNaturalJql('open bug in login')).toEqual({
      conditions: ['statusCategory != Done', 'issuetype = Bug'],
      matched: false,
    });
    expect(buildJql({
      state: 'all', people: 'any', priority: 'all', containerId: null, query: 'open bug in login',
    }, []).jql).toContain('text ~ "open bug in login"');
    const plainWord = buildJql({
      state: 'open', people: 'any', priority: 'all', containerId: null, query: 'open',
    }, []).jql;
    expect(plainWord).toContain('text ~ "open"');
    expect(plainWord).not.toContain('key = "open"');
    expect(buildJql({
      state: 'open', people: 'any', priority: 'all', containerId: null, query: 'PROJ-123',
    }, []).jql).toContain('key = "PROJ-123"');
    const explicitAssignee = buildJql({
      state: 'all', people: 'any', priority: 'all', containerId: null,
      query: 'login assignee = "mona"',
    }, []).jql;
    expect(explicitAssignee).toContain('assignee = "mona"');
    expect(explicitAssignee).toContain('text ~ "login"');
    const explicitOverride = buildJql({
      state: 'open', people: 'any', priority: 'all', containerId: null,
      query: 'my open bugs assignee = "mona"',
    }, []).jql;
    expect(explicitOverride).toContain('assignee = "mona"');
    expect(explicitOverride).not.toContain('currentUser()');
    expect(explicitOverride).toContain('issuetype = Bug');
    expect(buildJql({
      state: 'all', people: 'any', priority: 'all', containerId: null,
      query: 'PROJ-7 assignee = "mona"',
    }, []).jql).toContain('key = "PROJ-7"');
    expect(extractExplicitAssignee('fix login')).toEqual({ conditions: [], rest: 'fix login' });
    expect(extractExplicitAssignee('assignee = "mona" login')).toEqual({ conditions: ['assignee = "mona"'], rest: 'login' });
    expect(parseNaturalJql('my open issues').matched).toBe(true);
    expect(parseNaturalJql('PROJ-123').matched).toBe(false);
    expect(parseNaturalJql('done tasks in PROJ').conditions).toEqual([
      'statusCategory = Done', 'issuetype = Task', 'project = "PROJ"',
    ]);
    const high = parseNaturalJql('my high priority bugs', ['Highest', 'High', 'Medium', 'Low']);
    expect(high.matched).toBe(true);
    expect(high.conditions).toContain('assignee = currentUser()');
    expect(high.conditions).toContain('issuetype = Bug');
    expect(high.conditions).toContain('priority in ("High")');
    expect(parseNaturalJql('reported by me').conditions).toEqual(['reporter = currentUser()']);
    expect(parseNaturalJql('created by me').conditions).toEqual(['reporter = currentUser()']);
    expect(parseNaturalJql('overdue').conditions).toContain('(duedate < now() AND statusCategory != Done)');
    expect(parseNaturalJql('due this week').conditions).toEqual(['(duedate >= startOfWeek() AND duedate <= endOfWeek())']);
    expect(parseNaturalJql('backlog').conditions).toEqual(['sprint is EMPTY']);
    expect(parseNaturalJql('label:backend').conditions).toEqual(['labels = "backend"']);
    const quoted = parseNaturalJql('my open bugs "login timeout"');
    expect(quoted.matched).toBe(true);
    expect(quoted.conditions).toContain('text ~ "login timeout"');
    expect(parseNaturalJql('fix "login"').matched).toBe(false);
    expect(queryMentionsPriority('high priority bugs')).toBe(true);
    expect(queryMentionsPriority('open bugs')).toBe(false);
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
    expect(rawJqlFromQuery('jql: project = ORBIT ORDER BY created DESC')).toBe('project = ORBIT ORDER BY created DESC');
    expect(rawJqlFromQuery('jql:')).toBe('');
    expect(rawJqlFromQuery('plain search')).toBeNull();
    expect(buildJql({
      state: 'open', people: 'me', priority: 'high', containerId: 'ORBIT',
      query: 'jql: project = ORBIT AND labels = "frontend" ORDER BY created DESC',
    }, []).jql).toBe('project = ORBIT AND labels = "frontend" ORDER BY created DESC');
    expect(() => buildJql({ state: 'open', people: 'any', priority: 'all', containerId: null, query: 'jql:   ' }, []))
      .toThrow('Write JQL after jql:');
    expect(() => buildJql({ state: 'open', people: 'any', priority: 'all', containerId: null, query: `jql: ${'x'.repeat(4001)}` }, []))
      .toThrow('Raw JQL is too long');
  });

  test('turns Jira refusals into readable messages', () => {
    expect(refusalMessage(401, 'bad token', null)).toContain('personal access token');
    expect(refusalMessage(404, '', null)).toContain('404');
    expect(refusalMessage(429, 'slow down', 4_000)).toContain('Try again in 4 s');
    expect(refusalMessage(500, 'boom', null)).toBe('Jira answered 500: boom.');
  });
});
