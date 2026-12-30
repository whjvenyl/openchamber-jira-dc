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

const clipWithSuffix = (value: string, maxChars: number): string => {
  if (maxChars <= 0) return '';
  if (value.length <= maxChars) return value;
  const suffix = '… (truncated)';
  if (maxChars <= suffix.length) return value.slice(0, maxChars);
  return `${value.slice(0, maxChars - suffix.length)}${suffix}`;
};

const clipNewestComments = (blocks: readonly string[], maxChars: number): string => {
  if (maxChars <= 0 || blocks.length === 0) return '';
  let out = '';
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index] ?? '';
    const candidate = out === '' ? block : `${block}\n\n${out}`;
    if (candidate.length <= maxChars) {
      out = candidate;
      continue;
    }
    if (out === '') out = clipWithSuffix(block, maxChars);
    break;
  }
  return out;
};

export const summarizeForChat = (item: GuestTrackerItem, maxChars = 14_000): string => {
  const header = `**${item.identifier} · ${escapeMarkdown(item.title ?? '')}**`;
  const meta: string[] = [];
  if (item.state?.name) meta.push(item.state.name);
  if (item.priority && item.priority !== 'none') meta.push(item.priority);
  if (item.container?.name) meta.push(item.container.name);
  let out = meta.length > 0 ? `${header} — ${meta.join(' · ')}` : header;

  const description = typeof item.description === 'string' ? item.description.trim() : '';
  const newest = (item.comments ?? []).slice(-3);
  const commentBlocks = newest.map((comment) => {
    const author = comment.author?.name?.trim() || 'Unknown';
    const body = typeof comment.body === 'string' ? comment.body : '';
    const clipped = body.length > COMMENT_MAX ? `${body.slice(0, COMMENT_MAX)}\n… (truncated)` : body;
    return `**${escapeMarkdown(author)}**: ${clipped}`;
  });
  const available = Math.max(0, maxChars - out.length);
  const hasDescription = description !== '';
  let commentsSection = '';
  if (commentBlocks.length > 0) {
    const fullComments = commentBlocks.join('\n\n');
    const descriptionReserve = hasDescription
      ? Math.min(description.length, Math.max(0, Math.floor(available * 0.55) - 2))
      : 0;
    const commentBudget = Math.max(0, available - (hasDescription ? descriptionReserve + 4 : 2));
    commentsSection = fullComments.length <= commentBudget
      ? fullComments
      : clipNewestComments(commentBlocks, commentBudget);
  }
  const descriptionBudget = Math.max(0, available - (commentsSection !== '' ? commentsSection.length + 2 : 0) - (hasDescription ? 2 : 0));
  const descriptionSection = hasDescription && descriptionBudget > 0
    ? clipWithSuffix(description, Math.min(DESCRIPTIONS_MAX, descriptionBudget))
    : '';
  const parts: string[] = [out];
  if (descriptionSection !== '') parts.push(descriptionSection);
  if (commentsSection !== '') parts.push(commentsSection);
  out = parts.join('\n\n');
  if (out.length > maxChars) out = clipWithSuffix(out, maxChars);
  return out;
};