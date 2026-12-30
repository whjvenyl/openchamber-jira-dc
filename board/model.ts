// Pure board helpers: column resolution, workflow transition matching, agent
// presentation and the first-message prompt. Kept free of DOM and host APIs so
// the board page behavior is deterministic and unit-testable.

import type { GuestSessionRecord } from '@openchamber/sdk';
import type { EditBoardColumn, EditBoardIssue, EditTransition } from '../src/shared/edit-contract.ts';

export type AgentTone = 'neutral' | 'info' | 'success' | 'warning' | 'error';
export type AgentState = { label: string; tone: AgentTone; attention: boolean };

export const agentStateOf = (session: GuestSessionRecord | null | undefined): AgentState | null => {
  if (!session) return null;
  if (session.activity === 'waiting-question') return { label: 'Question', tone: 'warning', attention: true };
  if (session.activity === 'waiting-permission') return { label: 'Permission', tone: 'warning', attention: true };
  if (session.activity === 'running' || session.activity === 'retrying') return { label: 'Running', tone: 'info', attention: false };
  if (session.activity === 'idle') {
    if (session.outcome === 'completed') return { label: 'Finished', tone: 'success', attention: session.unread === true };
    if (session.outcome === 'failed') return { label: 'Failed', tone: 'error', attention: true };
    return { label: 'Idle', tone: 'neutral', attention: false };
  }
  return { label: 'Linked', tone: 'neutral', attention: false };
};

export const columnOfIssue = (issue: Pick<EditBoardIssue, 'state'>, columns: readonly EditBoardColumn[]): EditBoardColumn | null => {
  const byStatus = columns.find((column) => column.statusIds.includes(issue.state.id));
  if (byStatus) return byStatus;
  const category = issue.state.category;
  if (category) {
    const byCategory = columns.find((column) => column.categories.includes(category) && column.statusIds.length === 0);
    if (byCategory) return byCategory;
    const loose = columns.find((column) => column.categories.includes(category));
    if (loose) return loose;
  }
  return columns.find((column) => column.id === 'other') ?? null;
};

export const transitionForColumn = (
  transitions: readonly EditTransition[],
  column: Pick<EditBoardColumn, 'statusIds' | 'statusNames' | 'categories'>,
  currentStatusId: string,
): EditTransition | null => {
  if (column.statusIds.includes(currentStatusId)) return null;
  const byStatus = column.statusIds.length > 0
    ? transitions.find((transition) => transition.toId !== null && column.statusIds.includes(transition.toId))
    : null;
  if (byStatus) return byStatus;
  const names = column.statusNames.map((name) => name.toLowerCase());
  const byName = names.length > 0
    ? transitions.find((transition) => names.includes(transition.toName.toLowerCase()))
    : null;
  if (byName) return byName;
  const categories = column.categories;
  if (categories.length > 0) {
    return transitions.find((transition) => transition.toCategory !== null && categories.includes(transition.toCategory)) ?? null;
  }
  return null;
};

const escapeMarkdown = (value: string): string => value.replace(/\\/g, '\\\\').replace(/[*_`~]/g, '\\$&');

export const buildAgentPrompt = (issue: Pick<EditBoardIssue, 'identifier' | 'title' | 'url' | 'issueType' | 'priority' | 'assignee' | 'labels' | 'description' | 'parent'>): string => {
  const header = `**${issue.identifier} · ${escapeMarkdown(issue.title)}**`;
  const meta: string[] = [];
  if (issue.issueType) meta.push(issue.issueType);
  if (issue.priority) meta.push(issue.priority);
  if (issue.assignee) meta.push(issue.assignee);
  if (meta.length > 0) {
    const lines = [`Work on this Jira issue: ${header} — ${meta.join(' · ')}`, issue.url];
    if (issue.parent) lines.push(`Parent: ${issue.parent.identifier} ${issue.parent.title}`);
    if (issue.labels.length > 0) lines.push(`Labels: ${issue.labels.join(', ')}`);
    const description = issue.description.trim();
    if (description !== '') lines.push(`\n## Description\n\n${description}`);
    return lines.join('\n');
  }
  const lines = [`Work on this Jira issue: ${header}`, issue.url];
  if (issue.parent) lines.push(`Parent: ${issue.parent.identifier} ${issue.parent.title}`);
  if (issue.labels.length > 0) lines.push(`Labels: ${issue.labels.join(', ')}`);
  const description = issue.description.trim();
  if (description !== '') lines.push(`\n## Description\n\n${description}`);
  return lines.join('\n');
};

export const issueMatchesQuery = (issue: Pick<EditBoardIssue, 'identifier' | 'title' | 'assignee' | 'labels' | 'issueType' | 'priority'>, query: string): boolean => {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  const haystack = [
    issue.identifier,
    issue.title,
    issue.assignee ?? '',
    issue.issueType,
    issue.priority ?? '',
    ...issue.labels,
  ].join(' ').toLowerCase();
  return needle.split(/\s+/).every((token) => haystack.includes(token));
};

export const issueLinkKey = (issueUrl: string, identifier: string): string => {
  let host = '';
  try {
    host = new URL(issueUrl).host.toLowerCase().replace(/[^a-z0-9.-]/g, '');
  } catch {
    host = '';
  }
  const suffix = host === '' ? identifier : `${host}:${identifier}`;
  return `jira-board-link:${suffix}`.slice(0, 120);
};
const ISSUE_PREFIX = /^([A-Z][A-Z0-9_]+)-\d+$/;

// Pick the Jira project that owns the board's issues when the selected scope
// does not expose a project (for example a board outside the current scope
// page or a favourite-filter scope). Ties keep the first issue's project.
export const dominantProjectKey = (identifiers: readonly string[]): string | null => {
  const counts = new Map<string, number>();
  for (const identifier of identifiers) {
    const key = ISSUE_PREFIX.exec(identifier.trim().toUpperCase())?.[1] ?? null;
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [key, count] of counts) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
};
// A bare issue number typed into board search should find that key in the
// board's project, not only Jira text fields that happen to contain the number.
export const numericIssueSearchJql = (query: string, projectKey: string | null): string | null => {
  const trimmed = query.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  if (!projectKey) return null;
  const key = `${projectKey.toUpperCase()}-${trimmed}`;
  return `(text ~ "${trimmed}" OR key = "${key}")`;
};
