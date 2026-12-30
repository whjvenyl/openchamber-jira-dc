// People catalogs, recent people/search history and Jira mention conversion.

import { PRESET_LABELS } from './filters.ts';

export type PersonOption = { id: string; label: string; hint?: string };

export const personOptionsFrom = (
  people: ReadonlyArray<{ username?: string | null; name?: string | null }>,
): PersonOption[] => {
  const options = new Map<string, PersonOption>();
  for (const person of people) {
    const username = typeof person.username === 'string' ? person.username.trim().replace(/\s+/g, ' ').slice(0, 128) : '';
    if (username === '') continue;
    const display = typeof person.name === 'string' ? person.name.trim().replace(/\s+/g, ' ').slice(0, 256) : '';
    const label = display !== '' ? display : username;
    options.set(`user:${username}`, { id: `user:${username}`, label, ...(label !== username ? { hint: username } : {}) });
  }
  return [...options.values()].sort((left, right) => left.label.localeCompare(right.label) || (left.hint ?? '').localeCompare(right.hint ?? ''));
};

export const mergePersonOptions = (
  current: readonly PersonOption[],
  incoming: readonly PersonOption[],
): PersonOption[] => {
  const options = new Map<string, PersonOption>();
  for (const option of current) options.set(option.id, option);
  for (const option of incoming) {
    const previous = options.get(option.id);
    options.set(option.id, { ...previous, ...option });
  }
  return [...options.values()].sort((left, right) => left.label.localeCompare(right.label) || (left.hint ?? '').localeCompare(right.hint ?? ''));
};

export const PEOPLE_OPTIONS = [
  { id: 'me', label: 'Assigned to me' },
  { id: 'created', label: 'Created by me' },
  { id: 'any', label: 'Any person' },
] as const;

export const jiraMentionUsernameFromUrl = (href: string): string | null => {
  if (typeof href !== 'string' || href.trim() === '') return null;
  try {
    const url = new URL(href.trim(), 'https://jira.invalid');
    if (!/\/secure\/ViewProfile\.jspa$/i.test(url.pathname)) return null;
    const username = url.searchParams.get('name')?.trim() ?? '';
    return username === '' || username.length > 256 ? null : username;
  } catch {
    return null;
  }
};

export const mentionQueryAtCaret = (text: string, caret: number): { start: number; query: string } | null => {
  const position = Math.max(0, Math.min(text.length, caret));
  const before = text.slice(0, position);
  const match = /(^|\s)@([\p{L}\p{N}._-]*)$/u.exec(before);
  if (!match) return null;
  const query = match[2] ?? '';
  return { start: position - query.length - 1, query };
};

export const mentionQueryFromStart = (
  text: string,
  caret: number,
  start: number,
): { start: number; query: string } | null => {
  const position = Math.max(0, Math.min(text.length, caret));
  if (!Number.isInteger(start) || start < 0 || start >= position || text[start] !== '@') return null;
  const query = text.slice(start + 1, position);
  if (query.length > 128) return null;
  if (!/^[\p{L}\p{N}._-]*(?:[ \t]+[\p{L}\p{N}._-]+)*[ \t]*$/u.test(query)) return null;
  return { start, query };
};

export const insertMentionToken = (
  text: string,
  caret: number,
  start: number,
  label: string,
): { text: string; caret: number } => {
  const position = Math.max(0, Math.min(text.length, caret));
  const before = text.slice(0, Math.max(0, Math.min(start, position)));
  const after = text.slice(position);
  const token = `@${label.trim()}`;
  const trailing = after === '' || !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
  const inserted = `${token}${trailing}`;
  return { text: `${before}${inserted}${after}`, caret: before.length + inserted.length };
};

export const applyCommentMentions = (text: string, mentions: ReadonlyMap<string, string>): string => {
  let result = text;
  const entries = [...mentions.entries()].sort((left, right) => right[0].length - left[0].length);
  for (const [name, username] of entries) {
    if (name.trim() === '' || username.trim() === '') continue;
    const token = `@${name.trim()}`;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`${escaped}(?![\\p{L}\\p{N}_])`, 'gu');
    result = result.replace(pattern, `[~${username.trim()}]`);
  }
  return result;
};

export type RecentPerson = { username: string; name: string };
export const MAX_RECENT_PEOPLE = 5;

export const recentPeopleKey = (accountName: string | null): string => `jira:recent-people:${accountName?.trim() || 'anon'}`;

export const parseRecentPeople = (value: unknown): RecentPerson[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: RecentPerson[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const username = typeof record.username === 'string' ? record.username.trim().slice(0, 128) : '';
    if (username === '' || seen.has(username.toLowerCase())) continue;
    seen.add(username.toLowerCase());
    const name = typeof record.name === 'string' && record.name.trim() !== '' ? record.name.trim().slice(0, 256) : username;
    result.push({ username, name });
    if (result.length >= MAX_RECENT_PEOPLE) break;
  }
  return result;
};

export const rememberRecentPerson = (list: readonly RecentPerson[], person: RecentPerson): RecentPerson[] => {
  const username = person.username.trim();
  if (username === '') return [...list];
  const name = person.name.trim() || username;
  const rest = list.filter((entry) => entry.username.toLowerCase() !== username.toLowerCase());
  return [{ username, name }, ...rest].slice(0, MAX_RECENT_PEOPLE);
};

export const recentKey = (accountName: string | null): string => `jira:recent:${accountName?.trim() || 'anon'}`;

export const shouldStoreRecent = (value: string): boolean => {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 100 && !PRESET_LABELS.has(trimmed);
};

export const dedupeRecent = (list: string[], value: string): string[] => {
  const filtered = list.filter((entry) => entry !== value);
  return [value, ...filtered].slice(0, 3);
};

