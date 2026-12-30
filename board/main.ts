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
  type JsonValue,
} from '@openchamber/sdk';
import { applyHostReady, mountButton } from '@openchamber/sdk/ui';

import { branchHintFor, summarizeForChat } from '../background/helpers.ts';
import type { EditBoardColumn, EditBoardData, EditBoardIssue, EditContainer } from '../src/shared/edit-contract.ts';
import { createPanelClient } from '../panel/client/api.ts';
import { ageOf, createPreviewCache, type PersonOption, type RecentPerson } from '../panel/model/index.ts';
import { el } from '../panel/ui/dom.ts';
import { installPanelStyle } from '../panel/ui/styles.ts';
import type { MentionPerson } from '../panel/ui/mention-chip.ts';
import { createAttachmentController } from '../panel/features/attachments.ts';
import { createCommentsController } from '../panel/features/comments.ts';
import { createCreateController } from '../panel/features/create.ts';
import { createDetailDisclosureController, renderIssueDetail } from '../panel/features/detail.ts';
import { createEditingController } from '../panel/features/editing.ts';
import { createLinksController } from '../panel/features/links.ts';
import { createTransitionsController } from '../panel/features/transitions.ts';
import {
  buildAgentPrompt,
  columnOfIssue,
  agentStateOf,
  issueLinkKey,
  issueMatchesQuery,
  transitionForColumn,
} from './model.ts';
import { installBoardStyle } from './styles.ts';

type BoardLink = {
  identifier: string;
  url: string;
  sessionId: string;
  projectId: string | null;
  directory: string | null;
  startedAt: number;
};

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');

const BOARD_SCOPE_KEY = 'jira-board-scope';
const BOARD_PROJECT_KEY = 'jira-board-agent-project';
const LINK_PREFIX = 'jira-board-link:';

const api = createPanelClient(host);
installPanelStyle();
installBoardStyle();

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

let connected = false;
let ready = false;
let baseIssueUrl: string | null = null;
let providerId = 'jira-datacenter';
let containers: EditContainer[] = [];
let selectedContainerId = '';
let boardData: EditBoardData | null = null;
let boardByKey = new Map<string, EditBoardIssue>();
let loading = false;
let loadSeq = 0;
let query = '';
let statusMessage: string | null = null;
let errorMessage: string | null = null;
let projects: GuestProject[] = [];
let selectedProjectId = '';
const sessionsById = new Map<string, GuestSessionRecord>();
const links = new Map<string, BoardLink>();
const starting = new Set<string>();
const sessionUnsubs = new Map<string, () => void>();
const recentPeople: RecentPerson[] = [];
const peopleCatalog: PersonOption[] = [];
let dragKey: string | null = null;
let selected: GuestTrackerItem | null = null;
let selectedIdentifier: string | null = null;

const shell = el('div', 'board-shell');
root.append(shell);

const toolbar = el('header', 'board-toolbar');
shell.append(toolbar);
const heading = el('h1', 'board-heading', 'Jira Board');
toolbar.append(heading);

const scopeLabel = el('label', undefined, 'Board');
const scopeSelect = document.createElement('select');
scopeSelect.setAttribute('aria-label', 'Jira board scope');
scopeLabel.append(scopeSelect);
toolbar.append(scopeLabel);

const projectLabel = el('label', undefined, 'Agent project');
const projectSelect = document.createElement('select');
projectSelect.setAttribute('aria-label', 'OpenChamber project for agent sessions');
projectLabel.append(projectSelect);
toolbar.append(projectLabel);

const searchInput = document.createElement('input');
searchInput.className = 'board-search';
searchInput.placeholder = 'Filter cards…';
searchInput.setAttribute('aria-label', 'Filter board cards');
toolbar.append(searchInput);

const spacer = el('div', 'board-toolbar-spacer');
toolbar.append(spacer);

const refreshBox = el('div');
const newBox = el('div');
refreshBox.className = 'board-toolbar-action';
newBox.className = 'board-toolbar-action';
toolbar.append(refreshBox, newBox);

let createBox: ReturnType<typeof createCreateController> | null = null;
mountButton(refreshBox, {
  label: 'Refresh',
  variant: 'outline',
  size: 'xs',
  onClick: () => void loadBoard(),
});
mountButton(newBox, {
  label: 'New issue',
  size: 'xs',
  onClick: () => createBox?.open(),
});

const statusLine = el('div', 'board-status');
shell.append(statusLine);

const body = el('div', 'board-body');
shell.append(body);
const boardScroll = el('div', 'board-scroll');
body.append(boardScroll);
const boardColumns = el('div', 'board-columns');
boardScroll.append(boardColumns);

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

const paintStatus = (): void => {
  const message = errorMessage ?? statusMessage ?? '';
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
    await loadBoard();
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
    recentPeople.push(person);
    if (recentPeople.length > 8) recentPeople.shift();
  },
  toast: (options) => host.toast(options),
  onRepaint: () => paintDetail(),
  onUpdated: async (item) => {
    await loadBoard();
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
    await loadBoard();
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
    await loadBoard();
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

const linkForIssue = (issue: Pick<EditBoardIssue, 'identifier' | 'url'>): BoardLink | undefined =>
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
        await loadBoard();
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
      if (selected) void startAgentFor(selected.identifier);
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

async function startAgentFor(identifier: string): Promise<void> {
  if (starting.has(identifier)) return;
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
  starting.add(identifier);
  paintBoard();
  try {
    const started = await host.startSession({
      providerId: selectedIssue?.provider ?? providerId,
      id: promptIssue.identifier,
      title: promptIssue.title,
      url: promptIssue.url,
      kind: 'issue',
      text: buildAgentPrompt(promptIssue),
      ...(selectedProjectId !== '' ? { projectId: selectedProjectId } : {}),
      worktree: { kind: 'new', name: branchHintFor(promptIssue) },
      navigation: 'preserve',
    });
    if (started.sessionId === null) {
      throw new Error(`Worktree ${started.directory} was created, but the session could not start (${started.failure}).`);
    }
    const link: BoardLink = {
      identifier: promptIssue.identifier,
      url: promptIssue.url,
      sessionId: started.sessionId,
      projectId: selectedProjectId === '' ? null : selectedProjectId,
      directory: started.directory ?? null,
      startedAt: Date.now(),
    };
    links.set(issueLinkKey(promptIssue.url, promptIssue.identifier), link);
    await host.storage.set(issueLinkKey(promptIssue.url, promptIssue.identifier), link as unknown as JsonValue).catch(() => {});
    if (!sessionUnsubs.has(selectedProjectId) && selectedProjectId !== '') void watchProjectSessions(selectedProjectId);
    await host.toast({
      kind: started.sent === 'sent' ? 'success' : 'info',
      message: started.sent === 'sent'
        ? `Started ${branchHintFor(promptIssue)}`
        : `Session started, but the Jira context was not sent (${started.sent}).`,
    });
  } catch (error) {
    await host.toast({ kind: 'error', message: errorText(error) });
  } finally {
    starting.delete(identifier);
    paintBoard();
  }
}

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
    await loadBoard();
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
  const action = el('button', 'board-card-action', link ? 'Open chat' : busy ? 'Starting…' : 'Agent') as HTMLButtonElement;
  action.type = 'button';
  action.title = link ? `Open session for ${issue.identifier}` : `Start an agent session for ${issue.identifier}`;
  action.disabled = busy;
  action.addEventListener('click', (event) => {
    event.stopPropagation();
    if (link) {
      void host.openSession(link.sessionId).catch((error) => host.toast({ kind: 'error', message: errorText(error) }));
      return;
    }
    void startAgentFor(issue.identifier);
  });
  foot.append(action);
  card.append(foot);
  return card;
};

const paintBoard = (): void => {
  boardColumns.replaceChildren();
  if (loading && !boardData) {
    boardColumns.append(el('div', 'board-spinner', 'Reading Jira board…'));
    return;
  }
  if (!boardData) {
    const empty = el('div', 'board-empty');
    empty.append(el('p', undefined, errorMessage ?? 'Choose a Jira board, sprint or project to load.'));
    boardColumns.append(empty);
    return;
  }
  const visible = boardData.issues.filter((issue) => issueMatchesQuery(issue, query));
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

const selectedContainer = (): EditContainer | undefined => containers.find((container) => container.id === selectedContainerId);

async function loadBoard(): Promise<void> {
  const container = selectedContainer();
  if (!baseIssueUrl || !container) return;
  const seq = ++loadSeq;
  loading = true;
  errorMessage = null;
  statusMessage = boardData ? 'Refreshing board…' : 'Reading Jira board…';
  paintStatus();
  paintBoard();
  try {
    const data = await api.board({ issueUrl: baseIssueUrl, containerId: container.id, containerName: container.name });
    if (seq !== loadSeq) return;
    boardData = data;
    boardByKey = new Map(data.issues.map((issue) => [issue.identifier, issue]));
    statusMessage = null;
  } catch (error) {
    if (seq !== loadSeq) return;
    errorMessage = errorText(error);
    statusMessage = null;
  } finally {
    if (seq === loadSeq) {
      loading = false;
      paintStatus();
      paintBoard();
    }
  }
}

const paintScopeSelect = (): void => {
  scopeSelect.replaceChildren();
  for (const container of containers) {
    const option = document.createElement('option');
    option.value = container.id;
    const kind = container.kind === 'board' ? 'Board' : container.kind === 'sprint' ? 'Sprint' : 'Project';
    option.textContent = `${kind} · ${container.name}`;
    if (container.id === selectedContainerId) option.selected = true;
    scopeSelect.append(option);
  }
  scopeSelect.disabled = containers.length === 0;
};

const paintProjectSelect = (): void => {
  projectSelect.replaceChildren();
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'Current workspace';
  projectSelect.append(none);
  for (const project of projects) {
    const option = document.createElement('option');
    option.value = project.id;
    option.textContent = project.name;
    if (project.id === selectedProjectId) option.selected = true;
    projectSelect.append(option);
  }
  projectSelect.disabled = projects.length === 0;
};

const persistSetting = async (key: string, value: string): Promise<void> => {
  try {
    await host.storage.set(key, value);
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
    const keys = await host.storage.keys();
    for (const key of keys.filter((entry) => entry.startsWith(LINK_PREFIX)).slice(0, 500)) {
      const raw = await host.storage.get(key);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const value = raw as Record<string, unknown>;
      if (typeof value.identifier !== 'string' || typeof value.url !== 'string' || typeof value.sessionId !== 'string') continue;
      const link: BoardLink = {
        identifier: value.identifier,
        url: value.url,
        sessionId: value.sessionId,
        projectId: typeof value.projectId === 'string' ? value.projectId : null,
        directory: typeof value.directory === 'string' ? value.directory : null,
        startedAt: typeof value.startedAt === 'number' ? value.startedAt : Date.now(),
      };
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
  paintProjectSelect();
  for (const project of projects.slice(0, 20)) void watchProjectSessions(project.id);
  await hydrateLinks();
};

const initializeBoard = async (): Promise<void> => {
  statusMessage = 'Connecting to Jira…';
  paintStatus();
  try {
    const list = await host.tracker.list({ state: 'all', priority: 'all' });
    if (!list.connected) {
      connected = false;
      errorMessage = 'Connect a Jira account in Settings → Integrations → Extension accounts to use the board.';
      statusMessage = null;
      paintStatus();
      paintBoard();
      return;
    }
    connected = true;
    const first = list.items[0];
    if (!first) {
      errorMessage = 'Open an issue in the Jira panel once so the board knows your Jira server, then refresh.';
      statusMessage = null;
      paintStatus();
      paintBoard();
      return;
    }
    baseIssueUrl = first.url;
    providerId = first.provider;
    const containerAnswer = await api.containers(baseIssueUrl);
    containers = containerAnswer.containers;
    let storedScope = '';
    try {
      const raw = await host.storage.get(BOARD_SCOPE_KEY);
      if (typeof raw === 'string') storedScope = raw;
    } catch {
      storedScope = '';
    }
    const preferred = containers.find((container) => container.kind === 'board')
      ?? containers.find((container) => container.kind === 'sprint')
      ?? containers.find((container) => container.kind === 'project')
      ?? containers[0];
    selectedContainerId = containers.some((container) => container.id === storedScope) ? storedScope : preferred?.id ?? '';
    paintScopeSelect();
    createBox = createCreateController({
      api,
      isConnected: () => connected,
      getIssueUrl: () => baseIssueUrl,
      getDefaultProject: () => {
        const container = selectedContainer();
        if (!container) return null;
        return container.kind === 'project' ? container.key : container.parent?.key ?? null;
      },
      toast: (options) => host.toast(options),
      onCreated: async (result) => {
        await loadBoard();
        await openIssue(result.identifier);
      },
    });
    await loadBoard();
  } catch (error) {
    errorMessage = errorText(error);
    statusMessage = null;
    paintStatus();
    paintBoard();
  }
};

scopeSelect.addEventListener('change', () => {
  selectedContainerId = scopeSelect.value;
  void persistSetting(BOARD_SCOPE_KEY, selectedContainerId);
  boardData = null;
  boardByKey.clear();
  closeDetail();
  void loadBoard();
});

projectSelect.addEventListener('change', () => {
  selectedProjectId = projectSelect.value;
  void persistSetting(BOARD_PROJECT_KEY, selectedProjectId);
  if (selectedProjectId !== '') void watchProjectSessions(selectedProjectId);
});

searchInput.addEventListener('input', () => {
  query = searchInput.value;
  paintBoard();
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

host.onReady((ctx) => {
  applyHostReady(ctx, document.documentElement);
  if (ready) return;
  ready = true;
  connected = ctx.connection.connected;
  void hydrateWorkspace().then(() => initializeBoard());
});

paintStatus();
paintBoard();
