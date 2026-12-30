import { describe, expect, test } from 'bun:test';

import type { EditCustomField } from '../../src/shared/edit-contract.ts';
import { agentProjectMemoryKey, issueLinkKey, jiraProjectKeyOf, parseAgentSessionLink } from '../../src/shared/agent-links.ts';
import { appendCustomTextareaPrompt, buildAgentPrompt, projectIdForDirectory } from './agent.ts';

const custom = (overrides: Partial<EditCustomField>): EditCustomField => ({
  id: 'customfield_1',
  name: 'Acceptance criteria',
  kind: 'textarea',
  required: false,
  value: '- one',
  selected: [],
  options: [],
  editable: true,
  ...overrides,
});

describe('agent start helpers', () => {
  test('builds one Jira context prompt for panel and board starts', () => {
    const prompt = buildAgentPrompt({
      identifier: 'PISANG-210',
      title: 'Landing Page',
      url: 'https://jira.example.com/browse/PISANG-210',
      issueType: 'Story',
      priority: 'High',
      assignee: 'Rivera Alex',
      labels: ['Frontend'],
      description: '## Goal\n\nMake it simple.',
      parent: { identifier: 'PISANG-100', title: 'Epic' },
    });
    expect(prompt).toContain('PISANG-210 · Landing Page');
    expect(prompt).toContain('Story · High · Rivera Alex');
    expect(prompt).toContain('Parent: PISANG-100 Epic');
    expect(prompt).toContain('Labels: Frontend');
    expect(prompt).toContain('## Description\n\n## Goal\n\nMake it simple.');
  });

  test('appends only filled textarea custom fields to the prompt', () => {
    const base = 'Work on issue';
    expect(appendCustomTextareaPrompt(base, [
      custom({ value: '- criterion' }),
      custom({ id: 'customfield_2', name: 'Notes', kind: 'select', value: 'gold' }),
      custom({ id: 'customfield_3', name: 'Empty', kind: 'textarea', value: 'None' }),
    ])).toBe('Work on issue\n\n## Acceptance criteria\n\n- criterion');
    expect(appendCustomTextareaPrompt(base, [])).toBe(base);
  });

  test('finds the current OpenChamber project by longest directory prefix', () => {
    const projects = [
      { id: 'p1', directory: '/work/app' },
      { id: 'p2', directory: '/work/app/web' },
    ];
    expect(projectIdForDirectory(projects, '/work/app/web/src')).toBe('p2');
    expect(projectIdForDirectory(projects, '/work/app/server')).toBe('p1');
    expect(projectIdForDirectory(projects, '/work/other')).toBeNull();
  });

  test('builds shared session link keys and parses stored links', () => {
    expect(issueLinkKey('https://JIRA.example.com/browse/PISANG-210', 'PISANG-210')).toBe('jira-board-link:jira.example.com:PISANG-210');
    expect(jiraProjectKeyOf('pisang-210')).toBe('PISANG');
    expect(agentProjectMemoryKey('pisang')).toBe('jira-agent-project:PISANG');
    expect(parseAgentSessionLink({
      identifier: 'PISANG-210', url: 'https://jira.example.com/browse/PISANG-210',
      sessionId: 'ses-1', projectId: 'p1', directory: '/work/app', startedAt: 10,
    })).toEqual({
      identifier: 'PISANG-210', url: 'https://jira.example.com/browse/PISANG-210',
      sessionId: 'ses-1', projectId: 'p1', directory: '/work/app', startedAt: 10,
    });
    expect(parseAgentSessionLink({ identifier: 'x' })).toBeNull();
  });
});
