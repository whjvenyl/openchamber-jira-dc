// Jira rail panel: quick access to issues assigned to you or found by key /
// search beside the chat, mirroring OpenChamber's native tracker patterns with
// the SDK UI kit and host tokens. Reads through host.tracker so the credential
// never reaches the frame.

import {
  connectHost,
  type GuestTrackerItem,
  type GuestTrackerItemSummary,
  type HostReadyContext,
} from '@openchamber/sdk';
import {
  applyHostReady,
  mountBadge,
  mountButton,
  mountCheckbox,
  mountEmpty,
  mountList,
  mountSearchField,
  mountSelect,
  mountSpinner,
  mountTextField,
} from '@openchamber/sdk/ui';

import { branchHintFor, detectKeys, summarizeForChat } from '../background/helpers.ts';
import {
  createPreviewCache,
  dedupeRecent,
  detailRows,
  PEOPLE_OPTIONS,
  PRESET_DEFS,
  presetToFilters,
  recentKey,
  rowOf,
  shouldStoreRecent,
  stateOptionsOf,
} from './view.ts';
import { previewJql } from './jql-assist.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');

const previewCache = createPreviewCache((id) => host.tracker.get(id), 60_000);

let ready = false;
let connected = false;
let accountName: string | null = null;
let stateFilter = 'open';
let peopleFilter: 'me' | 'created' | 'any' = 'me';
let search = '';
let query: string | null = null;
let items: GuestTrackerItemSummary[] = [];
let cursor: string | null = null;
let hasMore = false;
let loading = false;
let selected: GuestTrackerItem | null = null;
let requestSeq = 0;
let suggestSeq = 0;
let recent: string[] = [];
let recentTimer: ReturnType<typeof setTimeout> | null = null;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;
let latestPreview: { jql: string; warning?: string } = { jql: '' };

type EditOption = { id: string; name: string };
type EditMeta = {
  identifier: string;
  summary: string;
  description: string;
  assignee: string;
  assigneeLabel: string | null;
  priority: string;
  priorityOptions: EditOption[];
  labels: string;
  dueDate: string;
  components: { selected: string[]; options: EditOption[] };
  fixVersions: { selected: string[]; options: EditOption[] };
  storyPoints: { label: string; value: string } | null;
  editable: {
    summary: boolean;
    description: boolean;
    assignee: boolean;
    priority: boolean;
    labels: boolean;
    dueDate: boolean;
    components: boolean;
    fixVersions: boolean;
    storyPoints: boolean;
  };
};
type EditDraft = {
  summary: string;
  description: string;
  assignee: string;
  priority: string;
  labels: string;
  dueDate: string;
  components: Set<string>;
  fixVersions: Set<string>;
  storyPoints: string;
};
let editMode = false;
let editLoading = false;
let editSaving = false;
let editError: string | null = null;
let editMeta: EditMeta | null = null;
let editDraft: EditDraft | null = null;

const el = (tag: string, className?: string, text?: string): HTMLElement => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const chipOf = (item: GuestTrackerItemSummary) => ({
  providerId: item.provider,
  id: item.identifier,
  title: item.title,
  url: item.url,
  kind: 'issue' as const,
});

const serviceCall = async <T,>(path: string, payload: unknown): Promise<T> => {
  const response = await host.serviceRequest({
    method: 'POST',
    path,
    body: JSON.stringify(payload),
  });
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(response.body) as unknown;
  } catch {
    throw new Error('The Jira service answered something invalid.');
  }
  if (response.status >= 200 && response.status < 300 && parsed && typeof parsed === 'object' && 'ok' in parsed && (parsed as { ok: unknown }).ok === true) {
    return (parsed as unknown as { data: T }).data;
  }
  const message = parsed && typeof parsed === 'object' && 'error' in parsed
    ? (parsed as { error?: { message?: unknown } }).error?.message
    : null;
  throw new Error(typeof message === 'string' && message !== '' ? message : `Jira edit failed (HTTP ${response.status}).`);
};

const style = document.createElement('style');
style.textContent = `
  :root { color-scheme: light dark; }
  html, body { height: 100%; }
  html { background: var(--oc-bg); color: var(--oc-fg); font-family: var(--oc-font); font-size: 13px; line-height: 1.4; }
  body { margin: 0; background: var(--oc-bg); color: var(--oc-fg); }
  * { box-sizing: border-box; }
  #root { height: 100%; }
  .oc-panel { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--oc-bg); color: var(--oc-fg); }
  .oc-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px 4px; }
  .oc-header-status { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .oc-header-status .oc-sdk-badge { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-header-actions { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .oc-status-card { padding: 4px 12px 12px; }
  .oc-list-pane { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
  .oc-filters { display: flex; flex-direction: column; gap: 8px; padding: 2px 12px 8px; }
  .oc-filter-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 16px; }
  .oc-filter-row .oc-sdk-select { flex: 0 0 auto; }
  .oc-filter-row .oc-sdk-select .oc-sdk-trigger { min-width: 0; }
  .oc-presets, .oc-recents { display: flex; flex-wrap: wrap; gap: 2px; align-items: center; margin-inline: -8px; }
  .oc-recents { margin-top: -2px; }
  .oc-chip-label { font-size: 11px; color: var(--oc-muted); margin-inline-end: 2px; }
  .oc-suggest { display: flex; flex-direction: column; gap: 2px; border: 1px solid var(--oc-border); border-radius: var(--oc-radius); padding: 4px; background: var(--oc-elevated); font-size: 12px; }
  .oc-suggest-row { display: flex; align-items: center; gap: 6px; width: 100%; border: 0; border-radius: 4px; padding: 4px 6px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .oc-suggest-row:hover, .oc-suggest-row:focus-visible { background: var(--oc-hover); outline: none; }
  .oc-suggest-key { flex: none; font-family: var(--oc-mono); font-size: 11px; color: var(--oc-primary-text); }
  .oc-suggest-title { min-width: 0; flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-suggest-state { flex: none; font-size: 11px; color: var(--oc-muted); }
  .oc-jql-preview { display: flex; flex-direction: column; gap: 6px; border: 1px solid var(--oc-border); border-radius: var(--oc-radius); padding: 6px 8px; background: var(--oc-muted-surface); font-size: 12px; }
  .oc-jql-preview.oc-hidden { display: none !important; }
  .oc-jql-label { font-size: 11px; font-weight: 600; color: var(--oc-muted); }
  .oc-jql-text { font-family: var(--oc-mono); font-size: 11px; overflow-wrap: anywhere; white-space: pre-wrap; }
  .oc-jql-warning { color: var(--oc-warning-text); font-size: 11px; }
  .oc-jql-actions { display: flex; gap: 8px; }
  .oc-spinner { padding: 2px 12px 6px; }
  .oc-error { margin: 0; padding: 0 12px 6px; color: var(--oc-error-text); font-size: 12px; overflow-wrap: anywhere; }
  .oc-list-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 6px 8px; }
  .oc-list-scroll .oc-sdk-row { border-radius: var(--oc-radius); padding-inline: 6px; }
  .oc-list-scroll .oc-sdk-row-lead { flex: 0 0 auto; width: auto; max-width: 120px; font-family: var(--oc-mono); font-size: 11px; color: var(--oc-muted); }
  .oc-list-scroll .oc-sdk-row-meta, .oc-list-scroll .oc-sdk-row-sub { color: var(--oc-muted); }
  .oc-more { padding: 4px 12px 10px; }
  .oc-detail-pane { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
  .oc-detail-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 12px 12px; display: flex; flex-direction: column; gap: 10px; }
  .oc-detail-top { display: flex; align-items: center; gap: 6px; }
  .oc-detail h2 { margin: 0; font-size: 13px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
  .oc-detail-rows { display: grid; grid-template-columns: fit-content(40%) minmax(0, 1fr); gap: 5px 12px; margin: 0; align-items: start; }
  .oc-detail-rows dt { min-width: 0; font-size: 12px; color: var(--oc-muted); overflow-wrap: anywhere; }
  .oc-detail-rows dd { margin: 0; min-width: 0; font-size: 12px; color: var(--oc-fg); text-align: start; overflow-wrap: anywhere; }
  .oc-branch { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .oc-branch code { font-family: var(--oc-mono); font-size: 11px; overflow-wrap: anywhere; }
  .oc-description { margin: 0; font-size: 12px; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--oc-fg); }
  .oc-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .oc-edit-form { display: flex; flex-direction: column; gap: 10px; }
  .oc-edit-form .oc-sdk-field { gap: 4px; }
  .oc-edit-error { border: 1px solid var(--oc-error); border-radius: var(--oc-radius); padding: 8px 10px; color: var(--oc-error-text); background: var(--oc-muted-surface); font-size: 12px; overflow-wrap: anywhere; }
  .oc-edit-actions { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 2px; }
  .oc-multi-field { display: flex; flex-direction: column; gap: 4px; }
  .oc-multi-label { font-size: 0.8125rem; font-weight: 500; }
  .oc-multi { display: flex; flex-direction: column; gap: 2px; max-height: 150px; overflow: auto; border: 1px solid var(--oc-border); border-radius: var(--oc-radius); padding: 4px 6px; background: var(--oc-muted-surface); }
  .oc-muted { color: var(--oc-muted); font-size: 12px; }
  .oc-hidden { display: none !important; }
  @media (max-width: 520px) {
    .oc-header { padding: 8px 10px 4px; }
    .oc-header-status .oc-sdk-badge { max-width: 120px; }
    .oc-filters { padding-inline: 10px; }
    .oc-filter-row { gap: 8px 12px; }
    .oc-filter-row .oc-sdk-select { flex: 1 1 140px; }
    .oc-list-scroll { padding-inline: 4px; }
    .oc-detail-scroll { padding-inline: 10px; }
    .oc-status-card { padding-inline: 10px; }
    .oc-suggest { font-size: 13px; }
    .oc-suggest-row { min-height: 34px; }
    .oc-actions .oc-sdk-btn { flex: 1 1 auto; }
  }
`;
document.head.append(style);

const shell = el('div', 'oc-panel');
root.append(shell);

const header = el('div', 'oc-header');
shell.append(header);
const headerStatus = el('div', 'oc-header-status');
header.append(headerStatus);
const statusBadge = mountBadge(headerStatus, { label: '…', tone: 'neutral' });
const headerActions = el('div', 'oc-header-actions');
header.append(headerActions);
mountButton(headerActions, {
  label: 'Refresh',
  variant: 'ghost',
  size: 'xs',
  onClick: () => {
    previewCache.clear();
    void reload();
  },
});

const statusCard = el('div', 'oc-status-card oc-hidden');
shell.append(statusCard);

const listPane = el('div', 'oc-list-pane');
shell.append(listPane);

const filters = el('div', 'oc-filters');
listPane.append(filters);

const presetBox = el('div', 'oc-presets');
filters.append(presetBox);
for (const preset of PRESET_DEFS) {
  mountButton(presetBox, {
    label: preset.label,
    variant: 'ghost',
    size: 'xs',
    onClick: () => void applyPreset(preset.id),
  });
}

const filterRow = el('div', 'oc-filter-row');
filters.append(filterRow);
const peopleSelect = mountSelect(filterRow, {
  label: 'People',
  value: peopleFilter,
  options: [...PEOPLE_OPTIONS],
  onChange: (id) => {
    peopleFilter = id === 'created' || id === 'any' ? id : 'me';
    peopleSelect.update({ value: peopleFilter });
    void reload();
  },
});
const stateSelect = mountSelect(filterRow, {
  label: 'State',
  value: stateFilter,
  options: stateOptionsOf([]),
  onChange: (id) => {
    stateFilter = id;
    stateSelect.update({ value: stateFilter });
    void reload();
  },
});

const searchWrap = el('div');
filters.append(searchWrap);
const suggestBox = el('div', 'oc-suggest oc-hidden');
filters.append(suggestBox);
const jqlPreviewBox = el('div', 'oc-jql-preview oc-hidden');
const jqlPreviewLabel = el('div', 'oc-jql-label', 'JQL preview');
const jqlPreviewText = el('div', 'oc-jql-text');
const jqlPreviewWarning = el('div', 'oc-jql-warning');
const jqlPreviewActions = el('div', 'oc-jql-actions');
jqlPreviewBox.append(jqlPreviewLabel, jqlPreviewText, jqlPreviewWarning, jqlPreviewActions);
filters.append(jqlPreviewBox);
const recentBox = el('div', 'oc-recents oc-hidden');
filters.append(recentBox);

let applyButton: ReturnType<typeof mountButton>;
let updatePreview: (value: string) => void = () => {};
let searchField: ReturnType<typeof mountSearchField>;

const applyPreviewFilters = (jql: string) => {
  const nextPeople = jql.includes('assignee = currentUser()')
    ? 'me'
    : (jql.includes('reporter = currentUser()') ? 'any' : 'any');
  peopleFilter = nextPeople;
  peopleSelect.update({ value: peopleFilter });
  const nextState = jql.includes('statusCategory != Done') ? 'open' : 'all';
  stateFilter = nextState;
  stateSelect.update({ value: stateFilter });
  void reload();
};

applyButton = mountButton(jqlPreviewActions, {
  label: 'Apply',
  variant: 'secondary',
  size: 'xs',
  disabled: true,
  onClick: () => {
    if (!connected || !latestPreview.jql || latestPreview.warning) return;
    applyPreviewFilters(latestPreview.jql);
  },
});

searchField = mountSearchField(searchWrap, {
  value: search,
  placeholder: 'Search text, key, or natural language',
  label: 'Search Jira issues',
  onChange: (value) => {
    search = value;
    query = value.trim() === '' ? null : value.trim();
    scheduleSuggest(value);
    updatePreview(value);
    scheduleRecentPersist(value);
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => void reload(), 180);
  },
});

const spinnerBox = el('div', 'oc-spinner oc-hidden');
listPane.append(spinnerBox);
mountSpinner(spinnerBox, { label: 'Reading Jira…', size: 'sm' });

const errorLine = el('p', 'oc-error oc-hidden');
listPane.append(errorLine);

const listScroll = el('div', 'oc-list-scroll');
listPane.append(listScroll);
const listCard = el('div');
listScroll.append(listCard);
const list = mountList(listCard, {
  ariaLabel: 'Jira issues',
  items: [],
  emptyText: 'No issues match these filters.',
  onSelect: (id) => void selectItem(id),
});

const moreBox = el('div', 'oc-more oc-hidden');
listPane.append(moreBox);
const moreButton = mountButton(moreBox, {
  label: 'Show more',
  variant: 'outline',
  size: 'sm',
  disabled: true,
  onClick: () => void read(true),
});

const detailPane = el('div', 'oc-detail-pane oc-hidden');
shell.append(detailPane);
const detailScroll = el('div', 'oc-detail-scroll');
detailPane.append(detailScroll);

const paintRecent = (): void => {
  recentBox.replaceChildren();
  if (recent.length === 0) {
    recentBox.classList.add('oc-hidden');
    return;
  }
  recentBox.classList.remove('oc-hidden');
  recentBox.append(el('span', 'oc-chip-label', 'Recent'));
  for (const value of recent) {
    mountButton(recentBox, {
      label: value,
      variant: 'ghost',
      size: 'xs',
      onClick: () => {
        search = value;
        query = value;
        searchField.update({ value: search });
        updatePreview(search);
        void reload();
      },
    });
  }
  mountButton(recentBox, {
    label: 'Clear',
    variant: 'ghost',
    size: 'xs',
    onClick: () => void clearRecent(),
  });
};

const clearRecent = async (): Promise<void> => {
  recent = [];
  paintRecent();
  try {
    await host.storage.delete(recentKey(accountName));
  } catch {
    // storage is optional for this view
  }
};

const hydrateRecent = async (): Promise<void> => {
  try {
    const stored = await host.storage.get(recentKey(accountName));
    if (Array.isArray(stored)) {
      recent = (stored as unknown[])
        .filter((value): value is string => typeof value === 'string' && value.trim() !== '' && value.trim().length <= 100)
        .slice(0, 3);
    } else {
      recent = [];
    }
  } catch {
    recent = [];
  }
  paintRecent();
};

const scheduleRecentPersist = (value: string): void => {
  if (!shouldStoreRecent(value)) return;
  const trimmed = value.trim();
  if (recentTimer) clearTimeout(recentTimer);
  recentTimer = setTimeout(async () => {
    recent = dedupeRecent(recent, trimmed);
    paintRecent();
    try {
      await host.storage.set(recentKey(accountName), recent);
    } catch {
      // storage is optional for this view
    }
  }, 200);
};

const applyPreset = async (id: string): Promise<void> => {
  const preset = presetToFilters(id);
  peopleFilter = preset.people === 'created' || preset.people === 'any' ? preset.people : 'me';
  stateFilter = preset.state;
  search = preset.query;
  query = preset.query.trim() === '' ? null : preset.query.trim();
  peopleSelect.update({ value: peopleFilter });
  stateSelect.update({ value: stateFilter });
  searchField.update({ value: search });
  suggestBox.classList.add('oc-hidden');
  updatePreview(search);
  if (preset.jql) {
    void host.toast({ kind: 'info', message: preset.jql, copy: { text: preset.jql } }).catch(() => {});
  }
  await reload();
};

const showError = (message: string | null): void => {
  errorLine.textContent = message ?? '';
  errorLine.classList.toggle('oc-hidden', message === null || message.trim() === '');
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

updatePreview = (value: string): void => {
  const preview = previewJql(value);
  latestPreview = preview;
  if (value.trim() === '' || (preview.jql === '' && !preview.warning)) {
    jqlPreviewBox.classList.add('oc-hidden');
    applyButton.update({ disabled: true });
    return;
  }
  jqlPreviewBox.classList.remove('oc-hidden');
  if (preview.warning) {
    jqlPreviewText.textContent = '';
    jqlPreviewWarning.textContent = preview.warning;
    jqlPreviewWarning.style.display = '';
    applyButton.update({ disabled: true });
  } else {
    jqlPreviewText.textContent = preview.jql;
    jqlPreviewWarning.textContent = '';
    jqlPreviewWarning.style.display = 'none';
    applyButton.update({ disabled: !connected || !!preview.warning || !preview.jql });
  }
};

const scheduleSuggest = (value: string): void => {
  const seq = ++suggestSeq;
  const keys = detectKeys(value).slice(0, 5);
  if (keys.length === 0) {
    suggestBox.classList.add('oc-hidden');
    suggestBox.replaceChildren();
    return;
  }
  setTimeout(async () => {
    if (seq !== suggestSeq) return;
    const fetched = (await Promise.all(keys.map((key) => previewCache.fetch(key).catch(() => null))))
      .filter((item): item is GuestTrackerItem => item !== null)
      .slice(0, 5);
    if (seq !== suggestSeq) return;
    suggestBox.replaceChildren();
    if (fetched.length === 0) {
      suggestBox.classList.add('oc-hidden');
      return;
    }
    for (const item of fetched) {
      const row = el('button', 'oc-suggest-row') as HTMLButtonElement;
      row.type = 'button';
      row.append(
        el('span', 'oc-suggest-key', item.identifier),
        el('span', 'oc-suggest-title', item.title),
        el('span', 'oc-suggest-state', item.state?.name ?? ''),
      );
      row.addEventListener('click', () => {
        search = item.identifier;
        query = item.identifier;
        searchField.update({ value: search });
        suggestBox.classList.add('oc-hidden');
        updatePreview(search);
        void selectItem(item.identifier);
      });
      suggestBox.append(row);
    }
    suggestBox.classList.remove('oc-hidden');
  }, 200);
};

const paintStatus = (): void => {
  if (connected) {
    statusBadge.update({ label: accountName?.trim() || 'Connected', tone: 'success' });
    statusCard.classList.add('oc-hidden');
    statusCard.replaceChildren();
    listPane.classList.remove('oc-hidden');
  } else {
    statusBadge.update({ label: 'Not connected', tone: 'warning' });
    statusCard.classList.remove('oc-hidden');
    statusCard.replaceChildren();
    mountEmpty(statusCard, {
      title: 'No Jira account',
      body: 'Connect an account in Settings → Integrations → Extension accounts.',
    });
    listPane.classList.add('oc-hidden');
    detailPane.classList.add('oc-hidden');
  }
};

const paintList = (): void => {
  list.update({
    items: items.map((item) => rowOf(item)),
    selectedId: selected?.identifier ?? null,
  });
  moreBox.classList.toggle('oc-hidden', !hasMore);
  moreButton.update({ disabled: !hasMore || loading, loading });
};

const openEdit = async (): Promise<void> => {
  if (!selected || !connected) return;
  editMode = true;
  editLoading = true;
  editSaving = false;
  editError = null;
  editMeta = null;
  editDraft = null;
  paintDetail();
  try {
    const meta = await serviceCall<EditMeta>('/edit/meta', {
      identifier: selected.identifier,
      issueUrl: selected.url,
    });
    if (!selected) return;
    editMeta = meta;
    editDraft = {
      summary: meta.summary,
      description: meta.description,
      assignee: meta.assignee,
      priority: meta.priority,
      labels: meta.labels,
      dueDate: meta.dueDate,
      components: new Set(meta.components.selected),
      fixVersions: new Set(meta.fixVersions.selected),
      storyPoints: meta.storyPoints?.value ?? '',
    };
  } catch (error) {
    editError = errorText(error);
  } finally {
    editLoading = false;
    paintDetail();
  }
};

const saveEdit = async (): Promise<void> => {
  if (!selected || !editMeta || !editDraft || editSaving) return;
  const item = selected;
  const meta = editMeta;
  const draft = editDraft;
  editSaving = true;
  editError = null;
  paintDetail();
  const fields: Record<string, unknown> = {};
  if (meta.editable.summary) fields.summary = draft.summary;
  if (meta.editable.description) fields.description = draft.description;
  if (meta.editable.assignee) fields.assignee = draft.assignee;
  if (meta.editable.priority) fields.priority = draft.priority;
  if (meta.editable.labels) fields.labels = draft.labels;
  if (meta.editable.dueDate) fields.dueDate = draft.dueDate;
  if (meta.editable.components) fields.components = [...draft.components];
  if (meta.editable.fixVersions) fields.fixVersions = [...draft.fixVersions];
  if (meta.storyPoints && meta.editable.storyPoints) fields.storyPoints = draft.storyPoints;
  try {
    await serviceCall<{ identifier: string; updated: boolean }>('/edit/update', {
      identifier: item.identifier,
      issueUrl: item.url,
      fields,
    });
    editMode = false;
    editSaving = false;
    editMeta = null;
    editDraft = null;
    editError = null;
    await host.toast({ kind: 'success', message: `Updated ${item.identifier}` });
    await read(false);
    await selectItem(item.identifier);
  } catch (error) {
    editSaving = false;
    editError = errorText(error);
    paintDetail();
  }
};

const mountMulti = (
  root: HTMLElement,
  label: string,
  options: EditOption[],
  selectedIds: Set<string>,
): void => {
  const wrap = el('div', 'oc-multi-field');
  wrap.append(el('span', 'oc-multi-label', label));
  const box = el('div', 'oc-multi');
  wrap.append(box);
  root.append(wrap);
  if (options.length === 0) {
    box.append(el('span', 'oc-muted', 'No options available.'));
    return;
  }
  for (const option of options) {
    let handle: ReturnType<typeof mountCheckbox>;
    handle = mountCheckbox(box, {
      label: option.name,
      checked: selectedIds.has(option.id),
      onChange: (checked) => {
        if (checked) selectedIds.add(option.id);
        else selectedIds.delete(option.id);
        handle.update({ checked });
      },
    });
  }
};

const paintEdit = (): void => {
  const top = el('div', 'oc-detail-top');
  mountButton(top, {
    label: 'Back to issue',
    variant: 'ghost',
    size: 'xs',
    disabled: editSaving,
    onClick: () => {
      editMode = false;
      editError = null;
      paintDetail();
    },
  });
  detailScroll.append(top);
  detailScroll.append(el('h2', undefined, `Edit ${selected?.identifier ?? ''}`));
  if (editLoading) {
    detailScroll.append(el('p', 'oc-muted', 'Loading editable fields…'));
    return;
  }
  if (editError) {
    detailScroll.append(el('p', 'oc-edit-error', editError));
  }
  if (!editMeta || !editDraft) {
    if (!editError) detailScroll.append(el('p', 'oc-muted', 'No editable fields.'));
    return;
  }
  const meta = editMeta;
  const draft = editDraft;
  const form = el('div', 'oc-edit-form');
  detailScroll.append(form);
  if (meta.editable.summary) {
    mountTextField(form, {
      label: 'Summary',
      value: draft.summary,
      onChange: (value) => { draft.summary = value; },
    });
  }
  if (meta.editable.description) {
    mountTextField(form, {
      label: 'Description',
      value: draft.description,
      multiline: true,
      rows: 8,
      placeholder: 'Markdown',
      helper: 'Markdown is converted to Jira wiki markup on save.',
      onChange: (value) => { draft.description = value; },
    });
  }
  if (meta.editable.assignee) {
    mountTextField(form, {
      label: 'Assignee',
      value: draft.assignee,
      placeholder: 'Jira username',
      helper: meta.assigneeLabel ? `Currently ${meta.assigneeLabel}. Leave blank to unassign.` : 'Jira username; leave blank to unassign.',
      onChange: (value) => { draft.assignee = value; },
    });
  }
  if (meta.editable.priority) {
    let priorityHandle: ReturnType<typeof mountSelect>;
    priorityHandle = mountSelect(form, {
      label: 'Priority',
      value: draft.priority,
      options: meta.priorityOptions.map((option) => ({ id: option.id, label: option.name })),
      onChange: (id) => {
        draft.priority = id;
        priorityHandle.update({ value: id });
      },
    });
  }
  if (meta.editable.labels) {
    mountTextField(form, {
      label: 'Labels',
      value: draft.labels,
      placeholder: 'label1, label2',
      helper: 'Comma-separated.',
      onChange: (value) => { draft.labels = value; },
    });
  }
  if (meta.editable.dueDate) {
    mountTextField(form, {
      label: 'Due date',
      value: draft.dueDate,
      placeholder: 'YYYY-MM-DD',
      onChange: (value) => { draft.dueDate = value; },
    });
  }
  if (meta.editable.components && meta.components.options.length > 0) {
    mountMulti(form, 'Components', meta.components.options, draft.components);
  }
  if (meta.editable.fixVersions && meta.fixVersions.options.length > 0) {
    mountMulti(form, 'Fix versions', meta.fixVersions.options, draft.fixVersions);
  }
  if (meta.editable.storyPoints && meta.storyPoints) {
    mountTextField(form, {
      label: meta.storyPoints.label,
      value: draft.storyPoints,
      placeholder: 'Number',
      helper: 'Leave blank to clear.',
      onChange: (value) => { draft.storyPoints = value; },
    });
  }
  const actions = el('div', 'oc-edit-actions');
  detailScroll.append(actions);
  mountButton(actions, {
    label: 'Save',
    loading: editSaving,
    onClick: () => void saveEdit(),
  });
  mountButton(actions, {
    label: 'Cancel',
    variant: 'ghost',
    disabled: editSaving,
    onClick: () => {
      editMode = false;
      editError = null;
      paintDetail();
    },
  });
};

const paintDetail = (): void => {
  detailScroll.replaceChildren();
  if (!selected) {
    detailPane.classList.add('oc-hidden');
    if (connected) listPane.classList.remove('oc-hidden');
    return;
  }
  detailPane.classList.remove('oc-hidden');
  listPane.classList.add('oc-hidden');
  if (editMode) {
    paintEdit();
    return;
  }

  const top = el('div', 'oc-detail-top');
  mountButton(top, {
    label: 'Back',
    variant: 'ghost',
    size: 'xs',
    onClick: () => {
      selected = null;
      editMode = false;
      editError = null;
      paintDetail();
      paintList();
      if (connected) listPane.classList.remove('oc-hidden');
    },
  });
  detailScroll.append(top);
  detailScroll.append(el('h2', undefined, `${selected.identifier} · ${selected.title}`));

  const rows = el('dl', 'oc-detail-rows');
  for (const row of detailRows(selected)) {
    const dt = el('dt', undefined, row.label);
    const dd = el('dd', undefined, row.value);
    rows.append(dt, dd);
  }
  const branchHint = branchHintFor(selected);
  const branchDt = el('dt', undefined, 'Branch');
  const branchDd = el('dd');
  const branchWrap = el('span', 'oc-branch');
  branchWrap.append(el('code', undefined, branchHint));
  mountButton(branchWrap, {
    label: 'Copy',
    variant: 'ghost',
    size: 'xs',
    onClick: () => void copyBranch(),
  });
  branchDd.append(branchWrap);
  rows.append(branchDt, branchDd);
  detailScroll.append(rows);

  const actions = el('div', 'oc-actions');
  detailScroll.append(actions);
  mountButton(actions, {
    label: 'Link to chat',
    disabled: !connected,
    onClick: () => {
      if (!connected || !selected) return;
      void host.attach(chipOf(selected)).catch(() => {
        if (selected) void host.compose({ text: selected.url, mode: 'append' });
      });
    },
  });
  mountButton(actions, {
    label: 'Open issue',
    variant: 'outline',
    disabled: !connected,
    onClick: () => {
      if (connected && selected?.url) void host.openUrl(selected.url);
    },
  });
  mountButton(actions, {
    label: 'Start work',
    variant: 'secondary',
    disabled: !connected || !selected,
    onClick: () => void startWork(),
  });
  mountButton(actions, {
    label: 'Summarize to chat',
    variant: 'secondary',
    disabled: !selected,
    onClick: () => void summarizeToChat(),
  });
  mountButton(actions, {
    label: 'Edit issue',
    variant: 'outline',
    disabled: !connected || !selected,
    onClick: () => void openEdit(),
  });
};

const copyBranch = async (): Promise<void> => {
  if (!selected) return;
  const hint = branchHintFor(selected);
  try {
    await host.writeClipboard(hint);
    await host.toast({ kind: 'success', message: `Copied ${hint}` });
    return;
  } catch {
    // fall through to the composer
  }
  try {
    await navigator.clipboard.writeText(hint);
    await host.toast({ kind: 'success', message: `Copied ${hint}` });
  } catch {
    void host.compose({ text: hint, mode: 'append' }).catch(() => {});
  }
};

const startWork = async (): Promise<void> => {
  if (!connected || !selected) return;
  const item = selected;
  const hint = branchHintFor(item);
  try {
    const started = await host.startSession({
      ...chipOf(item),
      worktree: { kind: 'new', name: hint },
      navigation: 'open',
    });
    if (started.sessionId === null) {
      throw new Error(`Worktree ${started.directory} was created, but the session could not start (${started.failure}).`);
    }
    await host.toast({
      kind: started.linked === false ? 'info' : 'success',
      message: started.linked === false ? `Started ${hint}, but the issue link was not saved` : `Started ${hint}`,
    });
  } catch {
    await copyBranch();
  }
};

const summarizeToChat = async (): Promise<void> => {
  if (!selected) return;
  const item = selected;
  const text = summarizeForChat(item);
  try {
    await host.compose({ text, mode: 'append' });
    await host.toast({ kind: 'success', message: `Added ${item.identifier} to the composer` });
  } catch {
    try {
      await host.attach(chipOf(item));
    } catch {
      await host.toast({ kind: 'error', message: 'Could not insert summary' }).catch(() => {});
    }
  }
};

const read = async (append: boolean): Promise<void> => {
  if (append && loading) return;
  const seq = ++requestSeq;
  loading = true;
  showError(null);
  spinnerBox.classList.remove('oc-hidden');
  paintList();
  try {
    const answer = await host.tracker.list({
      ...(query !== null ? { query } : {}),
      ...(append && cursor !== null ? { cursor } : {}),
      state: stateFilter,
      people: peopleFilter,
      priority: 'all',
    });
    if (seq !== requestSeq) return;
    if (!answer.connected) {
      connected = false;
      items = [];
      cursor = null;
      hasMore = false;
      paintStatus();
      paintList();
      return;
    }
    if (!append) items = [];
    const known = new Set(items.map((item) => item.id));
    items = [...items, ...answer.items.filter((item) => !known.has(item.id))];
    cursor = answer.cursor;
    hasMore = answer.hasMore;
  } catch (error) {
    if (seq !== requestSeq) return;
    if (!append) items = [];
    cursor = null;
    hasMore = false;
    showError(errorText(error));
  } finally {
    if (seq === requestSeq) {
      loading = false;
      spinnerBox.classList.add('oc-hidden');
      paintList();
    }
  }
};

const reload = async (): Promise<void> => {
  if (reloadTimer) {
    clearTimeout(reloadTimer);
    reloadTimer = null;
  }
  selected = null;
  editMode = false;
  editError = null;
  paintDetail();
  await read(false);
};

const selectItem = async (identifier: string): Promise<void> => {
  editMode = false;
  editError = null;
  paintList();
  try {
    const answer = await host.tracker.get(identifier);
    if (!answer.connected) {
      connected = false;
      selected = null;
      paintStatus();
    } else {
      selected = answer.item;
      if (!selected) showError(`Jira issue ${identifier} was not found or is not visible.`);
    }
  } catch (error) {
    selected = null;
    showError(errorText(error));
  }
  paintDetail();
  paintList();
};

document.addEventListener('keydown', (event) => {
  if (event.altKey) return;
  const mod = event.ctrlKey || event.metaKey;
  if (!mod || !event.shiftKey) return;
  if (!selected || detailPane.classList.contains('oc-hidden')) return;
  const key = event.key.toLowerCase();
  if (key === 'o') {
    if (!connected || !selected.url) return;
    event.preventDefault();
    void host.openUrl(selected.url);
  } else if (key === 'c') {
    event.preventDefault();
    void copyBranch();
  } else if (key === 's') {
    if (!connected || !selected) return;
    event.preventDefault();
    void startWork();
  }
});

host.onReady((context: HostReadyContext) => {
  ready = true;
  applyHostReady(context, document.documentElement);
  connected = context.connection.connected;
  accountName = context.connection.connected ? context.connection.account : null;
  paintStatus();
  void host.tracker.filters().then((answer) => {
    stateSelect.update({ options: stateOptionsOf(answer.stateFilters), value: stateFilter });
  }).catch(() => {});
  void hydrateRecent();
  void reload();
});

host.onConnection((connection) => {
  connected = connection.connected;
  accountName = connection.connected ? connection.account : null;
  paintStatus();
  applyButton.update({ disabled: !connected || !!latestPreview.warning || !latestPreview.jql });
  void hydrateRecent();
  if (!connection.connected) {
    items = [];
    cursor = null;
    hasMore = false;
    selected = null;
    paintList();
    paintDetail();
    return;
  }
  if (ready) void reload();
});
