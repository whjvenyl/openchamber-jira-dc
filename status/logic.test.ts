import { describe, expect, test } from 'bun:test';

import { jiraKeyFromUrl, linkedJiraIssuesOf, projectIdForDirectory } from './logic.ts';

describe('Jira Work Status helpers', () => {
  test('extracts Jira keys from browse links and filters linked issues', () => {
    expect(jiraKeyFromUrl('https://jira.example.com/browse/ops-123')).toBe('OPS-123');
    expect(jiraKeyFromUrl('https://jira.example.com/secure/RapidBoard.jspa?rapidView=1')).toBeNull();
    const record = {
      id: 'ses', title: '', projectId: 'p', directory: '/repo', agent: undefined, parentId: null,
      createdAt: 0, updatedAt: 0, archivedAt: null, worktree: null, activity: 'idle' as const, outcome: null,
      items: [],
      links: [
        { title: 'Fix login', url: 'https://jira.example.com/browse/OPS-123', kind: 'issue' as const, linkedAt: 1 },
        { title: 'Duplicate', url: 'https://jira.example.com/browse/ops-123', kind: 'issue' as const, linkedAt: 2 },
        { title: 'PR', url: 'https://bitbucket.example.com/projects/P/repos/r/pull-requests/1', kind: 'change' as const, linkedAt: 3 },
      ],
    };
    expect(linkedJiraIssuesOf(record)).toEqual([
      { identifier: 'OPS-123', title: 'Fix login', url: 'https://jira.example.com/browse/OPS-123', kind: 'issue' },
    ]);
  });

  test('matches the project by the longest directory prefix and falls back to a single project', () => {
    const projects = [
      { id: 'a', directory: '/work/app' },
      { id: 'b', directory: '/work/app/packages/web' },
    ];
    expect(projectIdForDirectory(projects, '/work/app/packages/web/docs')).toBe('b');
    expect(projectIdForDirectory(projects, '/work/app')).toBe('a');
    expect(projectIdForDirectory(projects, '/elsewhere')).toBeNull();
    expect(projectIdForDirectory([{ id: 'only', directory: '/work/app' }], '/work/app.worktrees/x')).toBe('only');
    expect(projectIdForDirectory(projects, null)).toBeNull();
  });
});
