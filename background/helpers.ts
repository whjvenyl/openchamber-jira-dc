// Pure helpers for the hidden background frame: finding Jira keys in chat text,
// building a branch hint from an issue and formatting an issue for the composer.

import type { GuestTrackerItem } from '@openchamber/sdk';

const ISSUE_KEY_RE = /\b[A-Z][A-Z0-9]+-\d+\b/gi;
const ISSUE_KEY = /^[A-Z][A-Z0-9]+-\d+$/;

export const detectKeys = (text: string): string[] => {
  if (typeof text !== 'string' || text === '') return [];
  const matches = text.match(ISSUE_KEY_RE) ?? [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const raw of matches) {
    const key = raw.toUpperCase();
    if (!ISSUE_KEY.test(key) || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
};

export const branchSlugOf = (title: string): string => {
  let slug = (title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug === '') return 'issue';
  if (slug.length > 64) slug = slug.slice(0, 64).replace(/-+$/g, '');
  return slug === '' ? 'issue' : slug;
};

export const branchHintFor = (item: Pick<GuestTrackerItem, 'identifier' | 'title'>): string =>
  `feature/${item.identifier}-${branchSlugOf(item.title ?? '')}`;

const escapeMarkdown = (value: string): string => value.replace(/\\/g, '\\\\').replace(/[*_`~]/g, '\\$&');

/** Turn selected chat text into one trimmed Jira summary line. */
export const createIssueSummary = (text: string, max = 4_096): string =>
  String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();


const DESCRIPTIONS_MAX = 800_000;
const COMMENT_MAX = 65_536;

export const summarizeForChat = (item: GuestTrackerItem, maxChars = 14_000): string => {
  const header = `**${item.identifier} · ${escapeMarkdown(item.title ?? '')}**`;
  const meta: string[] = [];
  if (item.state?.name) meta.push(item.state.name);
  if (item.priority && item.priority !== 'none') meta.push(item.priority);
  if (item.container?.name) meta.push(item.container.name);
  const parts: string[] = [meta.length > 0 ? `${header} — ${meta.join(' · ')}` : header];

  const description = typeof item.description === 'string' ? item.description.trim() : '';
  if (description !== '') {
    parts.push(description.length > DESCRIPTIONS_MAX ? `${description.slice(0, DESCRIPTIONS_MAX)}\n… (truncated)` : description);
  }

  const newest = (item.comments ?? []).slice(-3);
  if (newest.length > 0) {
    const blocks = newest.map((comment) => {
      const author = comment.author?.name?.trim() || 'Unknown';
      const body = typeof comment.body === 'string' ? comment.body : '';
      const clipped = body.length > COMMENT_MAX ? `${body.slice(0, COMMENT_MAX)}\n… (truncated)` : body;
      return `**${escapeMarkdown(author)}**: ${clipped}`;
    });
    parts.push(blocks.join('\n\n'));
  }

  let out = parts.join('\n\n');
  if (out.length > maxChars) {
    const suffix = '\n\n… (truncated)';
    out = `${out.slice(0, Math.max(0, maxChars - suffix.length))}${suffix}`;
  }
  return out;
};
