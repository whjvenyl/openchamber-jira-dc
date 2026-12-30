import { describe, expect, test } from 'bun:test';

import {
  isCoreMetaRow,
  isLongText,
  LONG_COMMENT_CHARS,
  LONG_CUSTOM_VALUE_CHARS,
  LONG_DESCRIPTION_CHARS,
  VISIBLE_ATTACHMENTS,
  VISIBLE_CUSTOM_FIELDS,
  VISIBLE_ISSUE_LINKS,
} from './index.ts';

describe('issue preview disclosure rules', () => {
  test('detects long text by character count and line count', () => {
    expect(isLongText('', 10, 2)).toBe(false);
    expect(isLongText('short', 10, 2)).toBe(false);
    expect(isLongText('12345678901', 10, 2)).toBe(true);
    expect(isLongText('one\ntwo\nthree', 100, 2)).toBe(true);
    expect(isLongText('one\ntwo', 100, 2)).toBe(false);
    expect(isLongText('x'.repeat(LONG_DESCRIPTION_CHARS), LONG_DESCRIPTION_CHARS, 10)).toBe(false);
    expect(isLongText('x'.repeat(LONG_DESCRIPTION_CHARS + 1), LONG_DESCRIPTION_CHARS, 10)).toBe(true);
    expect(isLongText('x'.repeat(LONG_CUSTOM_VALUE_CHARS + 1), LONG_CUSTOM_VALUE_CHARS, 3)).toBe(true);
    expect(isLongText('x'.repeat(LONG_COMMENT_CHARS + 1), LONG_COMMENT_CHARS, 12)).toBe(true);
  });

  test('keeps core metadata visible and moves secondary/custom detail behind disclosure', () => {
    const summary = {
      provider: 'ext-jira-datacenter',
      id: 'PROJ-1',
      identifier: 'PROJ-1',
      title: 'Issue',
      url: 'https://jira.example.com/browse/PROJ-1',
      state: null,
    };
    expect(isCoreMetaRow({ kind: 'assignee', label: 'Assignee', name: 'Rivera Alex', avatarUrl: null })).toBe(true);
    expect(isCoreMetaRow({ kind: 'labels', label: 'Labels', labels: [] })).toBe(true);
    expect(isCoreMetaRow({ kind: 'parent', label: 'Parent', item: summary })).toBe(true);
    expect(isCoreMetaRow({ kind: 'text', label: 'Project', value: 'Project One' })).toBe(true);
    expect(isCoreMetaRow({ kind: 'text', label: 'Priority', value: 'High', fieldId: 'priority' })).toBe(true);
    expect(isCoreMetaRow({ kind: 'text', label: 'Type', value: 'Task', fieldId: 'issue-type' })).toBe(true);
    expect(isCoreMetaRow({ kind: 'text', label: 'Story points', value: '5', fieldId: 'story-points' })).toBe(true);
    expect(isCoreMetaRow({ kind: 'text', label: 'Due date', value: 'None', fieldId: 'due-date' })).toBe(true);
    expect(isCoreMetaRow({ kind: 'text', label: 'Updated', value: 'now' })).toBe(true);
    expect(isCoreMetaRow({ kind: 'text', label: 'Reporter', value: 'Chen Maya', fieldId: 'reporter' })).toBe(false);
    expect(isCoreMetaRow({ kind: 'text', label: 'Sprint', value: 'Sprint 7', fieldId: 'sprint' })).toBe(false);
    expect(VISIBLE_CUSTOM_FIELDS).toBe(3);
    expect(VISIBLE_ISSUE_LINKS).toBe(5);
    expect(VISIBLE_ATTACHMENTS).toBe(5);
  });
});
