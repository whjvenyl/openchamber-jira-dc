import { describe, expect, test } from 'bun:test';

import { previewJql } from './jql.ts';

describe('Jira panel natural-language JQL preview', () => {
  test('mirrors the service natural-language search', () => {
    const preview = previewJql('my open bugs in ENG this sprint');
    expect(preview.warning).toBeUndefined();
    expect(preview.jql).toContain('assignee = currentUser()');
    expect(preview.jql).toContain('statusCategory != Done');
    expect(preview.jql).toContain('issuetype = Bug');
    expect(preview.jql).toContain('sprint in openSprints()');
    expect(preview.jql).toContain('project = "ENG"');
  });

  test('passes raw jql through when prefixed with jql:', () => {
    expect(previewJql('jql: project = ORBIT AND labels = "frontend" ORDER BY created DESC')).toEqual({
      jql: 'project = ORBIT AND labels = "frontend" ORDER BY created DESC',
      raw: true,
    });
    expect(previewJql('  JQL: status = Open  ', 'mona')).toEqual({ jql: 'status = Open', raw: true });
    expect(previewJql('jql:   ')).toEqual({ jql: '', warning: 'Write JQL after jql: (for example jql: project = ORBIT).' });
  });

  test('previews an issue key and falls back to text search for plain text', () => {
    expect(previewJql('proj-123')).toEqual({ jql: 'key = "PROJ-123"' });
    expect(previewJql('https://jira.example.com/jira/browse/eng-42')).toEqual({ jql: 'key = "ENG-42"' });
    expect(previewJql('login timeout')).toEqual({ jql: 'text ~ "login timeout"' });
    expect(previewJql('say "hi"')).toEqual({ jql: 'text ~ "say \\"hi\\""' });
    expect(previewJql('   ')).toEqual({ jql: '', warning: 'No keywords recognized' });
  });

  test('previews explicit assignee clauses in search text', () => {
    expect(previewJql('login assignee = "mona"')).toEqual({
      jql: 'assignee = "mona" AND text ~ "login"',
    });
    const override = previewJql('my open bugs assignee = "mona"').jql;
    expect(override).toContain('assignee = "mona"');
    expect(override).not.toContain('currentUser()');
    expect(override).toContain('issuetype = Bug');
  });

  test('combines a selected person with search text and overrides "my"', () => {
    expect(previewJql('', 'mona')).toEqual({ jql: 'assignee = "mona"' });
    expect(previewJql('login timeout', 'mona')).toEqual({ jql: 'assignee = "mona" AND text ~ "login timeout"' });
    expect(previewJql('my open bugs', 'mona').jql).toContain('assignee = "mona"');
    expect(previewJql('my open bugs', 'mona').jql).not.toContain('currentUser()');
    expect(previewJql('PROJ-1', 'mona')).toEqual({ jql: 'assignee = "mona" AND key = "PROJ-1"' });
  });
});
