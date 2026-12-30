// Jira rail panel: quick access to issues assigned to you or found by key /
// search beside the chat, mirroring OpenChamber's native tracker patterns with
// the SDK UI kit and host tokens. Reads through host.tracker so the credential
// never reaches the frame.

import {
  connectHost,
  type GuestProject,
  type GuestTrackerItem,
  type GuestTrackerItemSummary,
  type HostReadyContext,
  type JsonValue,
} from '@openchamber/sdk';
import {
  applyHostReady,
  mountButton,
  mountEmpty,
} from '@openchamber/sdk/ui';


import { branchHintFor, summarizeForChat } from '../background/helpers.ts';
import {
  appendCustomTextareaPrompt,
  buildAgentPrompt,
  createPreviewCache,
  fitPanelListCache,
  panelListCacheKey,
  panelListRequestKey,
  parsePanelListCache,
  parseRecentPeople,
  projectIdForDirectory,
  recentPeopleKey,
  rememberRecentPerson,
  type RecentPerson,
} from './model/index.ts';
import type { MentionPerson } from './ui/mention-chip.ts';
import { installPanelStyle } from './ui/styles.ts';
import { createPanelClient } from './client/api.ts';
import { createAttachmentController } from './features/attachments.ts';
import { createCommentsController } from './features/comments.ts';
import { createTransitionsController } from './features/transitions.ts';
import { createLinksController } from './features/links.ts';
import { createAgentStartController } from './features/agent-start.ts';
import { createCreateController } from './features/create.ts';
import { createDetailDisclosureController, renderIssueDetail } from './features/detail.ts';
import { createListController, LIST_KEYS } from './features/list.ts';
import { createSearchController } from './features/search.ts';
import { createFiltersController } from './features/filters.ts';
import {
  createEditingController,
} from './features/editing.ts';
import { openCommandPalette } from './features/palette.ts';
import { buildPaletteItems } from './features/commands.ts';
import { cycleFocus, installKeyboardRouter, isTypingTarget } from './ui/keyboard.ts';
import { el } from './ui/dom.ts';
import { filledIcon, LOADER_ICON } from './ui/button.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');

const api = createPanelClient(host);
const previewCache = createPreviewCache((id) => host.tracker.get(id), 60_000);
const detailDisclosure = createDetailDisclosureController();
const attachments = createAttachmentController(api, host, {
  onUploaded: async (item) => {
    previewCache.invalidate(item.identifier);
    await selectItem(item.identifier);
  },
});

let ready = false;
let connected = false;
let accountName: string | null = null;
let items: GuestTrackerItemSummary[] = [];
let cursor: string | null = null;
let hasMore = false;
let loading = true;
let cacheDisplay = false;
let loadedRequestKey: string | null = null;
let hydrated = false;
let selected: GuestTrackerItem | null = null;
let requestSeq = 0;
let knownIssueUrl: string | null = null;
let recentPeople: RecentPerson[] = [];
let projects: GuestProject[] = [];
let currentDirectory: string | null = null;

const chipOf = (item: GuestTrackerItemSummary) => ({
  providerId: item.provider,
  id: item.identifier,
  title: item.title,
  url: item.url,
  kind: 'issue' as const,
});
installPanelStyle();

const shell = el('div', 'oc-panel');
root.append(shell);

const statusCard = el('div', 'oc-status-card oc-hidden');
shell.append(statusCard);

const listPane = el('div', 'oc-list-pane');
shell.append(listPane);

const filters = el('div', 'oc-filters');
listPane.append(filters);

const filtersUi = createFiltersController({
  parent: filters,
  api,
  storage: host.storage,
  isConnected: () => connected,
  getAccountName: () => accountName,
  getIssueUrl: () => selected?.url ?? items[0]?.url ?? knownIssueUrl,
  getItems: () => items,
  getSearch: () => searchUi.getSearch(),
  setSearchValue: (value) => searchUi.setValue(value),
  clearSearch: () => searchUi.clear(),
  refreshPreview: () => searchUi.refreshPreview(),
  toast: (options) => host.toast(options),
  onReload: () => void reload(),
  onRefresh: () => {
    previewCache.clear();
    filtersUi.resetCatalogs();
    if (selected) {
      void selectItem(selected.identifier);
      return;
    }
    void reload();
  },
});

const createUi = createCreateController({
  api,
  isConnected: () => connected,
  getIssueUrl: () => selected?.url ?? items[0]?.url ?? knownIssueUrl,
  getDefaultProject: () => {
    const source = selected ?? items[0] ?? null;
    const key = source?.container?.key ?? null;
    return key && /^[A-Z][A-Z0-9_]+$/.test(key) ? key : null;
  },
  toast: (options) => host.toast(options),
  onCreated: async (result) => {
    previewCache.clear();
    await read(false);
    await selectItem(result.identifier);
  },
});
mountButton(filtersUi.quickActions, {
  label: 'New',
  variant: 'ghost',
  size: 'xs',
  onClick: () => createUi.open(),
});
const loadingSpinner = el('span', 'oc-panel-loading');
loadingSpinner.setAttribute('role', 'status');
loadingSpinner.setAttribute('aria-label', 'Refreshing issues');
loadingSpinner.append(filledIcon(LOADER_ICON, 'oc-panel-spinner-icon'));
filtersUi.quickActions.append(loadingSpinner);

const links = createLinksController({
  api,
  onSelect: (identifier) => void selectItem(identifier),
});

const searchUi = createSearchController({
  parent: filters,
  storage: host.storage,
  previewCache,
  getAccountName: () => accountName,
  isConnected: () => connected,
  getPeopleFilterUsername: () => filtersUi.getSelectedPersonUsername(),
  clearQuickSelection: () => filtersUi.clearQuickSelection(),
  onReload: () => void reload(),
  onSelect: (identifier) => void selectItem(identifier),
  onApplyJql: (jql) => filtersUi.applyPreviewFilters(jql),
  onViewChange: () => filtersUi.persistView(),
});

const errorLine = el('p', 'oc-error oc-hidden');
listPane.append(errorLine);

const listScroll = el('div', 'oc-list-scroll');
listPane.append(listScroll);
const listBox = el('div', 'oc-issue-list');
listBox.setAttribute('role', 'listbox');
listBox.setAttribute('aria-label', 'Jira issues');
listBox.tabIndex = 0;
listScroll.append(listBox);

const setListLoading = (active: boolean): void => {
  loadingSpinner.classList.toggle('oc-panel-spinner-idle', !active);
  loadingSpinner.setAttribute('aria-hidden', active ? 'false' : 'true');
  listBox.classList.toggle('oc-list-refreshing', active && items.length > 0 && !cacheDisplay);
  listBox.setAttribute('aria-busy', active ? 'true' : 'false');
};

const moreBox = el('div', 'oc-more oc-hidden');
listPane.append(moreBox);
const moreButton = mountButton(moreBox, {
  label: 'Show more',
  variant: 'outline',
  size: 'sm',
  disabled: true,
  onClick: () => void read(true),
});

const list = createListController({
  listBox,
  getItems: () => items,
  getSelected: () => selected,
  getLoading: () => loading,
  getHasMore: () => hasMore,
  onSelect: (identifier) => void selectItem(identifier),
  onMoreState: (showMore, isLoading) => {
    moreBox.classList.toggle('oc-hidden', !showMore);
    moreButton.update({ disabled: !showMore || isLoading, loading: isLoading });
  },
});

const paintList = (): void => {
  list.paint();
};

const detailPane = el('div', 'oc-detail-pane oc-hidden');
shell.append(detailPane);
const detailScroll = el('div', 'oc-detail-scroll');
detailPane.append(detailScroll);
detailScroll.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest('a');
  if (!(anchor instanceof HTMLAnchorElement) || !anchor.closest('.oc-md')) return;
  const href = anchor.getAttribute('href') ?? '';
  if (href === '' || href.startsWith('#')) return;
  event.preventDefault();
  void Promise.resolve(host.openUrl(href)).catch(() => {
    try {
      window.open(href, '_blank', 'noopener,noreferrer');
    } catch {
      // The host refused the URL and this frame cannot open windows.
    }
  });
});
const detailFooter = el('div', 'oc-detail-footer oc-hidden');
detailPane.append(detailFooter);

const hydrateRecentPeople = async (): Promise<void> => {
  try {
    recentPeople = parseRecentPeople(await host.storage.get(recentPeopleKey(accountName)));
  } catch {
    recentPeople = [];
  }
};

const persistRecentPeople = async (): Promise<void> => {
  try {
    await host.storage.set(recentPeopleKey(accountName), recentPeople);
  } catch {
    // storage is optional for this view
  }
};

const showError = (message: string | null): void => {
  errorLine.textContent = message ?? '';
  errorLine.classList.toggle('oc-hidden', message === null || message.trim() === '');
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const copyIssueLink = async (): Promise<void> => {
  if (!selected?.url) return;
  const url = selected.url;
  try {
    await host.writeClipboard(url);
    await host.toast({ kind: 'success', message: 'Copied issue link' });
    return;
  } catch {
    // fall through to navigator clipboard
  }
  try {
    await navigator.clipboard.writeText(url);
    await host.toast({ kind: 'success', message: 'Copied issue link' });
  } catch {
    await host.toast({ kind: 'error', message: 'Could not copy issue link' }).catch(() => {});
  }
};

const paintStatus = (): void => {
  if (connected) {
    statusCard.classList.add('oc-hidden');
    statusCard.replaceChildren();
    listPane.classList.remove('oc-hidden');
  } else {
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

const resolveMentionPerson = (username: string): MentionPerson => {
  const lower = username.toLowerCase();
  const catalogPerson = filtersUi.getPeopleCatalog().find((option) => option.id.toLowerCase() === `user:${lower}`);
  if (catalogPerson) return { username, name: catalogPerson.label, avatarUrl: null };
  const currentUser = editing.getCurrentUser();
  if (currentUser && currentUser.username.toLowerCase() === lower) {
    return { username, name: currentUser.name, avatarUrl: null };
  }
  const recentPerson = recentPeople.find((person) => person.username.toLowerCase() === lower);
  if (recentPerson) return { username, name: recentPerson.name, avatarUrl: null };
  return { username, name: username, avatarUrl: null };
};

const editing = createEditingController({
  api,
  isConnected: () => connected,
  getSelected: () => selected,
  getItems: () => items,
  getKnownIssueUrl: () => knownIssueUrl,
  detailScroll,
  loadPeopleCatalog: async () => {
    await filtersUi.loadPeopleCatalog();
  },
  getPeopleCatalog: () => filtersUi.getPeopleCatalog(),
  onPeopleFound: (incoming) => filtersUi.onPeopleFound(incoming),
  getPeopleProject: () => filtersUi.peopleProjectParam(),
  getRecentPeople: () => recentPeople,
  rememberPerson: (person) => {
    recentPeople = rememberRecentPerson(recentPeople, person);
    void persistRecentPeople();
  },
  toast: (options) => host.toast(options),
  onRepaint: () => paintDetail(),
  onUpdated: async (item) => {
    await read(false);
    await selectItem(item.identifier);
  },
  invalidatePreview: (identifier) => previewCache.invalidate(identifier),
});

const appendCommentsToComposer = async (
  item: GuestTrackerItem,
  entries: NonNullable<GuestTrackerItem['comments']>,
): Promise<void> => {
  const labeled = entries
    .map((comment) => {
      const author = comment.author?.name ?? 'Unknown';
      const body = (comment.body ?? '').trim();
      if (body === '') return '';
      return `**${author}** on ${item.identifier}:\n${body}`;
    })
    .filter((entry) => entry !== '');
  if (labeled.length === 0) return;
  const text = labeled.length === 1
    ? labeled[0]!
    : `**Comments on ${item.identifier}:**\n\n${labeled.join('\n\n')}`;
  try {
    await host.compose({ text, mode: 'append' });
    await host.toast({
      kind: 'success',
      message: labeled.length === 1 ? 'Added comment to the composer' : `Added ${labeled.length} comments to the composer`,
    });
  } catch {
    await host.toast({ kind: 'error', message: 'Could not insert comment' }).catch(() => {});
  }
};

const comments = createCommentsController({
  api,
  toast: (options) => host.toast(options),
  getIssueUrl: () => selected?.url ?? items[0]?.url ?? knownIssueUrl,
  getPeopleProject: () => filtersUi.peopleProjectParam(),
  getPeopleCatalog: () => filtersUi.getPeopleCatalog(),
  loadPeopleCatalog: async () => {
    await filtersUi.loadPeopleCatalog();
  },
  onPeopleFound: (incoming) => filtersUi.onPeopleFound(incoming),
  getCurrentUser: () => editing.getCurrentUser(),
  getRecentPeople: () => recentPeople,
  resolvePerson: (username) => resolveMentionPerson(username),
  onRepaint: () => paintDetail(),
  onPosted: async (item) => {
    previewCache.invalidate(item.identifier);
    attachments.invalidate(item.identifier);
    await selectItem(item.identifier);
  },
  attachCommentToChat: (comment, item) => appendCommentsToComposer(item, [comment]),
  attachAllCommentsToChat: (item) => appendCommentsToComposer(item, item.comments ?? []),
});

const transitions = createTransitionsController({
  api,
  isConnected: () => connected,
  toast: (options) => host.toast(options),
  onTransitioned: async (item, targetLabel) => {
    previewCache.invalidate(item.identifier);
    await host.toast({ kind: 'success', message: `Moved ${item.identifier} to ${targetLabel}` });
    await read(false);
    await selectItem(item.identifier);
  },
});

const paintDetail = (): void => {
  renderIssueDetail({
    selected,
    connected,
    editing,
    comments,
    transitions,
    attachments,
    links,
    disclosure: detailDisclosure,
    detailPane,
    listPane,
    detailScroll,
    detailFooter,
    resolveMentionPerson,
    openUrl: (url) => void host.openUrl(url),
    onBack: () => {
      selected = null;
      editing.resetEditState();
      paintDetail();
      paintList();
      if (connected) listPane.classList.remove('oc-hidden');
    },
    onSelect: (id) => void selectItem(id),
    onRefresh: (item) => {
      previewCache.invalidate(item.identifier);
      attachments.invalidate(item.identifier);
      editing.invalidateMeta(item.identifier);
      void selectItem(item.identifier);
    },
    onRepaint: () => paintDetail(),
    onCopyIssueLink: () => void copyIssueLink(),
    onCopyBranch: () => void copyBranch(),
    onStartWork: () => void startWork(),
    onLinkChat: linkSelectedToChat,
    onSummarize: () => void summarizeToChat(),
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

const promptIssueOf = (item: GuestTrackerItem) => {
  const typeField = item.fields?.find((field) => field.id === 'issue-type' || /^(?:issue\s+)?type$/i.test(field.label));
  const priority = item.priority && item.priority !== 'none'
    ? `${item.priority.charAt(0).toUpperCase()}${item.priority.slice(1)}`
    : null;
  return {
    identifier: item.identifier,
    title: item.title,
    url: item.url,
    issueType: typeField?.value ?? '',
    priority,
    assignee: item.assignee?.name ?? null,
    labels: (item.labels ?? []).map((label) => label.name),
    description: item.description ?? '',
    parent: item.parent ? { identifier: item.parent.identifier, title: item.parent.title } : null,
  };
};

const agentStart = createAgentStartController({
  host,
  getProjects: () => projects,
  getContextProjectId: () => projectIdForDirectory(projects, currentDirectory),
});

const startWork = (): void => {
  if (!connected || !selected) return;
  const item = selected;
  void agentStart.open({
    identifier: item.identifier,
    title: item.title,
    url: item.url,
    providerId: item.provider,
    branchHint: branchHintFor(item),
    prompt: async () => {
      const base = buildAgentPrompt(promptIssueOf(item));
      try {
        const meta = await api.meta(item);
        return appendCustomTextareaPrompt(base, meta.customFields);
      } catch {
        return base;
      }
    },
  });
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

const persistListCache = (
  requestKey: string,
  cacheItems: readonly GuestTrackerItemSummary[],
  nextCursor: string | null,
  nextHasMore: boolean,
): void => {
  const cache = fitPanelListCache({
    key: requestKey,
    items: [...cacheItems],
    cursor: nextCursor,
    hasMore: nextHasMore,
  });
  if (!cache) return;
  void host.storage.set(panelListCacheKey(accountName), cache as unknown as JsonValue).catch(() => {});
};

const hydrateListCache = async (): Promise<boolean> => {
  try {
    const parsed = parsePanelListCache(await host.storage.get(panelListCacheKey(accountName)));
    const requestKey = panelListRequestKey(filtersUi.listRequest(searchUi.getQuery()));
    if (!parsed || parsed.key !== requestKey) return false;
    items = parsed.items;
    cursor = parsed.cursor;
    hasMore = parsed.hasMore;
    loadedRequestKey = requestKey;
    cacheDisplay = true;
    if (items[0]?.url) knownIssueUrl = items[0].url;
    filtersUi.absorbProjectsFromItems();
    return true;
  } catch {
    return false;
  }
};

const read = async (append: boolean): Promise<void> => {
  if (append && loading) return;
  const request = filtersUi.listRequest(searchUi.getQuery());
  const requestKey = panelListRequestKey(request);
  const seq = ++requestSeq;
  loading = true;
  showError(null);
  if (!append && loadedRequestKey !== requestKey) cacheDisplay = false;
  setListLoading(true);
  paintList();
  try {
    const answer = await host.tracker.list({
      ...request,
      ...(append && cursor !== null ? { cursor } : {}),
      priority: 'all',
    });
    if (seq !== requestSeq) return;
    if (!answer.connected) {
      connected = false;
      items = [];
      cursor = null;
      hasMore = false;
      loadedRequestKey = null;
      cacheDisplay = false;
      paintStatus();
      paintList();
      return;
    }
    if (!append) items = [];
    const known = new Set(items.map((item) => item.id));
    items = [...items, ...answer.items.filter((item) => !known.has(item.id))];
    cursor = answer.cursor;
    hasMore = answer.hasMore;
    loadedRequestKey = requestKey;
    if (items[0]?.url) knownIssueUrl = items[0].url;
    filtersUi.absorbProjectsFromItems();
    void filtersUi.loadProjectCatalog();
    void filtersUi.loadPeopleCatalog();
    persistListCache(requestKey, items, cursor, hasMore);
  } catch (error) {
    if (seq !== requestSeq) return;
    if (!append && loadedRequestKey !== requestKey) {
      items = [];
      cursor = null;
      hasMore = false;
      loadedRequestKey = null;
    }
    cacheDisplay = false;
    showError(errorText(error));
  } finally {
    if (seq === requestSeq) {
      loading = false;
      cacheDisplay = false;
      setListLoading(false);
      paintList();
    }
  }
};

const reload = async (): Promise<void> => {
  searchUi.cancelReload();
  selected = null;
  editing.resetEditState();
  comments.reset();
  paintDetail();
  await read(false);
};

const selectItem = async (identifier: string): Promise<void> => {
  const previousId = selected?.identifier ?? null;
  paintList();
  try {
    const answer = await host.tracker.get(identifier);
    if (!answer.connected) {
      connected = false;
      selected = null;
      paintStatus();
    } else {
      selected = answer.item;
      if (selected?.url) knownIssueUrl = selected.url;
      if (selected && selected.identifier !== previousId) {
        editing.resetIssue();
        comments.reset();
      }
      if (!selected) {
        editing.resetEditState();
        showError(`Jira issue ${identifier} was not found or is not visible.`);
      }
    }
  } catch (error) {
    selected = null;
    editing.resetEditState();
    showError(errorText(error));
  }
  paintDetail();
  paintList();
};

let paletteClose: (() => void) | null = null;

const closeDetailPane = (): void => {
  selected = null;
  editing.resetEditState();
  comments.closeMentionMenu();
  paintDetail();
  paintList();
  if (connected) listPane.classList.remove('oc-hidden');
  listBox.focus();
};

const refreshIssues = (): void => {
  previewCache.clear();
  filtersUi.resetCatalogs();
  if (selected) {
    editing.invalidateMeta(selected.identifier);
    void selectItem(selected.identifier);
    return;
  }
  void reload();
};

const linkSelectedToChat = (): void => {
  if (!connected || !selected) return;
  void host.attach(chipOf(selected)).catch(() => {
    if (selected) void host.compose({ text: selected.url, mode: 'append' });
  });
};

const openPalette = (): void => {
  if (paletteClose) return;
  const paletteItems = buildPaletteItems({
    connected,
    quickActions: filtersUi.quickActions,
    detailScroll,
    selected,
    inlineMetaKey: editing.inlineMetaKey,
    inlineMeta: editing.inlineMeta,
    pencilEntries: [...editing.pencilEntries],
    currentFiltersActive: filtersUi.currentFiltersActive,
    currentViewIsAlreadySaved: filtersUi.currentViewIsAlreadySaved,
    refreshIssues,
    openCreate: () => createUi.open(),
    applyPreset: (id) => void filtersUi.applyPreset(id),
    clearAllFilters: filtersUi.clearAllFilters,
    openSaveFilter: filtersUi.openSaveFilter,
    copyIssueLink: () => void copyIssueLink(),
    copyBranch: () => void copyBranch(),
    startWork: () => void startWork(),
    linkToChat: linkSelectedToChat,
    summarizeToChat: () => void summarizeToChat(),
    closeDetailPane,
    openUrl: (url) => void host.openUrl(url),
  });
  paletteClose = openCommandPalette(paletteItems, () => {
    paletteClose = null;
  });
};

installKeyboardRouter({
  isTypingTarget,
  isIgnoredTarget: (target) => target instanceof Element && Boolean(target.closest('.oc-sdk-popup, .oc-palette, .oc-filters')),
  onShortcut: (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (!mod || !event.shiftKey) return false;
    if (!selected || detailPane.classList.contains('oc-hidden')) return false;
    const key = event.key.toLowerCase();
    if (key === 'o') {
      if (!connected || !selected.url) return false;
      event.preventDefault();
      void host.openUrl(selected.url);
      return true;
    }
    if (key === 'c') {
      event.preventDefault();
      void copyBranch();
      return true;
    }
    if (key === 's') {
      if (!connected) return false;
      event.preventDefault();
      void startWork();
      return true;
    }
    return false;
  },
  onSlash: (event) => {
    event.preventDefault();
    openPalette();
    return true;
  },
  onEscape: (event) => {
    if (!selected) return false;
    event.preventDefault();
    closeDetailPane();
    return true;
  },
  onListKey: (event) => {
    if (selected || items.length === 0 || event.target === listBox || !LIST_KEYS.has(event.key)) return false;
    if (event.key === 'Enter') {
      event.preventDefault();
      list.openActive();
      return true;
    }
    if (list.moveActive(event.key)) {
      event.preventDefault();
      return true;
    }
    return false;
  },
  onTab: (event) => {
    if (!selected || detailPane.classList.contains('oc-hidden')) return false;
    return cycleFocus(event, detailPane);
  },
});

host.onDirectory((directory) => { currentDirectory = directory; });
host.onReady((context: HostReadyContext) => {
  ready = true;
  applyHostReady(context, document.documentElement);
  currentDirectory = context.directory;
  connected = context.connection.connected;
  accountName = context.connection.connected ? context.connection.account : null;
  void host.listProjects().then((snapshot) => { projects = snapshot.projects; }).catch(() => {});
  paintStatus();
  void host.tracker.filters().then((answer) => {
    filtersUi.setStateOptions(answer.stateFilters);
  }).catch(() => {});
  void (async () => {
    await Promise.all([
      filtersUi.restoreLastView(),
      searchUi.hydrateRecent(),
      filtersUi.hydrateSavedFilters(),
      hydrateRecentPeople(),
    ]);
    filtersUi.validateSavedFilterSelection();
    await hydrateListCache();
    hydrated = true;
    paintList();
    await read(false);
  })();
});

window.addEventListener('pagehide', () => {
  void filtersUi.flushLastView();
  attachments.dispose();
}, { once: true });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void filtersUi.flushLastView();
});

host.onConnection((connection) => {
  connected = connection.connected;
  accountName = connection.connected ? connection.account : null;
  paintStatus();
  searchUi.syncConnection();
  void searchUi.hydrateRecent();
  void filtersUi.hydrateSavedFilters();
  void hydrateRecentPeople();
  if (!connection.connected) {
    filtersUi.closeSaveFilter();
    items = [];
    cursor = null;
    hasMore = false;
    loadedRequestKey = null;
    cacheDisplay = false;
    selected = null;
    paintList();
    paintDetail();
    return;
  }
  if (ready && hydrated) void reload();
});

paintList();
setListLoading(true);
