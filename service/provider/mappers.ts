import {
  TRACKER_PROVIDER_RESPONSE_MAX,
  type TrackerProviderComment,
  type TrackerProviderContainer,
  type TrackerProviderItem,
  type TrackerProviderItemSummary,
  type TrackerProviderPerson,
} from '@openchamber/sdk';

import {
  type JiraComment,
  type JiraIssue,
  type JiraPerson,
  type JiraProject,
  type JiraStatus,
  CallError,
  jiraTextOf,
} from '../jira/api.ts';
import {
  isRecord,
  mapPriorityName,
  mapStatusCategory,
  normalizeIssueKey,
  textOf,
  truncate,
} from '../jira/rules.ts';
import { EMPTY_SITE_FIELDS, type SiteFieldIds, itemRowsOf } from '../jira/fields.ts';
import { wikiToMarkdown, type WikiToMarkdownOptions } from '../jira/wiki.ts';
import { initialsAvatarDataUrl } from '../jira/avatar.ts';

export const ISSUE_FIELDS = 'summary,status,priority,labels,assignee,reporter,project,updated,created,description,parent,subtasks,issuetype,attachment';
export const LIST_FIELDS = 'summary,status,priority,labels,assignee,reporter,issuetype,project,created,updated';
export const PAGE_SIZE = 50;
export const COMMENT_MAX = 100;
export const PRIORITY_CACHE_TTL_MS = 5 * 60 * 1_000;

export const RESPONSE_SAFE_BYTES = TRACKER_PROVIDER_RESPONSE_MAX - 150_000;
export const serializedBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

export const clipToBytes = (value: string, maxBytes: number): string => {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(value.slice(0, middle), 'utf8') <= maxBytes) low = middle;
    else high = middle - 1;
  }
  return value.slice(0, low);
};

export const fitItemBase = (item: TrackerProviderItem): void => {
  if (serializedBytes(item) <= RESPONSE_SAFE_BYTES) return;
  if (item.children) {
    while (item.children.length > 0 && serializedBytes(item) > RESPONSE_SAFE_BYTES) {
      const nextLength = Math.max(0, Math.floor(item.children.length / 2));
      item.children = item.children.slice(0, nextLength === item.children.length ? nextLength - 1 : nextLength);
      item.childrenMore = true;
    }
    if (item.children.length === 0) {
      delete item.children;
      delete item.progress;
    } else {
      item.progress = {
        total: item.children.length,
        done: item.children.filter((child) => child.state?.category === 'done').length,
        more: true,
      };
    }
  }
  if (serializedBytes(item) > RESPONSE_SAFE_BYTES && item.description) {
    const original = item.description;
    let length = Math.floor(original.length / 2);
    while (length > 0 && serializedBytes(item) > RESPONSE_SAFE_BYTES) {
      item.description = `${original.slice(0, length)}… (truncated)`;
      length = Math.floor(length / 2);
    }
    if (serializedBytes(item) > RESPONSE_SAFE_BYTES) item.description = null;
  }
  if (serializedBytes(item) > RESPONSE_SAFE_BYTES) {
    delete item.parent;
    delete item.fields;
    delete item.labels;
  }
};

export const itemUrl = (instance: string, key: string): string => `${instance.replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}`;
export const seg = encodeURIComponent;

export const absoluteJiraUrl = (instance: string, raw: string | null): string | null => {
  if (raw === null) return null;
  try {
    const base = instance.trim() === '' ? null : new URL(instance.endsWith('/') ? instance : `${instance}/`);
    const url = base ? new URL(raw, base) : new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href.length <= 2_048 ? url.href : null;
  } catch {
    return null;
  }
};

export const avatarUrlOf = (instance: string, person: Record<string, unknown>): string | null => {
  const avatars = isRecord(person.avatarUrls) ? person.avatarUrls : {};
  const raw = textOf(avatars['48x48']) ?? textOf(avatars['32x32']) ?? textOf(avatars['24x24']) ?? textOf(avatars['16x16']);
  // Jira answers relative /secure/useravatar paths. Resolve them against the
  // Jira origin so the host does not request them from its own origin.
  return absoluteJiraUrl(instance, raw);
};

export const personOf = (person: JiraPerson | null | undefined): TrackerProviderPerson | null => {
  if (!isRecord(person)) return null;
  const name = textOf(person.displayName) ?? textOf(person.emailAddress) ?? jiraTextOf(person.name);
  return {
    name: name === null ? null : truncate(name, 256),
    avatarUrl: name === null ? null : initialsAvatarDataUrl(name),
  };
};

export const stateOf = (status: JiraStatus | undefined): TrackerProviderItemSummary['state'] => {
  if (!isRecord(status)) return null;
  const id = textOf(status.id) ?? (typeof status.id === 'number' ? String(status.id) : null);
  const name = textOf(status.name);
  if (!name) return null;
  return {
    id,
    name: truncate(name, 256),
    category: mapStatusCategory(status.statusCategory),
  };
};

export const containerOf = (project: JiraProject | null | undefined): TrackerProviderContainer | null => {
  if (!isRecord(project)) return null;
  const key = textOf(project.key);
  const id = key ?? textOf(project.id) ?? (typeof project.id === 'number' ? String(project.id) : null);
  const name = textOf(project.name)?.trim() ?? null;
  if (!id || !name) return null;
  return { id, key, name: truncate(name, 256), kind: 'project' };
};

export const epicLinkOf = (value: unknown): string | null => {
  const direct = textOf(value);
  if (direct) return normalizeIssueKey(direct);
  if (isRecord(value)) {
    const key = textOf(value.key);
    if (key) return normalizeIssueKey(key);
  }
  return null;
};

export const isEpicIssue = (fields: Record<string, unknown>, ids: SiteFieldIds): boolean => {
  const type = isRecord(fields.issuetype) ? textOf(fields.issuetype.name)?.trim().toLowerCase() : null;
  if (type === 'epic' || type === 'epik') return true;
  return ids.epicName !== null && textOf(fields[ids.epicName]) !== null;
};

export const attachmentsOf = (instance: string, value: unknown): Map<string, string> => {
  const map = new Map<string, string>();
  if (!Array.isArray(value)) return map;
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const filename = textOf(raw.filename)?.trim();
    const content = textOf(raw.content);
    if (!filename || !content) continue;
    const url = absoluteJiraUrl(instance, content);
    if (url) map.set(filename, url);
  }
  return map;
};

export const labelsOf = (labels: unknown): NonNullable<TrackerProviderItemSummary['labels']> => {
  if (!Array.isArray(labels)) return [];
  const seen = new Set<string>();
  const result: NonNullable<TrackerProviderItemSummary['labels']> = [];
  for (const value of labels) {
    if (typeof value !== 'string' || value.trim() === '') continue;
    const name = truncate(value.trim(), 256);
    if (seen.has(name)) continue;
    seen.add(name);
    result.push({ id: truncate(value.trim(), 1_024), name, color: null });
    if (result.length >= 100) break;
  }
  return result;
};

export const summaryOf = (
  instance: string,
  issue: JiraIssue,
  includeParent = false,
  siteFields: SiteFieldIds = EMPTY_SITE_FIELDS,
): TrackerProviderItemSummary | null => {
  if (!isRecord(issue)) return null;
  const key = textOf(issue.key) ?? (typeof issue.id === 'number' || typeof issue.id === 'string' ? String(issue.id) : null);
  if (!key) return null;
  const fields = isRecord(issue.fields) ? issue.fields : {};
  const labels = labelsOf(fields.labels);
  const parent = includeParent && isRecord(fields.parent) ? summaryOf(instance, fields.parent as JiraIssue, false, siteFields) : null;
  const summary: TrackerProviderItemSummary = {
    id: truncate(key, 1_024),
    identifier: truncate(key, 128),
    title: truncate(textOf(fields.summary) ?? '(no summary)', 4_096),
    url: itemUrl(instance, key),
    state: stateOf(isRecord(fields.status) ? fields.status as JiraStatus : undefined),
    priority: isRecord(fields.priority) ? mapPriorityName(fields.priority.name) : 'none',
    assignee: personOf(isRecord(fields.assignee) ? fields.assignee as JiraPerson : null),
    container: containerOf(isRecord(fields.project) ? fields.project as JiraProject : null),
  };
  if (labels.length > 0) summary.labels = labels;
  const rows = itemRowsOf(fields, siteFields);
  if (rows.length > 0) summary.fields = rows;
  const updatedAt = textOf(fields.updated);
  if (updatedAt) summary.updatedAt = updatedAt;
  if (parent) summary.parent = parent;
  return summary;
};

export const commentOf = (
  comment: JiraComment,
  wikiOptions: WikiToMarkdownOptions = {},
): TrackerProviderComment | null => {
  if (!isRecord(comment)) return null;
  const id = comment.id === undefined || comment.id === null ? null : String(comment.id);
  if (!id) return null;
  const rawBody = textOf(comment.body) ?? '';
  const body = wikiToMarkdown(rawBody, wikiOptions);
  return {
    id: truncate(id, 1_024),
    body: truncate(body, 65_536),
    createdAt: textOf(comment.created),
    author: personOf(isRecord(comment.author) ? comment.author as JiraPerson : null),
  };
};

export const priorityNamesOf = (payload: unknown): string[] => {
  const values = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.values)
      ? payload.values
      : [];
  return values.flatMap((value) => (isRecord(value) && typeof value.name === 'string' && value.name.trim() !== '' ? [value.name] : []));
};

export const projectsOf = (payload: unknown): JiraProject[] => {
  const values = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.values)
      ? payload.values
      : null;
  if (!values) throw new CallError('Jira answered an invalid project list.', 502, { code: 'JIRA_MALFORMED' });
  return values.filter(isRecord) as JiraProject[];
};

export const issueListOf = (payload: unknown): JiraIssue[] => {
  if (!isRecord(payload) || !Array.isArray(payload.issues)) {
    throw new CallError('Jira answered an invalid search result.', 502, { code: 'JIRA_MALFORMED' });
  }
  return payload.issues.filter(isRecord) as JiraIssue[];
};
