import { describe, expect, test } from 'bun:test';

import { branchHintFor, branchSlugOf, createIssueSummary, detectKeys, summarizeForChat } from './helpers.ts';

describe('Jira chat helpers', () => {
  test('detects unique issue keys case-insensitively without matching words', () => {
    expect(detectKeys('my PROJ-123 and proj-124? not prose.')).toEqual(['PROJ-123', 'PROJ-124']);
    expect(detectKeys('PROJ-1 and proj-1')).toEqual(['PROJ-1']);
    expect(detectKeys('no keys here')).toEqual([]);
  });

  test('builds a bounded branch hint from an issue title', () => {
    expect(branchHintFor({ identifier: 'OPS-123', title: 'Fix / login 🔥 timeout!!' })).toBe('feature/OPS-123-fix-login-timeout');
    expect(branchSlugOf('🔥 /')).toBe('issue');
    expect(branchHintFor({ identifier: 'OPS-1', title: 'a '.repeat(100) }).length).toBeLessThanOrEqual('feature/OPS-1-'.length + 64);
  });

  test('summarizes an issue for the composer within the compose limit', () => {
    const summary = summarizeForChat({
      provider: 'ext-jira-datacenter',
      id: 'PROJ-1',
      identifier: 'PROJ-1',
      title: 'Fix *login*',
      url: 'https://jira.example.com/browse/PROJ-1',
      state: { id: '1', name: 'Open', category: 'todo' },
      priority: 'high',
      container: { id: 'PROJ', key: 'PROJ', name: 'Project One', kind: 'project' },
      description: 'Steps to reproduce',
      comments: [
        { id: '1', body: 'first', createdAt: null, author: { name: 'Mona', avatarUrl: null } },
        { id: '2', body: 'second', createdAt: null, author: { name: 'Linus', avatarUrl: null } },
        { id: '3', body: 'third', createdAt: null, author: { name: 'Gina', avatarUrl: null } },
        { id: '4', body: 'fourth', createdAt: null, author: { name: 'Ada', avatarUrl: null } },
      ],
    });
    expect(summary).toContain('**PROJ-1 · Fix \\*login\\*** — Open · high · Project One');
    expect(summary).toContain('Steps to reproduce');
    expect(summary).toContain('**Linus**: second');
    expect(summary).toContain('**Ada**: fourth');
    expect(summary).not.toContain('**Mona**: first');
    const huge = summarizeForChat({
      provider: 'ext-jira-datacenter',
      id: 'PROJ-2',
      identifier: 'PROJ-2',
      title: 'Big',
      url: 'https://jira.example.com/browse/PROJ-2',
      state: null,
      description: 'x'.repeat(100_000),
    });
    expect(huge.length).toBeLessThanOrEqual(14_000);
    expect(huge).toContain('(truncated)');
    const withComment = summarizeForChat({
      provider: 'ext-jira-datacenter',
      id: 'PROJ-3',
      identifier: 'PROJ-3',
      title: 'Long with comment',
      url: 'https://jira.example.com/browse/PROJ-3',
      state: null,
      description: 'x'.repeat(100_000),
      comments: [
        { id: '1', body: 'older', createdAt: null, author: { name: 'Mona', avatarUrl: null } },
        { id: '2', body: 'newest comment must survive the long description', createdAt: null, author: { name: 'Ada', avatarUrl: null } },
      ],
    });
    expect(withComment.length).toBeLessThanOrEqual(14_000);
    expect(withComment).toContain('(truncated)');
    expect(withComment).toContain('**Ada**: newest comment must survive the long description');
  });

  test('turns selected text into a single trimmed Jira issue summary', () => {
    expect(createIssueSummary('  Login\n\ntimeout   on mobile  ')).toBe('Login timeout on mobile');
    expect(createIssueSummary('   ')).toBe('');
    expect(createIssueSummary('x'.repeat(5_000)).length).toBe(4_096);
  });
});