// Full-screen Jira board page. Reads board columns and issues through the
// editing-token service, drags cards through real Jira workflow transitions,
// reuses the rail panel's issue detail controllers, and links Jira issues to
// OpenChamber agent sessions stored in host.storage.

import {
  connectHost,
  type GuestProject,
  type GuestSessionRecord,
  type GuestTrackerItem,
  type GuestTrackerItemSummary,
} from '@openchamber/sdk';
import { applyHostReady, mountButton } from '@openchamber/sdk/ui';

import { branchHintFor, summarizeForChat } from '../background/helpers.ts';
import type { EditBoardColumn, EditBoardData, EditBoardIssue, EditBoardPaging, EditContainer } from '../src/shared/edit-contract.ts';
import { parseAgentSessionLink, type AgentSessionLink } from '../src/shared/agent-links.ts';
import { createPanelClient } from '../panel/client/api.ts';
import {
  ageOf,
  createPreviewCache,
  appendCustomTextareaPrompt,
  groupSelectOptions,
  mergePersonOptions,
  type AgentPromptIssue,
  parseRecentPeople,
  projectIdForDirectory,
  personOptionsFrom,
  recentPeopleKey,
  rememberRecentPerson,
  type PersonOption,
  type ProjectOption,
  type RecentPerson,
} from '../panel/model/index.ts';
import { previewJql } from '../panel/model/jql.ts';
import { el } from '../panel/ui/dom.ts';
import { mountGroupedSelect, type GroupedSelectOption, type GroupedSelectHandle } from '../panel/ui/select.ts';
import { installPanelStyle } from '../panel/ui/styles.ts';
import type { MentionPerson } from '../panel/ui/mention-chip.ts';
import { createAttachmentController } from '../panel/features/attachments.ts';
import { createCommentsController } from '../panel/features/comments.ts';
import { createCreateController } from '../panel/features/create.ts';
import { createDetailDisclosureController, renderIssueDetail } from '../panel/features/detail.ts';
import { createEditingController } from '../panel/features/editing.ts';
import { createLinksController } from '../panel/features/links.ts';
import { createAgentStartController, type AgentStartIssue } from '../panel/features/agent-start.ts';
import { createTransitionsController } from '../panel/features/transitions.ts';
import {
  agentPromptIssueOf,
  buildAgentPrompt,
  columnOfIssue,
  dominantProjectKey,
  numericIssueSearchJql,
  agentStateOf,
  issueLinkKey,
  mergeBoardColumns,
  transitionForColumn,
} from './model.ts';
import { installBoardStyle } from './styles.ts';
import { filledIcon, LOADER_ICON } from '../panel/ui/button.ts';
import { installKeyboardRouter, isModShortcut, isTypingTarget } from '../panel/ui/keyboard.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');

const BOARD_SCOPE_KEY = 'jira-board-scope';
const BOARD_QUERY_KEY = 'jira-board-query';
const BOARD_SERVER_KEY = 'jira-board-server';
const BOARD_COLUMNS_KEY = 'jira-board-columns';
const BOARD_SCOPE_LABEL_KEY = 'jira-board-scope-label';
const BOARD_SCOPE_PROJECT_KEY = 'jira-board-scope-project';
const BOARD_PROJECT_KEY = 'jira-board-agent-project';
const BOARD_PEOPLE_KEY = 'jira-board-people';
const LINK_PREFIX = 'jira-board-link:';

const api = createPanelClient(host);
installPanelStyle();
installBoardStyle();

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

let connected = false;
let ready = false;
let baseIssueUrl: string | null = null;
let providerId = 'jira-datacenter';
let scopeBoards: ProjectOption[] = [];
let scopeSprints: ProjectOption[] = [];
let scopeProjects: ProjectOption[] = [];
const scopeById = new Map<string, EditContainer>();
let scopeProjectKey: string | null = null;
let selectedContainerId = '';
let selectedScopeLabel = '';
let hasMoreBoards = false;
let nextBoardStartAt: number | null = null;
let loadingMoreBoards = false;
let scopeSeq = 0;
let scopeQuery = '';
let scopeSearchTimer: ReturnType<typeof setTimeout> | null = null;
let boardData: EditBoardData | null = null;
let cachedColumns: EditBoardColumn[] = [];
let boardByKey = new Map<string, EditBoardIssue>();
let loading = true;
let loadingMoreIssues = false;
let loadSeq = 0;
let query = '';
let searchReloadTimer: ReturnType<typeof setTimeout> | null = null;
let peopleFilter = 'any';
let peopleServiceTried = false;
let peopleSearchTimer: ReturnType<typeof setTimeout> | null = null;
let peopleSearchSeq = 0;
let favouriteFilters: Array<{ id: string; name: string }> = [];
let errorMessage: string | null = null;
let projects: GuestProject[] = [];
let selectedProjectId = '';
let currentDirectory: string | null = null;
let accountName: string | null = null;
const sessionsById = new Map<string, GuestSessionRecord>();
const links = new Map<string, AgentSessionLink>();
const starting = new Set<string>();
const sessionUnsubs = new Map<string, () => void>();
const recentPeople: RecentPerson[] = [];
const peopleCatalog: PersonOption[] = [];
let dragKey: string | null = null;
let selected: GuestTrackerItem | null = null;
let selectedIdentifier: string | null = null;

const shell = el('div', 'board-shell');
root.append(shell);

const header = el('header', 'board-header');
shell.append(header);
const heading = el('h1', 'board-heading', 'Jira Board');
header.append(heading);
const headerActions = el('div', 'board-header-actions');
header.append(headerActions);

const toolbar = el('div', 'board-filters');
shell.append(toolbar);

const scopeBox = el('div');
const peopleBox = el('div');
toolbar.append(scopeBox, peopleBox);

const scopeSelect: GroupedSelectHandle = mountGroupedSelect(scopeBox, {
  label: 'Scope',
  value: 'all',
  options: [{ id: 'all', label: 'All issues' }],
  searchable: true,
  searchPlaceholder: 'Search filters, boards, sprints, projects',
  onSearch: (value) => scheduleScopeRemoteSearch(value),
  onLoadMore: () => loadMoreScopes(),
  onClose: () => handleScopeClosed(),
  loadMoreLabel: 'Load more boards',
  onChange: (id) => {
    if (id.startsWith('group:')) return;
    selectedContainerId = id;
    selectedScopeLabel = scopeLabelFor(id);
    scopeProjectKey = null;
    cachedColumns = [];
    void persistSetting(BOARD_SCOPE_PROJECT_KEY, '');
    updateSearchPreview();
    void persistSetting(BOARD_SCOPE_KEY, selectedContainerId);
    void persistSetting(BOARD_SCOPE_LABEL_KEY, selectedScopeLabel);
    closeDetail();
    void loadBoard();
  },
});

const peopleSelect: GroupedSelectHandle = mountGroupedSelect(peopleBox, {
  label: 'People',
  value: 'any',
  options: [
    { id: 'group:defined-people', label: 'Defined filters', disabled: true },
    { id: 'any', label: 'Any person' },
    { id: 'me', label: 'Assigned to me' },
    { id: 'created', label: 'Reported by me' },
    { id: 'unassigned', label: 'Unassigned' },
  ],
  searchable: true,
  searchPlaceholder: 'Search people',
  onSearch: (value) => schedulePeopleRemoteSearch(value),
  onChange: (id) => {
    if (id.startsWith('group:')) return;
    peopleFilter = id;
    paintPeopleSelect();
    void persistSetting(BOARD_PEOPLE_KEY, peopleFilter);
    void loadBoard();
  },
});

const searchInput = document.createElement('input');
searchInput.className = 'board-search';
searchInput.placeholder = 'Search or filter JQL…';
searchInput.title = 'Filter board cards or enter JQL (Ctrl/Cmd+F or /)';
searchInput.setAttribute('aria-label', 'Filter board cards or enter JQL (Ctrl/Cmd+F or /)');
searchInput.setAttribute('aria-keyshortcuts', 'Control+F Meta+F /');
toolbar.append(searchInput);

const loadingSpinner = el('span', 'board-loading-spinner board-spinner-idle');
loadingSpinner.setAttribute('role', 'status');
loadingSpinner.setAttribute('aria-label', 'Refreshing board');
loadingSpinner.setAttribute('aria-hidden', 'true');
loadingSpinner.append(filledIcon(LOADER_ICON, 'board-spinner-icon'));
const refreshBox = el('div');
const newBox = el('div');
refreshBox.className = 'board-toolbar-action';
newBox.className = 'board-toolbar-action';
headerActions.append(loadingSpinner, refreshBox, newBox);

let createBox: ReturnType<typeof createCreateController> | null = null;
mountButton(refreshBox, {
  label: 'Refresh',
  variant: 'outline',
  size: 'xs',
  onClick: () => void loadBoard(true),
});
mountButton(newBox, {
  label: 'New issue',
  size: 'xs',
  onClick: () => createBox?.open(),
});

const statusLine = el('div', 'board-status');
shell.append(statusLine);
const searchPreviewBox = el('div', 'oc-jql-preview board-jql-preview oc-hidden');
const searchPreviewLabel = el('div', 'oc-jql-label', 'JQL preview');
const searchPreviewText = el('div', 'oc-jql-text');
const searchPreviewWarning = el('div', 'oc-jql-warning');
searchPreviewBox.append(searchPreviewLabel, searchPreviewText, searchPreviewWarning);
shell.append(searchPreviewBox);

const body = el('div', 'board-body');
shell.append(body);
const boardScroll = el('div', 'board-scroll');
body.append(boardScroll);
const boardColumns = el('div', 'board-columns');
const boardMoreBox = el('div', 'board-more oc-hidden');
const boardMoreText = el('span', 'board-more-text');
boardMoreBox.append(boardMoreText);
const boardMoreButton = mountButton(boardMoreBox, {
  label: 'Load more issues',
  variant: 'outline',
  size: 'sm',
  onClick: () => void loadMoreIssues(),
});
boardScroll.append(boardColumns, boardMoreBox);

const detailAside = el('aside', 'board-detail oc-hidden');
body.append(detailAside);
const detailPane = el('div', 'oc-detail-pane oc-hidden');
detailAside.append(detailPane);
const detailScroll = el('div', 'oc-detail-scroll');
detailPane.append(detailScroll);
const detailFooter = el('div', 'oc-detail-footer oc-hidden');
detailPane.append(detailFooter);
const hiddenListPane = el('div', 'oc-hidden');
detailAside.append(hiddenListPane);

const previewCache = createPreviewCache((id) => host.tracker.get(id), 60_000);
const detailDisclosure = createDetailDisclosureController();

const scopeOptionOfContainer = (container: EditContainer): ProjectOption => {
  if (container.kind === 'project') {
    const label = container.key ?? container.id;
    const hint = container.name && container.name !== label ? container.name : undefined;
    return { id: container.id, label, ...(hint ? { hint } : {}) };
  }
  const hint = container.parent?.name && container.parent.name !== container.name
    ? container.parent.name
    : (container.kind === 'board' ? 'Board' : 'Active sprint');
  return { id: container.id, label: container.name, ...(hint && hint !== container.name ? { hint } : {}) };
};

const scopeOptions = (): GroupedSelectOption[] => {
  const defined: GroupedSelectOption[] = [
    { id: 'all', label: 'All issues' },
    ...favouriteFilters.map((filter) => ({ id: `filter-${filter.id}`, label: filter.name, hint: 'Favourite filter' })),
  ];
  const boards = [...scopeBoards];
  const sprints = [...scopeSprints];
  const projects = [...scopeProjects];
  const present = [...defined, ...boards, ...sprints, ...projects].some((option) => option.id === selectedContainerId);
  if (selectedContainerId !== '' && !present) {
    const option: GroupedSelectOption = { id: selectedContainerId, label: selectedScopeLabel || selectedContainerId };
    if (selectedContainerId.startsWith('filter-')) defined.push({ ...option, hint: 'Favourite filter' });
    else if (selectedContainerId.startsWith('board-')) boards.push(option);
    else if (selectedContainerId.startsWith('sprint-')) sprints.push(option);
    else projects.push({ ...option, hint: selectedScopeLabel && selectedScopeLabel !== selectedContainerId ? selectedScopeLabel : undefined });
  }
  return groupSelectOptions([
    { id: 'defined-projects', label: 'Defined filters', options: defined },
    { id: 'boards', label: 'Boards', options: boards },
    { id: 'sprints', label: 'Active sprints', options: sprints },
    { id: 'projects', label: 'Projects', options: projects },
  ]);
};

const scopeLabelFor = (id: string): string => {
  if (id === 'all') return 'All issues';
  const filter = favouriteFilters.find((entry) => `filter-${entry.id}` === id);
  if (filter) return filter.name;
  const option = [...scopeBoards, ...scopeSprints, ...scopeProjects].find((entry) => entry.id === id);
  if (option) return option.label;
  const container = scopeById.get(id);
  if (container) return scopeOptionOfContainer(container).label;
  if (id === selectedContainerId && selectedScopeLabel !== '') return selectedScopeLabel;
  return id;
};

const paintScopeSelect = (): void => {
  scopeSelect.update({
    options: scopeOptions(),
    value: selectedContainerId || 'all',
    loadingMore: loadingMoreBoards,
    loadMoreLabel: 'Load more boards',
    onLoadMore: hasMoreBoards ? () => loadMoreScopes() : undefined,
  });
};

const peopleOptions = (): GroupedSelectOption[] => groupSelectOptions([
  {
    id: 'defined-people',
    label: 'Defined filters',
    options: [
      { id: 'any', label: 'Any person' },
      { id: 'me', label: 'Assigned to me' },
      { id: 'created', label: 'Reported by me' },
      { id: 'unassigned', label: 'Unassigned' },
    ],
  },
  { id: 'people', label: 'People', options: peopleCatalog },
]);

const paintPeopleSelect = (): void => {
  peopleSelect.update({ options: peopleOptions(), value: peopleFilter });
};

const selectedContainer = (): EditContainer | undefined => scopeById.get(selectedContainerId);

const peopleProjectParam = (): { project?: string } => {
  const container = selectedContainer();
  if (!container) return {};
  if (container.kind === 'project' && container.key) return { project: container.key };
  const parentKey = container.parent?.key;
  if (parentKey) return { project: parentKey };
  if (container.kind === 'sprint' && container.parent?.id) {
    const board = scopeById.get(container.parent.id);
    if (board?.parent?.key) return { project: board.parent.key };
  }
  return {};
};

const scheduleScopeRemoteSearch = (value: string): void => {
  if (scopeSearchTimer) clearTimeout(scopeSearchTimer);
  const queryText = value.trim();
  scopeSearchTimer = setTimeout(() => {
    scopeSearchTimer = null;
    scopeQuery = queryText;
    void loadBoardScopes({ query: queryText, append: false });
  }, 180);
};

const loadMoreScopes = (): void => {
  if (!hasMoreBoards || nextBoardStartAt === null || loadingMoreBoards) return;
  void loadBoardScopes({ query: scopeQuery, append: true });
};

const handleScopeClosed = (): void => {
  if (scopeQuery === '') return;
  scopeQuery = '';
  void loadBoardScopes({ query: '', append: false });
};

const schedulePeopleRemoteSearch = (value: string): void => {
  if (peopleSearchTimer) clearTimeout(peopleSearchTimer);
  const seq = ++peopleSearchSeq;
  const personQuery = value.trim();
  if (personQuery === '') return;
  const tokens = personQuery.split(/\s+/).filter((token) => token !== '');
  const remoteQuery = tokens.length > 1
    ? [...tokens].sort((left, right) => right.length - left.length)[0] ?? personQuery
    : personQuery;
  peopleSearchTimer = setTimeout(() => {
    void (async () => {
      if (seq !== peopleSearchSeq || !baseIssueUrl) return;
      try {
        const answer = await api.people({ issueUrl: baseIssueUrl, ...peopleProjectParam(), query: remoteQuery });
        if (seq !== peopleSearchSeq) return;
        const incoming = personOptionsFrom(answer.people);
        if (incoming.length === 0) return;
        const merged = mergePersonOptions(peopleCatalog, incoming);
        const same = merged.length === peopleCatalog.length
          && merged.every((option, index) => option.id === peopleCatalog[index]?.id && option.label === peopleCatalog[index]?.label && option.hint === peopleCatalog[index]?.hint);
        if (same) return;
        peopleCatalog.splice(0, peopleCatalog.length, ...merged);
        paintPeopleSelect();
      } catch {
        // local matches stay visible
      }
    })();
  }, 180);
};

const loadPeopleCatalog = async (): Promise<void> => {
  if (peopleServiceTried || !baseIssueUrl) return;
  peopleServiceTried = true;
  try {
    const answer = await api.people({ issueUrl: baseIssueUrl, ...peopleProjectParam() });
    const incoming = personOptionsFrom(answer.people);
    const merged = mergePersonOptions(peopleCatalog, incoming);
    if (merged.length > 0) {
      peopleCatalog.splice(0, peopleCatalog.length, ...merged);
      paintPeopleSelect();
    }
  } catch {
    // People filtering still offers the defined filters.
  }
};

const peopleJql = (): string => {
  if (peopleFilter === 'me') return 'assignee = currentUser()';
  if (peopleFilter === 'created') return 'reporter = currentUser()';
  if (peopleFilter === 'unassigned') return 'assignee is EMPTY';
  if (peopleFilter.startsWith('user:')) {
    const username = peopleFilter.slice('user:'.length).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `assignee = "${username}"`;
  }
  return '';
};

const searchPreviewFor = (value: string): ReturnType<typeof previewJql> | null => {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const numeric = numericIssueSearchJql(trimmed, scopeProjectKey);
  if (numeric !== null) return { jql: numeric };
  return previewJql(trimmed);
};

const queryJqlForBoard = (): string => {
  const parts: string[] = [];
  const people = peopleJql();
  if (people !== '') parts.push(people);
  const preview = searchPreviewFor(query);
  if (preview && !preview.warning && preview.jql !== '') parts.push(preview.jql);
  return parts.join(' AND ');
};

const updateSearchPreview = (): void => {
  const preview = searchPreviewFor(query);
  if (!preview || (preview.jql === '' && !preview.warning)) {
    searchPreviewBox.classList.add('oc-hidden');
    return;
  }
  searchPreviewBox.classList.remove('oc-hidden');
  if (preview.warning) {
    searchPreviewText.textContent = '';
    searchPreviewWarning.textContent = preview.warning;
    searchPreviewWarning.style.display = '';
  } else {
    searchPreviewText.textContent = preview.jql;
    searchPreviewWarning.textContent = '';
    searchPreviewWarning.style.display = 'none';
  }
};

const scheduleBoardReload = (): void => {
  if (searchReloadTimer) clearTimeout(searchReloadTimer);
  searchReloadTimer = setTimeout(() => {
    searchReloadTimer = null;
    void loadBoard();
  }, 250);
};

const paintStatus = (): void => {
  const message = errorMessage ?? '';
  statusLine.textContent = message;
  statusLine.classList.toggle('oc-hidden', message === '');
  statusLine.classList.toggle('error', errorMessage !== null);
};

const resolveMentionPerson = (username: string): MentionPerson => {
  const lower = username.toLowerCase();
  const catalog = peopleCatalog.find((option) => option.id.toLowerCase() === `user:${lower}`);
  if (catalog) return { username, name: catalog.label, avatarUrl: null };
  const current = editing.getCurrentUser();
  if (current && current.username.toLowerCase() === lower) return { username, name: current.name, avatarUrl: null };
  const recent = recentPeople.find((person) => person.username.toLowerCase() === lower);
  if (recent) return { username, name: recent.name, avatarUrl: null };
  return { username, name: username, avatarUrl: null };
};

const attachCommentToChat = async (item: GuestTrackerItem, entries: NonNullable<GuestTrackerItem['comments']>): Promise<void> => {
  const blocks = entries.map((comment) => {
    const author = comment.author?.name ?? 'Unknown';
    const body = (comment.body ?? '').trim();
    return body === '' ? '' : `**${author}** on ${item.identifier}:\n${body}`;
  }).filter((entry) => entry !== '');
  if (blocks.length === 0) return;
  const text = blocks.length === 1
    ? blocks[0]!
    : `**Comments on ${item.identifier}:**\n\n${blocks.join('\n\n')}`;
  try {
    await host.compose({ text, mode: 'append' });
    await host.toast({ kind: 'success', message: blocks.length === 1 ? 'Added comment to the composer' : `Added ${blocks.length} comments to the composer` });
  } catch {
    await host.toast({ kind: 'error', message: 'Could not insert comment' }).catch(() => {});
  }
};

const attachments = createAttachmentController(api, host, {
  onUploaded: async (item) => {
    previewCache.invalidate(item.identifier);
    await loadBoard(true);
    await openIssue(item.identifier);
  },
});

const editing = createEditingController({
  api,
  isConnected: () => connected,
  getSelected: () => selected,
  getItems: () => (selected ? [selected] : []),
  getKnownIssueUrl: () => baseIssueUrl,
  detailScroll,
  loadPeopleCatalog: async () => {},
  getPeopleCatalog: () => peopleCatalog,
  onPeopleFound: () => {},
  getPeopleProject: () => ({}),
  getRecentPeople: () => recentPeople,
  rememberPerson: (person) => {
    const updated = rememberRecentPerson(recentPeople, person);
    recentPeople.splice(0, recentPeople.length, ...updated);
    void persistRecentPeople();
  },
  toast: (options) => host.toast(options),
  onRepaint: () => paintDetail(),
  onUpdated: async (item) => {
    await loadBoard(true);
    await openIssue(item.identifier);
  },
  invalidatePreview: (identifier) => previewCache.invalidate(identifier),
});

const comments = createCommentsController({
  api,
  toast: (options) => host.toast(options),
  getIssueUrl: () => selected?.url ?? baseIssueUrl,
  getPeopleProject: () => ({}),
  getPeopleCatalog: () => peopleCatalog,
  loadPeopleCatalog: async () => {},
  onPeopleFound: () => {},
  getCurrentUser: () => editing.getCurrentUser(),
  getRecentPeople: () => recentPeople,
  resolvePerson: resolveMentionPerson,
  onRepaint: () => paintDetail(),
  onPosted: async (item) => {
    previewCache.invalidate(item.identifier);
    attachments.invalidate(item.identifier);
    await loadBoard(true);
    await openIssue(item.identifier);
  },
  attachCommentToChat: (comment, item) => attachCommentToChat(item, [comment]),
  attachAllCommentsToChat: (item) => attachCommentToChat(item, item.comments ?? []),
});

const transitions = createTransitionsController({
  api,
  isConnected: () => connected,
  toast: (options) => host.toast(options),
  onTransitioned: async (item, targetLabel) => {
    previewCache.invalidate(item.identifier);
    await host.toast({ kind: 'success', message: `Moved ${item.identifier} to ${targetLabel}` });
    await loadBoard(true);
    await openIssue(item.identifier);
  },
});

const linksUi = createLinksController({
  api,
  onSelect: (identifier) => void openIssue(identifier),
});

const chipOf = (item: GuestTrackerItemSummary): { providerId: string; id: string; title: string; url: string; kind: 'issue' } => ({
  providerId: item.provider,
  id: item.identifier,
  title: item.title,
  url: item.url,
  kind: 'issue',
});

const copyText = async (text: string, success: string): Promise<void> => {
  try {
    await host.writeClipboard(text);
    await host.toast({ kind: 'success', message: success });
    return;
  } catch {
    // fall through
  }
  try {
    await navigator.clipboard.writeText(text);
    await host.toast({ kind: 'success', message: success });
  } catch {
    await host.toast({ kind: 'error', message: 'Could not copy to clipboard' }).catch(() => {});
  }
};

const linkForIssue = (issue: Pick<EditBoardIssue, 'identifier' | 'url'>): AgentSessionLink | undefined =>
  links.get(issueLinkKey(issue.url, issue.identifier));

const paintDetail = (): void => {
  detailAside.classList.toggle('oc-hidden', selected === null);
  renderIssueDetail({
    selected,
    connected,
    editing,
    comments,
    transitions,
    attachments,
    links: linksUi,
    disclosure: detailDisclosure,
    detailPane,
    listPane: hiddenListPane,
    detailScroll,
    detailFooter,
    resolveMentionPerson,
    openUrl: (url) => void host.openUrl(url).catch(() => { window.open(url, '_blank', 'noopener,noreferrer'); }),
    onBack: () => closeDetail(),
    onSelect: (identifier) => void openIssue(identifier),
    onRefresh: (item) => {
      previewCache.invalidate(item.identifier);
      attachments.invalidate(item.identifier);
      editing.invalidateMeta(item.identifier);
      void (async () => {
        await loadBoard(true);
        await openIssue(item.identifier);
      })();
    },
    onRepaint: () => paintDetail(),
    onCopyIssueLink: () => {
      if (selected?.url) void copyText(selected.url, 'Copied issue link');
    },
    onCopyBranch: () => {
      if (selected) void copyText(branchHintFor(selected), 'Copied branch name');
    },
    onStartWork: () => {
      if (selected) openAgentDialog(selected.identifier);
    },
    onLinkChat: () => {
      if (!selected) return;
      void host.attach(chipOf(selected)).catch(() => {
        if (selected) void host.compose({ text: selected.url, mode: 'append' }).catch(() => {});
      });
    },
    onSummarize: () => {
      if (!selected) return;
      void host.compose({ text: summarizeForChat(selected), mode: 'append' })
        .then(() => host.toast({ kind: 'success', message: `Added ${selected?.identifier ?? 'issue'} to the composer` }))
        .catch(() => host.toast({ kind: 'error', message: 'Could not insert summary' }));
    },
  });
};

const closeDetail = (): void => {
  selected = null;
  selectedIdentifier = null;
  editing.resetEditState();
  comments.closeMentionMenu();
  paintDetail();
};

async function openIssue(identifier: string): Promise<void> {
  selectedIdentifier = identifier;
  try {
    const answer = await host.tracker.get(identifier);
    if (!answer.connected) {
      connected = false;
      selected = null;
      paintDetail();
      paintBoard();
      return;
    }
    if (!answer.item) {
      await host.toast({ kind: 'error', message: `Jira issue ${identifier} was not found or is not visible.` });
      selected = null;
      paintDetail();
      return;
    }
    if (selected?.identifier !== answer.item.identifier) {
      editing.resetIssue();
      comments.reset();
    }
    selected = answer.item;
    paintDetail();
  } catch (error) {
    await host.toast({ kind: 'error', message: errorText(error) });
  }
}

const openAgentDialog = (identifier: string): void => {
  const issue = boardByKey.get(identifier);
  const selectedIssue = selected?.identifier === identifier ? selected : null;
  if (!issue && !selectedIssue) return;
  const promptIssue: EditBoardIssue = issue ?? {
    identifier: selectedIssue!.identifier,
    title: selectedIssue!.title,
    url: selectedIssue!.url,
    state: {
      id: selectedIssue!.state?.id ?? '',
      name: selectedIssue!.state?.name ?? '',
      category: selectedIssue!.state?.category ?? null,
    },
    issueType: 'Issue',
    priority: selectedIssue!.priority ?? null,
    assignee: selectedIssue!.assignee?.name ?? null,
    labels: (selectedIssue!.labels ?? []).map((label) => label.name),
    updatedAt: selectedIssue!.updatedAt ?? null,
    description: selectedIssue!.description ?? '',
    commentCount: selectedIssue!.comments?.length ?? 0,
    attachmentCount: 0,
    parent: selectedIssue!.parent ? { identifier: selectedIssue!.parent.identifier, title: selectedIssue!.parent.title } : null,
  };
  const fallbackPrompt: AgentPromptIssue = {
    identifier: promptIssue.identifier,
    title: promptIssue.title,
    url: promptIssue.url,
    issueType: promptIssue.issueType,
    priority: promptIssue.priority,
    assignee: promptIssue.assignee,
    labels: promptIssue.labels,
    description: promptIssue.description,
    parent: promptIssue.parent,
  };
  const request: AgentStartIssue = {
    identifier: promptIssue.identifier,
    title: promptIssue.title,
    url: promptIssue.url,
    providerId: selectedIssue?.provider ?? providerId,
    branchHint: branchHintFor(promptIssue),
    prompt: async () => {
      let promptInput: AgentPromptIssue = fallbackPrompt;
      try {
        const answer = await host.tracker.get(promptIssue.identifier);
        if (answer.connected && answer.item) promptInput = agentPromptIssueOf(answer.item);
      } catch {
        // Keep the board card context when the detail read is unavailable.
      }
      const base = buildAgentPrompt(promptInput);
      try {
        const meta = await api.meta({ identifier: promptIssue.identifier, url: promptIssue.url });
        return appendCustomTextareaPrompt(base, meta.customFields);
      } catch {
        return base;
      }
    },
  };
  void agentStart.open(request);
};

const agentStart = createAgentStartController({
  host,
  getProjects: () => projects,
  getContextProjectId: () => projectIdForDirectory(projects, currentDirectory),
  getFallbackProjectId: () => (selectedProjectId !== '' ? selectedProjectId : null),
  onStarted: ({ link, projectId }) => {
    links.set(issueLinkKey(link.url, link.identifier), link);
    if (projectId !== null && projectId !== '') {
      selectedProjectId = projectId;
      void persistSetting(BOARD_PROJECT_KEY, projectId);
      void watchProjectSessions(projectId);
    }
    paintBoard();
  },
});

const moveIssue = async (identifier: string, column: EditBoardColumn): Promise<void> => {
  const issue = boardByKey.get(identifier);
  if (!issue || !boardData) return;
  if (columnOfIssue(issue, boardData.columns)?.id === column.id) return;
  try {
    const answer = await api.transitions({ identifier: issue.identifier, url: issue.url });
    const transition = transitionForColumn(answer.transitions, column, issue.state.id);
    if (!transition) {
      const available = [...new Set(answer.transitions.map((entry) => entry.toName))].slice(0, 6).join(', ');
      await host.toast({
        kind: 'error',
        message: available === ''
          ? `No workflow transition is available from ${issue.state.name} to ${column.name}.`
          : `No allowed transition from ${issue.state.name} to ${column.name}. Available: ${available}.`,
      });
      return;
    }
    await api.transition({ identifier: issue.identifier, url: issue.url }, transition.id);
    await host.toast({ kind: 'success', message: `Moved ${issue.identifier} to ${transition.toName}` });
    await loadBoard(true);
    if (selectedIdentifier === issue.identifier) await openIssue(issue.identifier);
  } catch (error) {
    await host.toast({ kind: 'error', message: errorText(error) });
  }
};

const paintCard = (issue: EditBoardIssue): HTMLElement => {
  const card = el('div', 'board-card');
  card.setAttribute('role', 'button');
  card.tabIndex = 0;
  card.draggable = true;
  card.dataset.issueKey = issue.identifier;

  const link = linkForIssue(issue);
  const session = link ? sessionsById.get(link.sessionId) : null;
  const agent = link ? agentStateOf(session) ?? { label: 'Linked', tone: 'neutral' as const, attention: false } : null;
  if (agent?.attention) card.classList.add('board-card-attention');

  card.addEventListener('click', () => void openIssue(issue.identifier));
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      void openIssue(issue.identifier);
    }
  });
  card.addEventListener('dragstart', (event) => {
    dragKey = issue.identifier;
    card.dataset.dragging = 'true';
    event.dataTransfer?.setData('text/plain', issue.identifier);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  });
  card.addEventListener('dragend', () => {
    dragKey = null;
    delete card.dataset.dragging;
  });

  const top = el('div', 'board-card-top');
  top.append(
    el('span', 'board-card-key', issue.identifier),
    el('span', 'board-card-type', issue.issueType),
  );
  if (issue.priority) {
    const priority = el('span', 'board-card-priority', issue.priority);
    priority.dataset.priority = issue.priority.toLowerCase();
    top.append(priority);
  }
  card.append(top, el('div', 'board-card-title', issue.title));

  if (issue.labels.length > 0) {
    const labels = el('div', 'board-card-labels');
    for (const label of issue.labels.slice(0, 3)) labels.append(el('span', 'board-card-label', label));
    card.append(labels);
  }

  const foot = el('div', 'board-card-foot');
  if (issue.assignee) {
    const assignee = el('span', 'board-card-assignee');
    assignee.append(
      el('span', 'board-card-avatar', issue.assignee.trim().slice(0, 1).toUpperCase() || '?'),
      el('span', 'board-card-assignee-name', issue.assignee),
    );
    foot.append(assignee);
  }
  const updated = ageOf(issue.updatedAt ?? undefined);
  const meta = el('span', 'board-card-meta');
  if (updated !== '') meta.append(el('span', undefined, updated));
  if (issue.commentCount > 0) meta.append(el('span', undefined, `${issue.commentCount} c`));
  if (issue.attachmentCount > 0) meta.append(el('span', undefined, `${issue.attachmentCount} a`));
  if (meta.childElementCount > 0) foot.append(meta);

  if (agent) {
    const badge = el('span', 'board-card-attention', agent.label);
    badge.dataset.tone = agent.tone;
    foot.append(badge);
  }

  const busy = starting.has(issue.identifier);
  const action = el('button', 'board-card-action', link ? 'Open chat' : busy ? 'Starting…' : 'Start agent') as HTMLButtonElement;
  action.type = 'button';
  action.title = link ? `Open session for ${issue.identifier}` : `Start an agent session for ${issue.identifier}`;
  action.disabled = busy;
  action.addEventListener('click', (event) => {
    event.stopPropagation();
    if (link) {
      void host.openSession(link.sessionId).catch((error) => host.toast({ kind: 'error', message: errorText(error) }));
      return;
    }
    openAgentDialog(issue.identifier);
  });
  foot.append(action);
  card.append(foot);
  return card;
};

const normalizeBoardData = (data: EditBoardData): EditBoardData => {
  const raw = data as EditBoardData & { paging?: EditBoardPaging };
  if (raw.paging) return data;
  return {
    ...data,
    paging: {
      startAt: 0,
      maxResults: data.issues.length,
      total: data.issues.length,
      hasMore: false,
      nextStartAt: null,
    },
  };
};

const pagingOfBoard = (data: EditBoardData | null): EditBoardPaging | null => (
  data ? normalizeBoardData(data).paging : null
);

const paintBoardMore = (): void => {
  const paging = pagingOfBoard(boardData);
  const show = boardData !== null
    && !loading
    && paging !== null
    && paging.hasMore
    && paging.nextStartAt !== null;
  boardMoreBox.classList.toggle('oc-hidden', !show);
  if (!show || !paging || !boardData) return;
  const loaded = boardData.issues.length;
  boardMoreText.textContent = paging.total !== null
    ? `Showing ${loaded} of ${paging.total} issues`
    : `Showing ${loaded} issues`;
  boardMoreButton.update({ loading: loadingMoreIssues, disabled: loadingMoreIssues || loading });
};

const paintBoard = (): void => {
  paintBoardMore();
  loadingSpinner.classList.toggle('board-spinner-idle', !loading);
  loadingSpinner.setAttribute('aria-hidden', loading ? 'false' : 'true');
  boardColumns.setAttribute('aria-busy', loading ? 'true' : 'false');
  boardColumns.classList.remove('board-columns-skeleton');
  boardColumns.replaceChildren();
  boardColumns.classList.toggle('board-refreshing', loading && boardData !== null);
  if (loading && !boardData) {
    boardColumns.classList.add('board-columns-skeleton');
    const skeletonColumns: EditBoardColumn[] = cachedColumns.length > 0
      ? cachedColumns
      : [1, 2, 3].map((index) => ({
        id: `skeleton-${index}`,
        name: '',
        statusIds: [],
        statusNames: [],
        categories: [],
      }));
    for (const column of skeletonColumns) {
      const skeleton = el('div', 'board-column');
      skeleton.setAttribute('aria-hidden', 'true');
      const head = el('div', 'board-column-head');
      if (column.name !== '') head.append(el('h2', 'board-column-title', column.name), el('span', 'board-skeleton-line board-skeleton-count'));
      else head.append(el('span', 'board-skeleton-line board-skeleton-title'), el('span', 'board-skeleton-line board-skeleton-count'));
      const list = el('div', 'board-column-list');
      for (let cardIndex = 0; cardIndex < 2; cardIndex += 1) {
        const card = el('div', 'board-skeleton-card');
        card.append(
          el('span', 'board-skeleton-line board-skeleton-key'),
          el('span', 'board-skeleton-line board-skeleton-card-title'),
          el('span', 'board-skeleton-line board-skeleton-card-title board-skeleton-short'),
          el('span', 'board-skeleton-line board-skeleton-foot'),
        );
        list.append(card);
      }
      skeleton.append(head, list);
      boardColumns.append(skeleton);
    }
    return;
  }
  boardColumns.classList.remove('board-columns-skeleton');
  if (!boardData) {
    const empty = el('div', 'board-empty');
    empty.append(el('p', undefined, errorMessage ?? 'Choose a Jira board, sprint or project to load.'));
    boardColumns.append(empty);
    return;
  }
  const visible = boardData.issues;
  for (const column of boardData.columns) {
    const columnEl = el('section', 'board-column');
    columnEl.dataset.columnId = column.id;
    const columnIssues = visible.filter((issue) => columnOfIssue(issue, boardData!.columns)?.id === column.id);
    const head = el('div', 'board-column-head');
    head.append(el('h2', 'board-column-title', column.name), el('span', 'board-column-count', String(columnIssues.length)));
    columnEl.append(head);
    const list = el('div', 'board-column-list');
    if (columnIssues.length === 0) list.append(el('p', 'board-empty-column', 'Drop a card here'));
    else for (const issue of columnIssues) list.append(paintCard(issue));
    columnEl.append(list);
    columnEl.addEventListener('dragover', (event) => {
      if (dragKey === null) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      columnEl.classList.add('board-drop-target');
    });
    columnEl.addEventListener('dragleave', (event) => {
      const related = event.relatedTarget;
      if (related instanceof Node && columnEl.contains(related)) return;
      columnEl.classList.remove('board-drop-target');
    });
    columnEl.addEventListener('drop', (event) => {
      event.preventDefault();
      columnEl.classList.remove('board-drop-target');
      const identifier = event.dataTransfer?.getData('text/plain') || dragKey;
      dragKey = null;
      if (identifier) void moveIssue(identifier, column);
    });
    boardColumns.append(columnEl);
  }
};

async function loadBoardScopes(opts: { query: string; append: boolean }): Promise<void> {
  if (!baseIssueUrl) return;
  const seq = ++scopeSeq;
  const startAt = opts.append ? nextBoardStartAt ?? 0 : 0;
  if (opts.append) {
    loadingMoreBoards = true;
    paintScopeSelect();
  }
  try {
    const answer = await api.boardScopes({
      issueUrl: baseIssueUrl,
      ...(opts.query !== '' ? { query: opts.query } : {}),
      ...(startAt > 0 ? { startAt } : {}),
    });
    if (seq !== scopeSeq) return;
    const boards = answer.boards.map(scopeOptionOfContainer);
    const sprints = answer.sprints.map(scopeOptionOfContainer);
    const projects = answer.projects.map(scopeOptionOfContainer);
    for (const container of [...answer.boards, ...answer.sprints, ...answer.projects]) scopeById.set(container.id, container);
    if (opts.append) {
      const merge = (current: ProjectOption[], incoming: ProjectOption[]): ProjectOption[] => {
        const map = new Map(current.map((option) => [option.id, option]));
        for (const option of incoming) map.set(option.id, option);
        return [...map.values()];
      };
      scopeBoards = merge(scopeBoards, boards);
      scopeSprints = merge(scopeSprints, sprints);
      scopeProjects = merge(scopeProjects, projects);
    } else {
      scopeBoards = boards;
      scopeSprints = sprints;
      scopeProjects = projects;
    }
    hasMoreBoards = answer.hasMoreBoards;
    nextBoardStartAt = answer.nextBoardStartAt;
  } catch (error) {
    if (!opts.append) throw error;
    await host.toast({ kind: 'error', message: errorText(error) }).catch(() => {});
  } finally {
    if (seq === scopeSeq) {
      loadingMoreBoards = false;
      paintScopeSelect();
    }
  }
}

async function loadBoard(fresh = false): Promise<void> {
  if (!baseIssueUrl || selectedContainerId === '') return;
  const seq = ++loadSeq;
  loading = true;
  loadingMoreIssues = false;
  errorMessage = null;
  paintStatus();
  paintBoard();
  try {
    const queryJql = queryJqlForBoard();
    const data = normalizeBoardData(await api.board({
      issueUrl: baseIssueUrl,
      containerId: selectedContainerId,
      containerName: selectedContainer()?.name ?? selectedScopeLabel ?? scopeLabelFor(selectedContainerId),
      ...(queryJql !== '' ? { queryJql } : {}),
      ...(fresh ? { fresh: true } : {}),
    }));
    if (seq !== loadSeq) return;
    boardData = data;
    boardByKey = new Map(data.issues.map((issue) => [issue.identifier, issue]));
    cachedColumns = data.columns.map((column) => ({
      id: column.id,
      name: column.name,
      statusIds: [...column.statusIds],
      statusNames: [...column.statusNames],
      categories: [...column.categories],
    }));
    const columnsPayload = { scopeId: selectedContainerId, columns: cachedColumns };
    void persistSetting(BOARD_COLUMNS_KEY, JSON.stringify(columnsPayload));
    scopeProjectKey = data.scope.projectKey ?? dominantProjectKey(data.issues.map((issue) => issue.identifier)) ?? scopeProjectKey;
    if (scopeProjectKey) void persistSetting(BOARD_SCOPE_PROJECT_KEY, scopeProjectKey);
  } catch (error) {
    if (seq !== loadSeq) return;
    errorMessage = errorText(error);
  } finally {
    if (seq === loadSeq) {
      loading = false;
      updateSearchPreview();
      paintStatus();
      paintBoard();
    }
  }
}

async function loadMoreIssues(): Promise<void> {
  if (!baseIssueUrl || selectedContainerId === '' || !boardData) return;
  if (loading || loadingMoreIssues) return;
  const paging = pagingOfBoard(boardData);
  if (!paging || !paging.hasMore || paging.nextStartAt === null) return;
  const nextStartAt = paging.nextStartAt;
  const seq = ++loadSeq;
  loadingMoreIssues = true;
  errorMessage = null;
  paintStatus();
  paintBoardMore();
  try {
    const queryJql = queryJqlForBoard();
    const data = normalizeBoardData(await api.board({
      issueUrl: baseIssueUrl,
      containerId: selectedContainerId,
      containerName: selectedContainer()?.name ?? selectedScopeLabel ?? scopeLabelFor(selectedContainerId),
      ...(queryJql !== '' ? { queryJql } : {}),
      startAt: nextStartAt,
    }));
    if (seq !== loadSeq) return;
    const current = boardData;
    if (!current) return;
    const known = new Set(current.issues.map((issue) => issue.identifier));
    const appended = data.issues.filter((issue) => !known.has(issue.identifier));
    const mergedIssues = [...current.issues, ...appended];
    const mergedColumns = mergeBoardColumns(current.columns, data.columns);
    boardData = {
      ...current,
      columns: mergedColumns,
      issues: mergedIssues,
      paging: data.paging,
    };
    boardByKey = new Map(mergedIssues.map((issue) => [issue.identifier, issue]));
    cachedColumns = mergedColumns.map((column) => ({
      id: column.id,
      name: column.name,
      statusIds: [...column.statusIds],
      statusNames: [...column.statusNames],
      categories: [...column.categories],
    }));
    const columnsPayload = { scopeId: selectedContainerId, columns: cachedColumns };
    void persistSetting(BOARD_COLUMNS_KEY, JSON.stringify(columnsPayload));
    if (!scopeProjectKey && data.scope.projectKey) {
      scopeProjectKey = data.scope.projectKey;
      void persistSetting(BOARD_SCOPE_PROJECT_KEY, scopeProjectKey);
    }
    paintStatus();
    paintBoard();
  } catch (error) {
    if (seq !== loadSeq) return;
    errorMessage = errorText(error);
    paintStatus();
  } finally {
    if (seq === loadSeq) {
      loadingMoreIssues = false;
      paintBoardMore();
    }
  }
}

const persistSetting = async (key: string, value: string): Promise<void> => {
  try {
    await host.storage.set(key, value);
  } catch {
    // preferences are best-effort
  }
};

const hydrateRecentPeople = async (): Promise<void> => {
  try {
    recentPeople.splice(0, recentPeople.length, ...parseRecentPeople(await host.storage.get(recentPeopleKey(accountName))));
  } catch {
    recentPeople.splice(0, recentPeople.length);
  }
};

const persistRecentPeople = async (): Promise<void> => {
  try {
    await host.storage.set(recentPeopleKey(accountName), recentPeople);
  } catch {
    // preferences are best-effort
  }
};

const watchProjectSessions = async (projectId: string): Promise<void> => {
  if (projectId === '' || sessionUnsubs.has(projectId)) return;
  try {
    const unsubscribe = await host.onSessions(projectId, (snapshot) => {
      if (snapshot.state !== 'ready' && snapshot.sessions.length === 0) return;
      for (const session of snapshot.sessions) sessionsById.set(session.id, session);
      paintBoard();
    });
    sessionUnsubs.set(projectId, unsubscribe);
  } catch {
    // sessions are optional; the board still lists Jira issues
  }
};

const hydrateLinks = async (): Promise<void> => {
  try {
    const keys = (await host.storage.keys()).filter((entry) => entry.startsWith(LINK_PREFIX));
    const found = await Promise.all(keys.map(async (key) => parseAgentSessionLink(await host.storage.get(key))));
    for (const link of found) {
      if (!link) continue;
      links.set(issueLinkKey(link.url, link.identifier), link);
    }
  } catch {
    // storage is optional
  }
};

const hydrateWorkspace = async (): Promise<void> => {
  try {
    const snapshot = await host.listProjects();
    projects = snapshot.projects;
  } catch {
    projects = [];
  }
  try {
    const storedProject = await host.storage.get(BOARD_PROJECT_KEY);
    if (typeof storedProject === 'string' && projects.some((project) => project.id === storedProject)) {
      selectedProjectId = storedProject;
    } else if (projects.length > 0) {
      selectedProjectId = projects[0]!.id;
    }
  } catch {
    selectedProjectId = projects[0]?.id ?? '';
  }
  await hydrateLinks();
  await hydrateRecentPeople();
  const watchedProjects = new Set<string>();
  if (selectedProjectId !== '') watchedProjects.add(selectedProjectId);
  for (const link of links.values()) {
    if (link.projectId) watchedProjects.add(link.projectId);
  }
  for (const projectId of watchedProjects) void watchProjectSessions(projectId);
};

type StoredBoardSettings = {
  scope: string;
  scopeLabel: string;
  scopeProject: string;
  people: string;
  query: string;
};

const readStoredBoardSettings = async (): Promise<StoredBoardSettings> => {
  const stored: StoredBoardSettings = { scope: '', scopeLabel: '', scopeProject: '', people: '', query: '' };
  try {
    const [scopeValue, scopeLabelValue, scopeProjectValue, peopleValue, queryValue, columnsValue] = await Promise.all([
      host.storage.get(BOARD_SCOPE_KEY),
      host.storage.get(BOARD_SCOPE_LABEL_KEY),
      host.storage.get(BOARD_SCOPE_PROJECT_KEY),
      host.storage.get(BOARD_PEOPLE_KEY),
      host.storage.get(BOARD_QUERY_KEY),
      host.storage.get(BOARD_COLUMNS_KEY),
    ]);
    if (typeof scopeValue === 'string') stored.scope = scopeValue;
    if (typeof scopeLabelValue === 'string') stored.scopeLabel = scopeLabelValue;
    if (typeof scopeProjectValue === 'string') stored.scopeProject = scopeProjectValue;
    if (typeof peopleValue === 'string') stored.people = peopleValue;
    if (typeof queryValue === 'string') stored.query = queryValue.slice(0, 300);
    if (typeof columnsValue === 'string') {
      try {
        const parsed = JSON.parse(columnsValue) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const value = parsed as Record<string, unknown>;
          if (value.scopeId === stored.scope && Array.isArray(value.columns)) {
            cachedColumns = value.columns
              .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry))
              .filter((entry) => typeof entry.id === 'string' && typeof entry.name === 'string')
              .map((entry) => ({
                id: entry.id as string,
                name: entry.name as string,
                statusIds: Array.isArray(entry.statusIds) ? entry.statusIds.filter((item): item is string => typeof item === 'string') : [],
                statusNames: Array.isArray(entry.statusNames) ? entry.statusNames.filter((item): item is string => typeof item === 'string') : [],
                categories: Array.isArray(entry.categories) ? entry.categories.filter((item): item is string => typeof item === 'string') : [],
              }))
              .slice(0, 20);
          }
        }
      } catch {
        cachedColumns = [];
      }
    }
  } catch {
    // storage is optional
  }
  return stored;
};

const applyStoredBoardSettings = (stored: StoredBoardSettings): void => {
  peopleFilter = ['any', 'me', 'created', 'unassigned'].includes(stored.people) || stored.people.startsWith('user:')
    ? stored.people
    : 'any';
  query = stored.query;
  searchInput.value = query;
  updateSearchPreview();
  selectedContainerId = stored.scope;
  selectedScopeLabel = stored.scopeLabel || stored.scope;
  scopeProjectKey = stored.scope !== '' && stored.scopeProject !== '' ? stored.scopeProject : null;
};

const readCachedServer = async (): Promise<{ issueUrl: string; providerId: string } | null> => {
  try {
    const raw = await host.storage.get(BOARD_SERVER_KEY);
    if (typeof raw !== 'string') return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const value = parsed as Record<string, unknown>;
    if (typeof value.issueUrl !== 'string' || !/^https?:\/\//i.test(value.issueUrl)) return null;
    if (typeof value.providerId !== 'string' || value.providerId === '') return null;
    return { issueUrl: value.issueUrl, providerId: value.providerId };
  } catch {
    return null;
  }
};

const absorbTrackerProjects = (items: readonly GuestTrackerItemSummary[]): void => {
  for (const summary of items) {
    const keyMatch = /^([A-Z][A-Z0-9_]+)-\d+$/.exec(summary.identifier);
    const key = keyMatch?.[1] ?? null;
    if (!key || scopeProjects.some((option) => option.id === key)) continue;
    const name = summary.container?.kind === 'project' && summary.container.key === key && summary.container.name
      ? summary.container.name
      : key;
    const container: EditContainer = { id: key, key, name, kind: 'project' };
    scopeById.set(key, container);
    scopeProjects.push(scopeOptionOfContainer(container));
  }
};

const ensureCreateBox = (): void => {
  if (createBox) return;
  createBox = createCreateController({
    api,
    isConnected: () => connected,
    getIssueUrl: () => baseIssueUrl,
    getDefaultProject: () => {
      const container = selectedContainer();
      const fromContainer = container
        ? (container.kind === 'project' ? container.key : container.parent?.key ?? null)
        : null;
      if (fromContainer) return fromContainer;
      if (boardData) {
        const key = boardData.scope.projectKey ?? dominantProjectKey(boardData.issues.map((issue) => issue.identifier));
        if (key) return key;
      }
      const selectedProject = scopeProjects.find((option) => option.id === selectedContainerId);
      if (selectedProject) return selectedProject.id;
      return scopeProjects[0]?.id ?? null;
    },
    toast: (options) => host.toast(options),
    onCreated: async (result) => {
      await loadBoard(true);
      await openIssue(result.identifier);
    },
  });
};

const refreshBoardContext = async (): Promise<void> => {
  if (!baseIssueUrl) return;
  try {
    const [listResult, filterResult] = await Promise.all([
      host.tracker.list({ state: 'all', priority: 'all' }),
      api.filters(baseIssueUrl).catch(() => ({ filters: [] })),
    ]);
    if (listResult.connected) {
      connected = true;
      const first = listResult.items[0];
      if (first) {
        if (first.url !== baseIssueUrl || first.provider !== providerId) {
          baseIssueUrl = first.url;
          providerId = first.provider;
          void persistSetting(BOARD_SERVER_KEY, JSON.stringify({ issueUrl: baseIssueUrl, providerId }));
        }
        absorbTrackerProjects(listResult.items);
      }
    }
    favouriteFilters = filterResult.filters.map((filter) => ({ id: filter.id, name: filter.name }));
    await loadBoardScopes({ query: '', append: false }).catch(() => {});
    paintScopeSelect();
    paintPeopleSelect();
    void loadPeopleCatalog();
  } catch {
    // The cached board stays visible when background catalog refresh fails.
  }
};

const initializeBoard = async (): Promise<void> => {
  loading = true;
  paintBoard();
  try {
    const stored = await readStoredBoardSettings();
    applyStoredBoardSettings(stored);
    const cachedServer = await readCachedServer();
    if (cachedServer && stored.scope !== '') {
      baseIssueUrl = cachedServer.issueUrl;
      providerId = cachedServer.providerId;
      ensureCreateBox();
      paintScopeSelect();
      paintPeopleSelect();
      updateSearchPreview();
      await loadBoard();
      void refreshBoardContext();
      return;
    }
    const list = await host.tracker.list({ state: 'all', priority: 'all' });
    if (!list.connected) {
      connected = false;
      loading = false;
      errorMessage = 'Connect a Jira account in Settings → Integrations → Extension accounts to use the board.';
      paintStatus();
      paintBoard();
      return;
    }
    connected = true;
    const first = list.items[0];
    if (!first) {
      loading = false;
      errorMessage = 'Open an issue in the Jira panel once so the board knows your Jira server, then refresh.';
      paintStatus();
      paintBoard();
      return;
    }
    baseIssueUrl = first.url;
    providerId = first.provider;
    void persistSetting(BOARD_SERVER_KEY, JSON.stringify({ issueUrl: baseIssueUrl, providerId }));
    const filterAnswer = await api.filters(baseIssueUrl).catch(() => ({ filters: [] }));
    favouriteFilters = filterAnswer.filters.map((filter) => ({ id: filter.id, name: filter.name }));
    await loadBoardScopes({ query: '', append: false });
    absorbTrackerProjects(list.items);
    if (stored.scope !== '') {
      selectedContainerId = stored.scope;
      selectedScopeLabel = stored.scopeLabel || scopeLabelFor(stored.scope);
    } else {
      const preferred = scopeBoards[0] ?? scopeSprints[0] ?? scopeProjects[0] ?? { id: 'all', label: 'All issues' };
      selectedContainerId = preferred.id;
      selectedScopeLabel = preferred.label;
    }
    const initialContainer = selectedContainer();
    scopeProjectKey = initialContainer
      ? (initialContainer.kind === 'project' ? initialContainer.key : initialContainer.parent?.key ?? null)
      : (stored.scope === selectedContainerId && stored.scopeProject !== '' ? stored.scopeProject : null);
    if (scopeProjectKey) void persistSetting(BOARD_SCOPE_PROJECT_KEY, scopeProjectKey);
    void persistSetting(BOARD_SCOPE_KEY, selectedContainerId);
    void persistSetting(BOARD_SCOPE_LABEL_KEY, selectedScopeLabel);
    void persistSetting(BOARD_PEOPLE_KEY, peopleFilter);
    void persistSetting(BOARD_QUERY_KEY, query);
    updateSearchPreview();
    paintScopeSelect();
    paintPeopleSelect();
    void loadPeopleCatalog();
    ensureCreateBox();
    await loadBoard();
  } catch (error) {
    loading = false;
    errorMessage = errorText(error);
    paintStatus();
    paintBoard();
  }
};

searchInput.addEventListener('input', () => {
  query = searchInput.value;
  updateSearchPreview();
  void persistSetting(BOARD_QUERY_KEY, query);
  scheduleBoardReload();
});

searchInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  searchInput.blur();
});

const dispose = (): void => {
  for (const unsubscribe of sessionUnsubs.values()) {
    try { unsubscribe(); } catch { /* already closed */ }
  }
  sessionUnsubs.clear();
};

window.addEventListener('pagehide', () => {
  dispose();
  host.dispose();
});

host.onDirectory((directory) => { currentDirectory = directory; });
host.onReady((ctx) => {
  applyHostReady(ctx, document.documentElement);
  currentDirectory = ctx.directory;
  if (ready) return;
  ready = true;
  connected = ctx.connection.connected;
  accountName = ctx.connection.connected ? ctx.connection.account : null;
  void hydrateWorkspace().then(() => initializeBoard());
});

const focusBoardSearch = (event: KeyboardEvent): void => {
  event.preventDefault();
  searchInput.focus();
  searchInput.select();
};

installKeyboardRouter({
  isTypingTarget,
  onShortcut: (event) => {
    if (!isModShortcut(event, 'f')) return false;
    if (isTypingTarget(event.target) && event.target !== searchInput) return false;
    focusBoardSearch(event);
    return true;
  },
  onSlash: (event) => {
    focusBoardSearch(event);
    return true;
  },
  onEscape: (event) => {
    if (!selected) return false;
    event.preventDefault();
    closeDetail();
    return true;
  },
});

paintStatus();
paintBoard();
