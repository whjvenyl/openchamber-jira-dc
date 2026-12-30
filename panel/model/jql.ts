// Preview the Jira Data Center tracker's natural-language search as JQL.
// The service does the actual translation; this mirrors it for the panel's
// read-only preview and Apply button.

import { extractExplicitAssignee, parseNaturalJql, rawJqlFromQuery } from '../../src/shared/jql.ts';
import { issueKeyFromInput } from './index.ts';

export type PreviewJqlResult = {
  jql: string;
  warning?: string;
  raw?: boolean;
};

const PREVIEW_PRIORITIES = ['Highest', 'Urgent', 'Critical', 'High', 'Medium', 'Low', 'Lowest'];

export const previewJql = (nl: string, personUsername?: string | null): PreviewJqlResult => {
  const trimmed = typeof nl === 'string' ? nl.trim() : '';
  const raw = rawJqlFromQuery(trimmed);
  if (raw !== null) {
    if (raw === '') return { jql: '', warning: 'Write JQL after jql: (for example jql: project = ORBIT).' };
    return { jql: raw, raw: true };
  }
  const conditions: string[] = [];
  let explicitPerson = false;
  if (typeof personUsername === 'string' && personUsername.trim() !== '') {
    const escaped = personUsername.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const condition = `assignee = "${escaped}"`;
    if (!conditions.includes(condition)) conditions.push(condition);
    explicitPerson = true;
  }
  if (trimmed !== '') {
    const explicit = extractExplicitAssignee(trimmed);
    for (const condition of explicit.conditions) {
      if (!conditions.includes(condition)) conditions.push(condition);
      explicitPerson = true;
    }
    const rest = explicit.rest.trim();
    if (rest !== '') {
      const key = issueKeyFromInput(rest);
      if (key !== null) {
        conditions.push(`key = "${key}"`);
      } else {
        const parsed = parseNaturalJql(rest, PREVIEW_PRIORITIES);
        if (!parsed.matched || parsed.conditions.length === 0) {
          const escaped = rest.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
          conditions.push(`text ~ "${escaped}"`);
        } else {
          for (const condition of parsed.conditions) {
            const overridden = explicitPerson && condition === 'assignee = currentUser()';
            if (!overridden && !conditions.includes(condition)) conditions.push(condition);
          }
        }
      }
    }
  }
  if (conditions.length > 0) return { jql: conditions.join(' AND ') };
  return { jql: '', warning: 'No keywords recognized' };
};
