// Progressive-disclosure thresholds and core-field selection for the issue
// preview. Kept pure so tests can pin the collapse rules without layout.

import type { DetailMetaRow } from './issue.ts';

export const VISIBLE_CUSTOM_FIELDS = 3;
export const VISIBLE_ISSUE_LINKS = 5;
export const VISIBLE_ATTACHMENTS = 5;

export const LONG_DESCRIPTION_CHARS = 700;
export const LONG_DESCRIPTION_LINES = 10;
export const LONG_CUSTOM_VALUE_CHARS = 180;
export const LONG_CUSTOM_VALUE_LINES = 3;
export const LONG_COMMENT_CHARS = 900;
export const LONG_COMMENT_LINES = 12;

export const isLongText = (
  value: string | null | undefined,
  maxChars: number,
  maxLines: number,
): boolean => {
  const text = (value ?? '').trim();
  if (text === '') return false;
  if (text.length > maxChars) return true;
  return text.split(/\r?\n/).length > maxLines;
};

export const isCoreMetaRow = (row: DetailMetaRow): boolean => {
  if (row.kind === 'parent' || row.kind === 'assignee' || row.kind === 'labels') return true;
  if (row.kind !== 'text') return false;
  if (row.label === 'Project' || row.label === 'Updated') return true;
  const id = row.fieldId ?? '';
  return id === 'priority'
    || id === 'issue-type'
    || id === 'story-points'
    || id === 'due-date';
};
