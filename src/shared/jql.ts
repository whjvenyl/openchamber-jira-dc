// Pure Jira search-language rules shared by the service JQL builder and the
// panel's read-only JQL preview. No Node, DOM, or extension imports here.

import type { TrackerProviderPriority, TrackerProviderStateCategory } from '@openchamber/sdk';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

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

/** Parse the comma/space-separated pinned project keys setting. */
const JQL_KEYWORDS = new Set(['AND', 'OR', 'NOT', 'IN', 'IS', 'EMPTY', 'ORDER', 'BY', 'ASC', 'DESC']);

export type NaturalJql = {
  conditions: string[];
  /** True when the query looks like a natural-language filter rather than text search. */
  matched: boolean;
};

/**
 * Translate a natural-language query such as "my open bugs in ENG this sprint"
 * into JQL conditions. A bare word or two stays text search; a query needs a
 * person/project/sprint anchor or at least three cues to become structured.
 */
// Explicit JQL-ish assignee clauses let the panel filter by a chosen person
// without changing the tracker list contract (whose people option is only
// any/me/created). The clause is removed before natural-language parsing.
export const extractExplicitAssignee = (query: string): { conditions: string[]; rest: string } => {
  const conditions: string[] = [];
  if (typeof query !== 'string' || query === '') return { conditions, rest: '' };
  const rest = query.replace(/(?:^|\s)assignee\s*=\s*"(?:\\.|[^"\\])*"(?=\s|$)/gi, (match) => {
    const raw = /assignee\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(match)?.[1] ?? '';
    const value = raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
    if (value !== '') {
      const condition = `assignee = "${escapeJqlString(value)}"`;
      if (!conditions.includes(condition)) conditions.push(condition);
    }
    return ' ';
  }).trim();
  return { conditions, rest };
};

export const queryMentionsPriority = (query: string): boolean =>
  /\bpriority\b|\bp[1-5]\b/i.test(query);

/** JQL explicitly passed through with the `jql:` prefix instead of natural language. */
export const rawJqlFromQuery = (query: string): string | null => {
  if (typeof query !== 'string') return null;
  const trimmed = query.trim();
  if (!/^jql:/i.test(trimmed)) return null;
  return trimmed.slice(4).trim();
};

export const parseNaturalJql = (query: string, priorityNames: readonly string[] = []): NaturalJql => {
  const trimmed = query.trim();
  if (trimmed === '' || isIssueKey(trimmed)) return { conditions: [], matched: false };
  const lower = trimmed.toLowerCase();
  const conditions: string[] = [];
  let anchor = false;

  const reporterByMe = /\b(?:reported|created|raised)\s+by\s+me\b|\bi\s+(?:reported|created|raised)\b|\bmy\s+(?:reported|created|raised)\b/.test(lower);
  const assignedToMe = !reporterByMe && (/\bmy\b|\bmine\b|\bassigned\s+to\s+me\b|\bme\b/.test(lower));
  if (reporterByMe) {
    conditions.push('reporter = currentUser()');
    anchor = true;
  } else if (assignedToMe) {
    conditions.push('assignee = currentUser()');
    anchor = true;
  }

  if (/\bopen\b|\bunresolved\b/.test(lower)) conditions.push('statusCategory != Done');
  if (/\b(done|closed|resolved)\b/.test(lower)) conditions.push('statusCategory = Done');
  if (/\bto\s+do\b|\btodo\b/.test(lower)) conditions.push('statusCategory = "To Do"');
  if (/\bin\s+progress\b/.test(lower)) conditions.push('statusCategory = "In Progress"');

  if (/\bbugs?\b/.test(lower)) conditions.push('issuetype = Bug');
  else if (/\btasks?\b/.test(lower)) conditions.push('issuetype = Task');
  else if (/\bstor(?:y|ies)\b(?!\s+points?)/.test(lower)) conditions.push('issuetype = Story');
  else if (/\bepics?\b/.test(lower)) conditions.push('issuetype = Epic');
  else if (/\bsub-?tasks?\b/.test(lower)) conditions.push('issuetype = Sub-task');

  if (/\b(?:this|current|open)\s+sprint\b|\bsprint\b/.test(lower)) {
    conditions.push('sprint in openSprints()');
    if (/\b(this|current)\s+sprint\b/.test(lower)) anchor = true;
  }
  if (/\bbacklog\b/.test(lower)) {
    conditions.push('sprint is EMPTY');
    anchor = true;
  }

  if (/\boverdue\b/.test(lower)) {
    conditions.push('(duedate < now() AND statusCategory != Done)');
    anchor = true;
  } else if (/\bdue\s+(?:today|this\s+day)\b/.test(lower)) {
    conditions.push('(duedate >= startOfDay() AND duedate <= endOfDay())');
    anchor = true;
  } else if (/\bdue\s+this\s+week\b/.test(lower)) {
    conditions.push('(duedate >= startOfWeek() AND duedate <= endOfWeek())');
    anchor = true;
  } else if (/\bdue\s+this\s+month\b/.test(lower)) {
    conditions.push('(duedate >= startOfMonth() AND duedate <= endOfMonth())');
    anchor = true;
  }

  let priorityLevel: TrackerProviderPriority | null = null;
  const priorityPhrase = /\b(?:priority\s+(highest|urgent|critical|blocker|high|medium|normal|low|lowest))\b|\b((?:highest|urgent|critical|blocker|high|medium|normal|low|lowest)\s+priority)\b/i.exec(trimmed);
  if (priorityPhrase) {
    const word = (priorityPhrase[1] ?? priorityPhrase[2] ?? '').split(/\s+/)[0] ?? '';
    priorityLevel = mapPriorityName(word);
  } else {
    const p = /\bp([1-5])\b/i.exec(trimmed);
    if (p?.[1]) priorityLevel = mapPriorityName(p[1]);
  }
  if (priorityLevel && priorityLevel !== 'none') {
    const names = priorityFilterNames(priorityLevel, priorityNames);
    if (names.length > 0) {
      conditions.push(`priority in (${names.map((name) => `"${escapeJqlString(name)}"`).join(', ')})`);
      anchor = true;
    }
  }

  for (const match of trimmed.matchAll(/\b(?:label|labels|tag|tagged)[:=\s]+["']?([A-Za-z0-9_.-]+)["']?/gi)) {
    const label = match[1]?.trim();
    if (label) conditions.push(`labels = "${escapeJqlString(label)}"`);
  }

  const ignore = new Set<string>();
  for (const match of trimmed.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? []) {
    const prefix = match.split('-')[0];
    if (prefix) ignore.add(prefix.toUpperCase());
  }
  const projects: string[] = [];
  for (const match of trimmed.match(/\b[A-Z][A-Z0-9]{1,9}\b/g) ?? []) {
    if (JQL_KEYWORDS.has(match) || ignore.has(match) || projects.includes(match)) continue;
    if (!PROJECT_KEY.test(match)) continue;
    projects.push(match);
  }
  for (const project of projects) {
    conditions.push(`project = "${escapeJqlString(project)}"`);
    anchor = true;
  }

  const quoted: string[] = [];
  for (const match of trimmed.matchAll(/"([^"]+)"/g)) {
    const phrase = match[1]?.trim();
    if (phrase) quoted.push(phrase);
  }

  const unique = [...new Set(conditions)];
  const matched = unique.length > 0 && (anchor || unique.length >= 3);
  if (matched) {
    for (const phrase of quoted) {
      const condition = `text ~ "${escapeJqlString(phrase)}"`;
      if (!unique.includes(condition)) unique.push(condition);
    }
  }
  return { conditions: unique, matched };
};

