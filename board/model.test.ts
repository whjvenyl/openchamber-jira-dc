import { describe, expect, test } from 'bun:test';

import type { GuestSessionRecord } from '@openchamber/sdk';
import type { EditBoardColumn, EditBoardIssue, EditTransition } from '../src/shared/edit-contract.ts';
import {
  agentStateOf,
  buildAgentPrompt,
  columnOfIssue,
  dominantProjectKey,
  issueLinkKey,
  issueMatchesQuery,
  mergeBoardColumns,
  numericIssueSearchJql,
  transitionForColumn,
} from './model.ts';

const column = (overrides: Partial<EditBoardColumn> = {}): EditBoardColumn => ({
  id: 'in-progress',
  name: 'In Progress',
  statusIds: ['3'],
  statusNames: ['In Progress'],
  categories: ['in-progress'],
  ...overrides,
});

const issue = (overrides: Partial<EditBoardIssue> = {}): EditBoardIssue => ({
  identifier: 'ORBIT-210',
  title: 'Design system',
  url: 'https://jira.example.com/browse/ORBIT-210',
  state: { id: '3', name: 'In Progress', category: 'in-progress' },
  issueType: 'Task',
  priority: 'High',
  assignee: 'Rivera Alex',
  labels: ['Frontend'],
  updatedAt: '2026-12-30T10:00:00.000Z',
  description: '## Goal\n\nUnify the shell.',
  commentCount: 2,
  attachmentCount: 1,
  parent: null,
  ...overrides,
});

const transition = (overrides: Partial<EditTransition> = {}): EditTransition => ({
  id: '11',
  name: 'Start progress',
  toId: '3',
  toName: 'In Progress',
  toCategory: 'in-progress',
  ...overrides,
});

const session = (overrides: Partial<GuestSessionRecord> = {}): GuestSessionRecord => ({
  id: 'ses-1',
  title: 'Design system',
  projectId: 'p1',
  directory: '/repo',
  parentId: null,
  createdAt: 1,
  updatedAt: 1,
  archivedAt: null,
  worktree: null,
  activity: 'idle',
  outcome: null,
  items: [],
  ...overrides,
});

describe('board helpers', () => {
  test('maps session activity to card agent status and attention', () => {
    expect(agentStateOf(null)).toBeNull();
    expect(agentStateOf(session({ activity: 'running' }))).toEqual({ label: 'Running', tone: 'info', attention: false });
    expect(agentStateOf(session({ activity: 'waiting-question' }))).toEqual({ label: 'Question', tone: 'warning', attention: true });
    expect(agentStateOf(session({ activity: 'waiting-permission' }))).toEqual({ label: 'Permission', tone: 'warning', attention: true });
    expect(agentStateOf(session({ activity: 'idle', outcome: 'completed' }))).toEqual({ label: 'Finished', tone: 'success', attention: false });
    expect(agentStateOf(session({ activity: 'idle', outcome: 'completed', unread: true }))).toEqual({ label: 'Finished', tone: 'success', attention: true });
    expect(agentStateOf(session({ activity: 'idle', outcome: 'failed' }))).toEqual({ label: 'Failed', tone: 'error', attention: true });
  });

  test('resolves cards to columns by status id and category fallback', () => {
    const columns = [column({ id: 'todo', name: 'To Do', statusIds: ['1'], statusNames: ['Open'], categories: ['todo'] }), column()];
    expect(columnOfIssue(issue(), columns)?.id).toBe('in-progress');
    expect(columnOfIssue(issue({ state: { id: '99', name: 'Backlog', category: 'todo' } }), columns)?.id).toBe('todo');
    expect(columnOfIssue(issue({ state: { id: '99', name: 'Weird', category: null } }), columns)).toBeNull();
  });

  test('merges board columns across issue pages without dropping earlier statuses', () => {
    const current = [
      column({ id: 'todo', name: 'To Do', statusIds: ['1'], statusNames: ['Open'], categories: ['todo'] }),
      column(),
    ];
    const incoming = [
      column({ id: 'in-progress', statusIds: ['3', '4'], statusNames: ['In Progress', 'Review'], categories: ['in-progress'] }),
      column({ id: 'other', name: 'Other', statusIds: ['9'], statusNames: ['Blocked'], categories: [] }),
    ];
    const merged = mergeBoardColumns(current, incoming);
    expect(merged.map((entry) => entry.id)).toEqual(['todo', 'in-progress', 'other']);
    expect(merged[1]).toEqual({
      id: 'in-progress',
      name: 'In Progress',
      statusIds: ['3', '4'],
      statusNames: ['In Progress', 'Review'],
      categories: ['in-progress'],
    });
    expect(merged[2]).toMatchObject({ id: 'other', statusIds: ['9'] });
    expect(mergeBoardColumns(merged, [column({ id: 'done', name: 'Done', statusIds: ['5'] })])[0]?.id).toBe('todo');
  });

  test('matches drag targets to real allowed transitions', () => {
    const target = column({ id: 'done', name: 'Done', statusIds: ['4'], statusNames: ['Done'], categories: ['done'] });
    expect(transitionForColumn([transition({ id: '2', toId: '4', toName: 'Done', toCategory: 'done' })], target, '3')?.id).toBe('2');
    expect(transitionForColumn([transition({ id: '3', toName: 'Done', toId: null, toCategory: null })], target, '3')?.id).toBe('3');
    expect(transitionForColumn([transition({ id: '4', toCategory: 'done', toId: null, toName: 'Closed' })], target, '3')?.id).toBe('4');
    expect(transitionForColumn([transition()], target, '3')).toBeNull();
    expect(transitionForColumn([transition({ toId: '3' })], column(), '3')).toBeNull();
  });

  test('builds a Jira context prompt for the agent first message', () => {
    const prompt = buildAgentPrompt(issue());
    expect(prompt).toContain('ORBIT-210 · Design system');
    expect(prompt).toContain('https://jira.example.com/browse/ORBIT-210');
    expect(prompt).toContain('Task · High · Rivera Alex');
    expect(prompt).toContain('Labels: Frontend');
    expect(prompt).toContain('## Goal\n\nUnify the shell.');
  });

  test('filters cards and keys links by server host', () => {
    expect(issueMatchesQuery(issue(), 'frontend high')).toBe(true);
    expect(issueMatchesQuery(issue(), 'mobile')).toBe(false);
    expect(issueLinkKey('https://jira.example.com/browse/ORBIT-210', 'ORBIT-210')).toBe('jira-board-link:jira.example.com:ORBIT-210');
    expect(issueLinkKey('not a url', 'ORBIT-210')).toBe('jira-board-link:ORBIT-210');
    expect(dominantProjectKey(['PISANG-1', 'PISANG-2', 'OTHER-9'])).toBe('PISANG');
    expect(dominantProjectKey(['ORBIT-1', 'ENG-2'])).toBe('ORBIT');
    expect(dominantProjectKey(['not-a-key'])).toBeNull();
    expect(numericIssueSearchJql('210', 'PISANG')).toBe('(text ~ "210" OR key = "PISANG-210")');
    expect(numericIssueSearchJql('210', null)).toBeNull();
    expect(numericIssueSearchJql('my bugs', 'PISANG')).toBeNull();
  });
});
