import type { TrackerProviderPriority, TrackerProviderStateCategory } from '@openchamber/sdk';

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

const normalize = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ');

const STATUS_CATEGORIES: Record<string, TrackerProviderStateCategory> = {
  new: 'todo',
  'to do': 'todo',
  todo: 'todo',
  open: 'todo',
  indeterminate: 'in-progress',
  'in-flight': 'in-progress',
  'in progress': 'in-progress',
  'in-progress': 'in-progress',
  started: 'in-progress',
  done: 'done',
  complete: 'done',
  completed: 'done',
  closed: 'done',
};

export const mapStatusCategory = (category: unknown): TrackerProviderStateCategory | null => {
  if (!isRecord(category)) return null;
  for (const candidate of [category.key, category.name]) {
    if (typeof candidate !== 'string') continue;
    const mapped = STATUS_CATEGORIES[normalize(candidate)];
    if (mapped) return mapped;
  }
  return null;
};

const PRIORITIES: Record<string, TrackerProviderPriority> = {
  highest: 'urgent',
  blocker: 'urgent',
  critical: 'urgent',
  urgent: 'urgent',
  p1: 'urgent',
  '1': 'urgent',
  high: 'high',
  major: 'high',
  p2: 'high',
  '2': 'high',
  medium: 'medium',
  normal: 'medium',
  p3: 'medium',
  '3': 'medium',
  low: 'low',
  lowest: 'low',
  minor: 'low',
  trivial: 'low',
  p4: 'low',
  p5: 'low',
  '4': 'low',
  '5': 'low',
};

export const mapPriorityName = (name: unknown): TrackerProviderPriority => {
  if (typeof name !== 'string') return 'none';
  return PRIORITIES[normalize(name)] ?? 'none';
};

export const priorityFilterNames = (
  priority: 'all' | TrackerProviderPriority,
  available: readonly string[],
): string[] => {
  if (priority === 'all' || priority === 'none') return [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const name of available) {
    if (mapPriorityName(name) !== priority) continue;
    const key = normalize(name);
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
};

export const escapeJqlString = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;
const PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export const isIssueKey = (value: string): boolean => ISSUE_KEY.test(value);
export const isProjectKey = (value: string): boolean => PROJECT_KEY.test(value);

export const normalizeIssueKey = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const key = value.trim().toUpperCase();
  return isIssueKey(key) ? key : null;
};

export const normalizeProjectKey = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const key = value.trim().toUpperCase();
  return isProjectKey(key) ? key : null;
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
    } else if (!PROJECT_KEY.test(input.containerId)) {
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

  const query = input.query?.trim() ?? '';
  if (query !== '') {
    const escaped = escapeJqlString(query);
    conditions.push(isIssueKey(query)
      ? `(key = "${escaped}" OR summary ~ "${escaped}")`
      : `(summary ~ "${escaped}" OR description ~ "${escaped}")`);
  }
  return {
    jql: `${conditions.length > 0 ? conditions.join(' AND ') : ''}${conditions.length > 0 ? ' ' : ''}ORDER BY updated DESC`,
    matchesNothing: false,
  };
};
