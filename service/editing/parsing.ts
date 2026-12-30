import type { EditOption } from '../../src/shared/edit-contract.ts';
import { isRecord, normalizeIssueKey, textOf, truncate } from '../jira/rules.ts';
import { EditingError } from './types.ts';

export const instanceFromIssueUrl = (issueUrl: unknown): string | null => {
  if (typeof issueUrl !== 'string' || issueUrl.length > 2_048 || issueUrl.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(issueUrl);
  } catch {
    return null;
  }
  // Editing requests carry the personal access token, so only TLS origins are
  // accepted. Plain HTTP would expose the token on the network.
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  const lower = url.pathname.toLowerCase();
  const marker = '/browse/';
  const index = lower.lastIndexOf(marker);
  if (index < 0) return null;
  const key = url.pathname.slice(index + marker.length).replace(/\/+$/, '');
  if (normalizeIssueKey(key) === null) return null;
  const prefix = url.pathname.slice(0, index).replace(/\/+$/, '');
  return `${url.origin}${prefix}`;
};


export const parseJson = (body: string): unknown => {
  if (body.trim() === '') return null;
  try {
    return JSON.parse(body);
  } catch {
    throw new EditingError('Jira answered with something other than JSON.', 502, 'JIRA_MALFORMED');
  }
};

type ParsedFailure = { message: string; fields: string[] };

export const parseFailure = (body: string): ParsedFailure => {
  const fields: string[] = [];
  try {
    const parsed = JSON.parse(body) as unknown;
    if (isRecord(parsed)) {
      const messages: string[] = [];
      if (Array.isArray(parsed.errorMessages)) {
        messages.push(...parsed.errorMessages.filter((value): value is string => typeof value === 'string' && value.trim() !== ''));
      }
      if (isRecord(parsed.errors)) {
        for (const [field, value] of Object.entries(parsed.errors)) {
          if (typeof value === 'string' && value.trim() !== '') {
            messages.push(`${field}: ${value}`);
            fields.push(field);
          }
        }
      }
      if (messages.length === 0 && typeof parsed.message === 'string' && parsed.message.trim() !== '') messages.push(parsed.message);
      if (messages.length > 0) return { message: messages.join(' '), fields };
    }
  } catch {
    // fall through to the raw body
  }
  return { message: truncate(body.trim(), 300), fields };
};


export const optionOf = (value: unknown): EditOption | null => {
  if (!isRecord(value)) return null;
  const rawId = typeof value.id === 'number' ? String(value.id) : textOf(value.id);
  const name = textOf(value.name)?.trim() ?? textOf(value.value)?.trim() ?? null;
  if (!rawId || !name) return null;
  return { id: rawId.trim(), name: truncate(name, 120) };
};

export const optionsOf = (value: unknown): EditOption[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: EditOption[] = [];
  for (const entry of value) {
    const option = optionOf(entry);
    if (!option || seen.has(option.id)) continue;
    seen.add(option.id);
    result.push(option);
    if (result.length >= 500) break;
  }
  return result;
};

export const idsOf = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (isRecord(entry) && entry.id !== undefined && entry.id !== null) return [String(entry.id)];
    if (typeof entry === 'string' || typeof entry === 'number') return [String(entry)];
    return [];
  });
};

export const parseLabels = (value: unknown): string[] => {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const entry of values) {
    if (typeof entry !== 'string') continue;
    const label = entry.trim();
    if (label === '' || seen.has(label)) continue;
    seen.add(label);
    labels.push(truncate(label, 255));
    if (labels.length >= 100) break;
  }
  return labels;
};


