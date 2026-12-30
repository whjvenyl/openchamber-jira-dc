// Jira rail panel: read-only issues from this extension's tracker through the
// host (`host.tracker`), so the credential never reaches this frame. Filters
// follow the tracker declaration; selecting an issue shows a peek with Link to
// chat, Open issue and Back.

import {
  connectHost,
  type GuestTrackerFilterOptions,
  type GuestTrackerItem,
  type GuestTrackerItemSummary,
  type GuestTrackerListOptions,
} from '@openchamber/sdk';
import {
  applyHostReady,
  mountBadge,
  mountButton,
  mountList,
  mountSearchField,
  mountSelect,
  mountSpinner,
} from '@openchamber/sdk/ui';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');

const el = (tag: string, className?: string, text?: string): HTMLElement => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const style = document.createElement('style');
style.textContent = `
  :host { display: block; }
  * { box-sizing: border-box; }
  .oc-panel { display: flex; flex-direction: column; gap: 10px; padding: 12px; min-height: 100%; }
  .oc-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .oc-header h2 { font-size: 13px; font-weight: 600; margin: 0; }
  .oc-filters { display: flex; flex-direction: column; gap: 8px; }
  .oc-select-row { display: flex; gap: 8px; flex-wrap: wrap; }
  .oc-select-row > * { flex: 1 1 110px; min-width: 0; }
  .oc-list, .oc-detail { display: flex; flex-direction: column; gap: 8px; }
  .oc-detail { padding-top: 4px; }
  .oc-detail h3 { margin: 0; font-size: 13px; line-height: 1.35; }
  .oc-detail .oc-rows { display: flex; flex-direction: column; gap: 4px; }
  .oc-detail .oc-row { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; }
  .oc-detail .oc-label { opacity: 0.7; }
  .oc-detail .oc-value { text-align: right; overflow-wrap: anywhere; }
  .oc-description { margin: 0; font-size: 12px; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; }
  .oc-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .oc-error { font-size: 12px; color: var(--oc-error, #d9534f); overflow-wrap: anywhere; }
  .oc-muted { font-size: 12px; opacity: 0.72; }
  .oc-hidden { display: none !important; }
`;
document.head.append(style);

const shell = el('div', 'oc-panel');
root.append(shell);

const header = el('div', 'oc-header');
shell.append(header);
header.append(el('h2', undefined, 'Jira Data Center'));
const statusBadge = mountBadge(header, { label: '…', tone: 'neutral' });

const connectionNote = el('p', 'oc-muted oc-hidden');
shell.append(connectionNote);

const filters = el('div', 'oc-filters');
shell.append(filters);

const stateBox = el('div');
const peopleBox = el('div');
const priorityBox = el('div');
const selectRow = el('div', 'oc-select-row');
selectRow.append(stateBox, peopleBox, priorityBox);
filters.append(selectRow);

const stateLabels: Record<string, string> = {
  open: 'Open',
  all: 'All',
  todo: 'To do',
  'in-progress': 'In progress',
  done: 'Done',
};
const stateOptions = (ids: readonly string[]) => {
  const list = ids.length > 0 ? ids : ['open', 'all', 'todo', 'in-progress', 'done'];
  return list.map((id) => ({ id, label: stateLabels[id] ?? id }));
};
let stateFilter = 'open';
let peopleFilter: 'me' | 'created' | 'any' = 'me';
let priorityFilter: GuestTrackerListOptions['priority'] = 'all';
let search = '';

const stateSelect = mountSelect(stateBox, {
  label: 'State',
  value: stateFilter,
  options: stateOptions(['open', 'all', 'todo', 'in-progress', 'done']),
  onChange: (id) => {
    stateFilter = id;
    void reload();
  },
});
mountSelect(peopleBox, {
  label: 'People',
  value: peopleFilter,
  options: [
    { id: 'me', label: 'Assigned to me' },
    { id: 'created', label: 'Created by me' },
    { id: 'any', label: 'Anyone' },
  ],
  onChange: (id) => {
    peopleFilter = id === 'created' || id === 'any' ? id : 'me';
    void reload();
  },
});
mountSelect(priorityBox, {
  label: 'Priority',
  value: priorityFilter ?? 'all',
  options: [
    { id: 'all', label: 'Any priority' },
    { id: 'urgent', label: 'Urgent' },
    { id: 'high', label: 'High' },
    { id: 'medium', label: 'Medium' },
    { id: 'low', label: 'Low' },
    { id: 'none', label: 'No priority' },
  ],
  onChange: (id) => {
    priorityFilter = id as GuestTrackerListOptions['priority'];
    void reload();
  },
});

let searchTimer: ReturnType<typeof setTimeout> | null = null;
mountSearchField(filters, {
  value: '',
  placeholder: 'Search Jira issues',
  label: 'Search Jira issues',
  onChange: (value) => {
    search = value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void reload(), 250);
  },
});

const spinnerBox = el('div', 'oc-hidden');
shell.append(spinnerBox);
mountSpinner(spinnerBox, { label: 'Reading Jira…', size: 'sm' });

const errorLine = el('p', 'oc-error oc-hidden');
shell.append(errorLine);

const listCard = el('div', 'oc-list');
shell.append(listCard);
let selected: GuestTrackerItem | null = null;
let items: GuestTrackerItemSummary[] = [];
let cursor: string | null = null;
let hasMore = false;
let loading = false;
let requestSeq = 0;

const list = mountList(listCard, {
  ariaLabel: 'Jira issues',
  items: [],
  emptyText: 'No issues match these filters.',
  onSelect: (id) => void selectItem(id),
});

const moreBox = el('div');
shell.append(moreBox);
const moreButton = mountButton(moreBox, {
  label: 'Show more',
  variant: 'outline',
  size: 'sm',
  disabled: true,
  onClick: () => void loadMore(),
});
moreBox.classList.add('oc-hidden');

const detailCard = el('div', 'oc-detail oc-hidden');
shell.append(detailCard);

let connected = false;
let accountName: string | null = null;
let ready = false;

const stateTone = (category: string | null | undefined): 'neutral' | 'info' | 'warning' | 'success' => {
  if (category === 'done' || category === 'canceled') return 'success';
  if (category === 'in-progress') return 'warning';
  if (category === 'todo' || category === 'backlog' || category === 'triage') return 'info';
  return 'neutral';
};

const errorText = (error: unknown): string => {
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  return String(error);
};

const showError = (message: string | null) => {
  errorLine.textContent = message ?? '';
  errorLine.classList.toggle('oc-hidden', message === null || message.trim() === '');
};

const paintConnection = () => {
  if (connected) {
    statusBadge.update({ label: accountName?.trim() || 'Connected', tone: 'success' });
    connectionNote.classList.add('oc-hidden');
    selectRow.classList.remove('oc-hidden');
  } else {
    statusBadge.update({ label: 'Not connected', tone: 'neutral' });
    connectionNote.textContent = 'Connect Jira Data Center in Settings → Integrations → Extension accounts.';
    connectionNote.classList.remove('oc-hidden');
    selectRow.classList.add('oc-hidden');
  }
};

const paintList = () => {
  list.update({
    items: items.map((item) => ({
      id: item.id,
      title: `${item.identifier} · ${item.title}`,
      subtitle: [item.state?.name, item.container?.name, item.assignee?.name].filter(Boolean).join(' · '),
      badge: item.state ? { label: item.state.name, tone: stateTone(item.state.category) } : undefined,
    })),
    selectedId: selected?.id ?? null,
  });
  moreBox.classList.toggle('oc-hidden', !hasMore);
  moreButton.update({ disabled: !hasMore || loading, loading });
};

const row = (label: string, value: string) => {
  const line = el('div', 'oc-row');
  line.append(el('span', 'oc-label', label), el('span', 'oc-value', value));
  return line;
};

const paintDetail = () => {
  detailCard.replaceChildren();
  if (!selected) {
    detailCard.classList.add('oc-hidden');
    listCard.classList.remove('oc-hidden');
    return;
  }
  listCard.classList.add('oc-hidden');
  detailCard.classList.remove('oc-hidden');

  const item = selected;
  detailCard.append(el('h3', undefined, `${item.identifier} · ${item.title}`));
  const rows = el('div', 'oc-rows');
  if (item.state) rows.append(row('State', item.state.name));
  if (item.priority && item.priority !== 'none') rows.append(row('Priority', item.priority));
  if (item.container) rows.append(row('Group', item.container.name));
  if (item.assignee?.name) rows.append(row('Assignee', item.assignee.name));
  if (item.parent) rows.append(row('Parent', `${item.parent.identifier} · ${item.parent.title}`));
  if (item.progress) rows.append(row('Progress', `${item.progress.done}/${item.progress.total}${item.progress.more ? '+' : ''}`));
  for (const field of item.fields ?? []) rows.append(row(field.label, field.value));
  if (item.children && item.children.length > 0) {
    rows.append(row('Children', `${item.children.length}${item.childrenMore ? '+' : ''}`));
  }
  if (item.comments && item.comments.length > 0) rows.append(row('Comments', String(item.comments.length)));
  if (rows.childElementCount > 0) detailCard.append(rows);

  if (item.description && item.description.trim() !== '') {
    detailCard.append(el('p', 'oc-description', item.description));
  } else {
    detailCard.append(el('p', 'oc-muted', 'No description.'));
  }

  const actions = el('div', 'oc-actions');
  detailCard.append(actions);
  mountButton(actions, {
    label: 'Link to chat',
    onClick: () => {
      void host.attach({
        providerId: item.provider,
        id: item.identifier,
        title: item.title,
        url: item.url,
        kind: 'issue',
      }).then(() => host.toast({ kind: 'success', message: 'Linked to chat' })).catch(() => {
        void host.compose({ text: item.url, mode: 'append' });
      });
    },
  });
  mountButton(actions, {
    label: 'Open issue',
    variant: 'outline',
    onClick: () => {
      void host.openUrl(item.url);
    },
  });
  mountButton(actions, {
    label: 'Back',
    variant: 'ghost',
    onClick: () => {
      selected = null;
      paintDetail();
      paintList();
    },
  });
};

const clearList = () => {
  items = [];
  cursor = null;
  hasMore = false;
  selected = null;
  paintList();
  paintDetail();
};

const loadPage = async (append: boolean) => {
  if (loading) return;
  loading = true;
  showError(null);
  spinnerBox.classList.remove('oc-hidden');
  paintList();
  const seq = ++requestSeq;
  try {
    const options: GuestTrackerListOptions = {
      state: stateFilter,
      people: peopleFilter,
      priority: priorityFilter ?? 'all',
      ...(search.trim() !== '' ? { query: search.trim() } : {}),
      ...(append && cursor !== null ? { cursor } : {}),
    };
    const answer = await host.tracker.list(options);
    if (seq !== requestSeq) return;
    if (!answer.connected) {
      connected = false;
      paintConnection();
      clearList();
      return;
    }
    if (!append) items = [];
    const known = new Set(items.map((item) => item.id));
    items = [...items, ...answer.items.filter((item) => !known.has(item.id))];
    cursor = answer.cursor;
    hasMore = answer.hasMore;
    paintList();
  } catch (error) {
    if (seq !== requestSeq) return;
    showError(errorText(error));
    if (!append) clearList();
  } finally {
    if (seq === requestSeq) {
      loading = false;
      spinnerBox.classList.add('oc-hidden');
      paintList();
    }
  }
};

const reload = () => loadPage(false);
const loadMore = () => loadPage(true);

const selectItem = async (id: string) => {
  const summary = items.find((item) => item.id === id);
  if (!summary) return;
  showError(null);
  try {
    const answer = await host.tracker.get(summary.id);
    if (!answer.connected) {
      connected = false;
      paintConnection();
      clearList();
      return;
    }
    if (!answer.item) {
      showError('This Jira issue is gone or not visible.');
      return;
    }
    selected = answer.item;
    paintDetail();
    paintList();
  } catch (error) {
    showError(errorText(error));
  }
};

const applyFilters = (options: GuestTrackerFilterOptions) => {
  stateSelect.update({ options: stateOptions(options.stateFilters), value: stateFilter });
  if (!options.people) peopleBox.classList.add('oc-hidden');
  if (!options.priority) priorityBox.classList.add('oc-hidden');
};

host.onReady((context) => {
  ready = true;
  applyHostReady(context, document.documentElement);
  void host.tracker.filters().then(applyFilters).catch(() => {});
  void reload();
});

host.onConnection((connection) => {
  connected = connection.connected;
  accountName = connection.connected ? connection.account : null;
  paintConnection();
  if (connected && ready) void reload();
  if (!connected) clearList();
});

host.onItem((item) => {
  if (!item) return;
  if ('id' in item && typeof item.id === 'string' && /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(item.id)) {
    void selectItem(item.id.toUpperCase()).catch(() => {});
  }
});
