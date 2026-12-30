import { describe, expect, test } from 'bun:test';

import { previewJql } from './jql-assist.ts';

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

  test('previews an issue key and warns on plain text', () => {
    expect(previewJql('proj-123')).toEqual({ jql: 'key = "PROJ-123"' });
    expect(previewJql('login timeout')).toEqual({ jql: '', warning: 'No keywords recognized' });
    expect(previewJql('   ')).toEqual({ jql: '', warning: 'No keywords recognized' });
  });
});
