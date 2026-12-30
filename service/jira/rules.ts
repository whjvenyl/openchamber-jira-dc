import type { TrackerProviderPriority } from '@openchamber/sdk';
import {
  escapeJqlString,
  extractExplicitAssignee,
  isIssueKey,
  isProjectKey,
  normalizeProjectKey,
  parseNaturalJql,
  priorityFilterNames,
  rawJqlFromQuery,
} from '../../src/shared/jql.ts';

export {
  escapeJqlString,
  extractExplicitAssignee,
  isIssueKey,
  isProjectKey,
  mapPriorityName,
  mapStatusCategory,
  normalizeIssueKey,
  normalizeProjectKey,
  parseNaturalJql,
  priorityFilterNames,
  queryMentionsPriority,
  rawJqlFromQuery,
} from '../../src/shared/jql.ts';
export type { NaturalJql } from '../../src/shared/jql.ts';

// Pure Jira Data Center rules: status/priority mapping, key validation and
// JQL construction. Kept separate from the HTTP layer so they are easy to test.

export type JiraListFilters = {
  state: string;
  people: 'any' | 'me' | 'created';
  priority: 'all' | TrackerProviderPriority;
  containerId: string | null;
  query?: string;
  savedFilter?: string | null;
  boardFilter?: string | null;
};

export const truncate = (value: string, max: number): string => (value.length <= max ? value : value.slice(0, max));
export const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
export const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

export const parseProjectKeyList = (value: unknown): string[] => {
  if (typeof value !== 'string' || value.trim() === '') return [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const token of value.split(/[\s,;]+/)) {
    const key = normalizeProjectKey(token);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
    if (keys.length >= 100) break;
  }
  return keys;
};

export const failureCode = (status: number): string => {
  if (status === 401) return 'JIRA_UNAUTHORIZED';
  if (status === 403) return 'JIRA_FORBIDDEN';
  if (status === 404) return 'JIRA_NOT_FOUND';
  if (status === 409) return 'JIRA_CONFLICT';
  if (status === 429) return 'JIRA_RATE_LIMITED';
  if (status >= 500) return 'JIRA_UPSTREAM';
  return 'JIRA_REJECTED';
};

const sentence = (detail: string): string => {
  const text = detail.trim();
  if (text === '') return '';
  return /[.!?]$/.test(text) ? text : `${text}.`;
};

export const refusalMessage = (status: number, detail: string, waitMs: number | null): string => {
  const said = sentence(detail);
  const lead = (opening: string): string => (said === '' ? `${opening}.` : `${opening}: ${said}`);

  if (status === 401) {
    return `${lead('Jira refused the credential (401)')} Check the personal access token or reconnect the account in Settings → Integrations.`;
  }
  if (status === 403) {
    return `${lead('Jira answered 403')} The account or token does not have permission for this project.`;
  }
  if (status === 404) {
    return `${lead('Jira answered 404')} The issue or project may be gone, or this account cannot see it.`;
  }
  if (status === 429) {
    const wait = waitMs === null ? '' : ` Try again in ${Math.ceil(waitMs / 1_000)} s.`;
    return `${lead('Jira rate-limited the request (429)')}${wait}`;
  }
  return lead(`Jira answered ${status}`);
};

const stateCondition = (state: string): string | null => {
  switch (state) {
    case 'open':
      return 'statusCategory != Done';
    case 'all':
      return null;
    case 'todo':
      return 'statusCategory = "To Do"';
    case 'in-progress':
      return 'statusCategory = "In Progress"';
    case 'done':
      return 'statusCategory = Done';
    default:
      throw new Error(`unknown state filter "${state}"`);
  }
};

const peopleCondition = (people: JiraListFilters['people']): string | null => {
  switch (people) {
    case 'any':
      return null;
    case 'created':
      return 'reporter = currentUser()';
    case 'me':
    default:
      return 'assignee = currentUser()';
  }
};

/** Build the JQL for a board or picker read. An empty jql means no issue can match. */
export const buildJql = (input: JiraListFilters, priorityNames: readonly string[]): { jql: string; matchesNothing: boolean } => {
  if (!['any', 'me', 'created'].includes(input.people)) throw new Error(`unknown people filter "${String(input.people)}"`);
  if (input.priority !== 'all' && !['none', 'urgent', 'high', 'medium', 'low'].includes(input.priority)) {
    throw new Error(`unknown priority filter "${String(input.priority)}"`);
  }
  const rawJql = rawJqlFromQuery(input.query ?? '');
  if (rawJql !== null) {
    if (rawJql === '') throw new Error('Write JQL after jql: (for example jql: project = ORBIT).');
    if (rawJql.length > 4_000) throw new Error('Raw JQL is too long (maximum 4000 characters).');
    return { jql: rawJql, matchesNothing: false };
  }
  const conditions: string[] = [];
  if (input.savedFilter !== undefined && input.savedFilter !== null) {
    if (!/^\d+$/.test(input.savedFilter)) throw new Error('A saved filter id is a number.');
    conditions.push(`filter = "${input.savedFilter}"`);
  }
  if (input.boardFilter !== undefined && input.boardFilter !== null) {
    if (!/^\d+$/.test(input.boardFilter)) throw new Error('A board filter id is a number.');
    conditions.push(`filter = "${input.boardFilter}"`);
  }
  if (input.containerId !== null) {
    const sprint = /^sprint-(\d+)$/.exec(input.containerId);
    if (sprint) {
      conditions.push(`sprint = ${sprint[1]}`);
    } else if (!isProjectKey(input.containerId)) {
      throw new Error(`"${input.containerId}" is not a Jira project key, sprint, or board.`);
    } else {
      conditions.push(`project = "${escapeJqlString(input.containerId)}"`);
    }
  }
  const state = stateCondition(input.state);
  if (state) conditions.push(state);
  const people = peopleCondition(input.people);
  if (people) conditions.push(people);

  if (input.priority === 'none') {
    conditions.push('priority is EMPTY');
  } else if (input.priority !== 'all') {
    const names = priorityFilterNames(input.priority, priorityNames);
    if (names.length === 0) return { jql: '', matchesNothing: true };
    conditions.push(`priority in (${names.map((name) => `"${escapeJqlString(name)}"`).join(', ')})`);
  }

  const rawQuery = input.query?.trim() ?? '';
  if (rawQuery !== '') {
    const explicit = extractExplicitAssignee(rawQuery);
    for (const condition of explicit.conditions) {
      if (!conditions.includes(condition)) conditions.push(condition);
    }
    const query = explicit.rest.trim();
    if (query !== '') {
      if (isIssueKey(query)) {
        const escaped = escapeJqlString(query);
        conditions.push(`(key = "${escaped}" OR text ~ "${escaped}")`);
      } else {
        const natural = parseNaturalJql(query, priorityNames);
        if (natural.matched) {
          for (const condition of natural.conditions) {
            const overridden = explicit.conditions.length > 0 && condition === 'assignee = currentUser()';
            if (!overridden && !conditions.includes(condition)) conditions.push(condition);
          }
        } else {
          const escaped = escapeJqlString(query);
          conditions.push(`text ~ "${escaped}"`);
        }
      }
    }
  }
  return {
    jql: `${conditions.length > 0 ? conditions.join(' AND ') : ''}${conditions.length > 0 ? ' ' : ''}ORDER BY updated DESC`,
    matchesNothing: false,
  };
};
