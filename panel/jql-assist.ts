// Preview the Jira Data Center tracker's natural-language search as JQL.
// The service does the actual translation; this mirrors it for the panel's
// read-only preview and Apply button.

import { parseNaturalJql } from '../service/jira.ts';
import { issueKeyFromInput } from './view.ts';

export type PreviewJqlResult = {
  jql: string;
  warning?: string;
};

const PREVIEW_PRIORITIES = ['Highest', 'Urgent', 'Critical', 'High', 'Medium', 'Low', 'Lowest'];

export const previewJql = (nl: string): PreviewJqlResult => {
  if (typeof nl !== 'string' || nl.trim() === '') return { jql: '', warning: 'No keywords recognized' };
  const trimmed = nl.trim();
  const key = issueKeyFromInput(trimmed);
  if (key !== null) {
    return { jql: `key = "${key}"` };
  }
  const parsed = parseNaturalJql(trimmed, PREVIEW_PRIORITIES);
  if (!parsed.matched || parsed.conditions.length === 0) {
    const escaped = trimmed.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return { jql: `text ~ "${escaped}"` };
  }
  return { jql: parsed.conditions.join(' AND ') };
};
