// Shared agent-start prompt and small link helpers. Keeps the first message
// consistent whether work starts from the rail panel or the Jira Board.

import type { EditCustomField } from '../../src/shared/edit-contract.ts';

export type AgentPromptIssue = {
  identifier: string;
  title: string;
  url: string;
  issueType?: string | null;
  priority?: string | null;
  assignee?: string | null;
  labels?: readonly string[];
  description?: string | null;
  parent?: { identifier: string; title: string } | null;
};

const escapeMarkdown = (value: string): string => value.replace(/\\/g, '\\\\').replace(/[*_`~]/g, '\\$&');

export const buildAgentPrompt = (issue: AgentPromptIssue): string => {
  const header = `**${issue.identifier} · ${escapeMarkdown(issue.title)}**`;
  const meta: string[] = [];
  if (issue.issueType) meta.push(issue.issueType);
  if (issue.priority) meta.push(issue.priority);
  if (issue.assignee) meta.push(issue.assignee);
  const lines = [meta.length > 0 ? `Work on this Jira issue: ${header} — ${meta.join(' · ')}` : `Work on this Jira issue: ${header}`, issue.url];
  if (issue.parent) lines.push(`Parent: ${issue.parent.identifier} ${issue.parent.title}`);
  const labels = issue.labels ?? [];
  if (labels.length > 0) lines.push(`Labels: ${labels.join(', ')}`);
  const description = (issue.description ?? '').trim();
  if (description !== '') lines.push(`\n## Description\n\n${description}`);
  return lines.join('\n');
};

export const appendCustomTextareaPrompt = (prompt: string, fields: readonly EditCustomField[]): string => {
  const sections = fields
    .filter((field) => field.kind === 'textarea' && field.value.trim() !== '' && field.value.trim() !== 'None')
    .map((field) => `## ${field.name}\n\n${field.value.trim()}`);
  if (sections.length === 0) return prompt;
  return `${prompt}\n\n${sections.join('\n\n')}`;
};

export const projectIdForDirectory = (
  projects: ReadonlyArray<{ id: string; directory: string }>,
  directory: string | null,
): string | null => {
  if (!directory) return null;
  let best: { id: string; length: number } | null = null;
  for (const project of projects) {
    const base = project.directory.replace(/\/+$/, '');
    if (base === '') continue;
    if (directory === base || directory.startsWith(`${base}/`)) {
      if (!best || base.length > best.length) best = { id: project.id, length: base.length };
    }
  }
  return best?.id ?? null;
};
