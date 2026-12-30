// Issue presentation helpers: state tone/glyph, age, metadata rows and progress.

import type { GuestTrackerItem, GuestTrackerItemSummary } from '@openchamber/sdk';
import type { EditCustomField } from '../../src/shared/edit-contract.ts';

export type PanelTone = 'neutral' | 'primary' | 'info' | 'success' | 'warning' | 'error';

export const stateTone = (category: string | null | undefined): PanelTone => {
  switch (category) {
    case 'done':
    case 'canceled':
      return 'success';
    case 'in-progress':
      return 'info';
    case 'backlog':
    case 'triage':
      return 'warning';
    default:
      return 'neutral';
  }
};

export const ageOf = (updatedAt: string | null | undefined, now: number = Date.now()): string => {
  if (typeof updatedAt !== 'string' || updatedAt === '') return '';
  const at = Date.parse(updatedAt);
  if (Number.isNaN(at)) return '';
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} d ago`;
  const months = Math.floor(days / 30);
  return `${months} mo ago`;
};


const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]*-[0-9]+$/;

// Accepts a bare issue key or a pasted Jira issue URL (/browse/KEY or
// ?selectedIssue=KEY). Returns the normalized key, or null for normal search.
export const issueKeyFromInput = (value: string): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (ISSUE_KEY.test(trimmed)) return trimmed.toUpperCase();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const browse = /\/browse\/([A-Za-z][A-Za-z0-9_]*-[0-9]+)\/?$/i.exec(url.pathname);
  if (browse?.[1] && ISSUE_KEY.test(browse[1])) return browse[1].toUpperCase();
  const selected = url.searchParams.get('selectedIssue');
  if (selected && ISSUE_KEY.test(selected)) return selected.toUpperCase();
  return null;
};

export type PanelRow = {
  id: string;
  title: string;
  subtitle: string;
  leading: string;
  meta: string;
  badge: { label: string; tone: PanelTone };
};

export const rowOf = (item: GuestTrackerItemSummary, now: number = Date.now()): PanelRow => ({
  id: item.identifier,
  title: item.title,
  subtitle: [
    item.container?.name ?? '',
    item.priority && item.priority !== 'none' ? item.priority : '',
  ].filter((part) => part !== '').join(' · '),
  leading: item.identifier,
  meta: ageOf(item.updatedAt, now),
  badge: {
    label: item.state?.name ?? '—',
    tone: stateTone(item.state?.category),
  },
});

export type DetailMetaRow =
  | { kind: 'parent'; label: string; item: GuestTrackerItemSummary }
  | { kind: 'assignee'; label: string; name: string; avatarUrl: string | null }
  | { kind: 'labels'; label: string; labels: string[] }
  | { kind: 'text'; label: string; value: string; fieldId?: string };

// Metadata rows mirror OpenChamber's native tracker preview: state is a pill
// in the header and comments are their own section, so neither is repeated.
export const detailMetaRows = (item: GuestTrackerItem): DetailMetaRow[] => {
  const rows: DetailMetaRow[] = [];
  if (item.parent) rows.push({ kind: 'parent', label: 'Parent', item: item.parent });
  rows.push({
    kind: 'assignee',
    label: 'Assignee',
    name: item.assignee?.name ?? '',
    avatarUrl: item.assignee?.avatarUrl ?? null,
  });
  if (item.container?.name) rows.push({ kind: 'text', label: 'Project', value: item.container.name });
  rows.push({
    kind: 'text',
    label: 'Priority',
    value: item.priority && item.priority !== 'none' ? item.priority : 'None',
    fieldId: 'priority',
  });
  let dueDate = 'None';
  for (const field of item.fields ?? []) {
    if (field.id === 'due-date' || field.label.toLowerCase() === 'due date') {
      dueDate = field.value;
      continue;
    }
    rows.push({ kind: 'text', label: field.label, value: field.value, fieldId: field.id });
  }
  rows.push({ kind: 'text', label: 'Due date', value: dueDate, fieldId: 'due-date' });
  const updated = ageOf(item.updatedAt);
  if (updated !== '') rows.push({ kind: 'text', label: 'Updated', value: updated });
  const labels = (item.labels ?? []).map((label) => label.name).filter((name) => name !== '');
  rows.push({ kind: 'labels', label: 'Labels', labels });
  return rows;
};

export const stateLook = (category: string | null | undefined): { icon: 'circle' | 'progress' | 'check' | 'cross'; color: string } => {
  switch (category) {
    case 'in-progress':
      return { icon: 'progress', color: 'var(--oc-info)' };
    case 'done':
      return { icon: 'check', color: 'var(--oc-success)' };
    case 'canceled':
      return { icon: 'cross', color: 'var(--oc-error)' };
    case 'todo':
    case 'backlog':
    case 'triage':
      return { icon: 'circle', color: 'var(--oc-primary)' };
    default:
      return { icon: 'circle', color: 'var(--oc-muted)' };
  }
};

export const isImageMime = (mime: string | null | undefined): boolean =>
  typeof mime === 'string' && /^image\/(?:png|jpe?g|gif|webp|bmp|avif)$/i.test(mime.trim());

export const formatBytes = (size: number): string => {
  if (!Number.isFinite(size) || size <= 0) return '';
  if (size < 1_024) return `${Math.round(size)} B`;
  if (size < 1_048_576) {
    const value = size / 1_024;
    return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} KB`;
  }
  const value = size / 1_048_576;
  return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} MB`;
};

export const commentsCountLabel = (count: number): string => String(count);

export const childrenProgress = (item: GuestTrackerItem): { done: number; total: number; more: boolean } | null => {
  const children = item.children ?? [];
  if (item.progress) return item.progress;
  if (children.length === 0) return null;
  return {
    done: children.filter((child) => child.state?.category === 'done' || child.state?.category === 'canceled').length,
    total: children.length,
    more: item.childrenMore === true,
  };
};

export const stateOptionsOf = (stateFilters: readonly string[]): Array<{ id: string; label: string }> => {
  const labels: Record<string, string> = {
    open: 'Open',
    all: 'All states',
    todo: 'To do',
    'in-progress': 'In progress',
    done: 'Done',
    canceled: 'Canceled',
  };
  const wanted = stateFilters.length > 0 ? [...stateFilters] : ['open', 'all', 'todo', 'in-progress', 'done'];
  return wanted
    .slice()
    .sort((left, right) => (left === 'open' ? -1 : right === 'open' ? 1 : 0))
    .map((id) => ({ id, label: labels[id] ?? id }));
};



export const customFieldValueText = (field: EditCustomField): string => {
  const optionName = (id: string): string => field.options.find((option) => option.id === id)?.name ?? id;
  if (field.kind === 'multiselect') {
    const names = field.selected.map(optionName).filter((name) => name.trim() !== '');
    return names.length > 0 ? names.join(', ') : 'None';
  }
  if (field.kind === 'select') {
    return field.value.trim() === '' ? 'None' : optionName(field.value);
  }
  return field.value.trim() === '' ? 'None' : field.value;
};
