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
  mountButton,
  mountEmpty,
  mountSearchField,
  mountSelect,
  mountSpinner,
  mountTextField,
} from '@openchamber/sdk/ui';

import { branchHintFor, detectKeys, summarizeForChat } from '../background/helpers.ts';
import {
  createPreviewCache,
  dedupeRecent,
  ageOf,
  applyCommentMentions,
  childrenProgress,
  insertMentionToken,
  mentionQueryAtCaret,
  commentsCountLabel,
  detailMetaRows,
  filterPaletteItems,
  groupSelectOptions,
  hasActivePanelFilters,
  issueKeyFromInput,
  isProjectScope,
  formatBytes,
  isImageMime,
  MAX_SAVED_FILTERS,
  mergePersonOptions,
  mergeProjectOptions,
  parseRecentPeople,
  nextFocusedIndex,
  parseSavedQuickFilters,
  personOptionsFrom,
  presetMatchesSnapshot,
  quickFilterMatchesSnapshot,
  projectOptionsFrom,
  scopeOptionsFrom,
  recentPeopleKey,
  removeSavedQuickFilter,
  rememberRecentPerson,
  savedFiltersKey,
  upsertSavedQuickFilter,
  type PersonOption,
  type ProjectOption,
  type RecentPerson,
  type SavedQuickFilter,
  type SavedQuickFilterPerson,
  stateLook,
  PEOPLE_OPTIONS,
  PRESET_DEFS,
  presetToFilters,
  recentKey,
  shouldStoreRecent,
  stateOptionsOf,
} from './view.ts';
import { previewJql } from './jql-assist.ts';
import { openChoicePopover, type ChoiceOption } from './choice-popover.ts';
import { openMentionPopup, type MentionOption, type MentionPopupHandle } from './mention-popup.ts';
import { decorateMentionLinks, type MentionPerson } from './mention-chip.ts';
import { mountGroupedSelect, type GroupedSelectOption } from './select.ts';
import { renderMarkdown } from './markdown.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');

const previewCache = createPreviewCache((id) => host.tracker.get(id), 60_000);

let ready = false;
let connected = false;
let accountName: string | null = null;
let stateFilter = 'open';
let peopleFilter = 'me';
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
let projectFilter: string | null = null;
let projectCatalog: ProjectOption[] = [];
let projectServiceTried = false;
let peopleCatalog: PersonOption[] = [];
let peopleServiceTried = false;
let knownIssueUrl: string | null = null;
let activePreset: string | null = PRESET_DEFS[0]?.id ?? null;
let savedFilters: SavedQuickFilter[] = [];
let activeSavedFilter: string | null = null;
let saveFilterOpen = false;
let saveFilterName = '';
let savedFilterSeq = 0;
let recentPeople: RecentPerson[] = [];
let currentUser: { username: string; name: string } | null = null;
let currentUserKey: string | null = null;
let attachmentSeq = 0;
let attachmentObjectUrls: string[] = [];
let lightboxCleanup: (() => void) | null = null;

type AttachmentInfo = { id: string; filename: string; mime: string; size: number; url: string };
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
type InlineField = 'summary' | 'description' | 'priority' | 'dueDate' | 'storyPoints';
type PopoverField = 'assignee' | 'labels' | 'components' | 'fixVersions';
type EditableField = InlineField | PopoverField;
type InlineEdit = { field: InlineField; value: string; meta: EditMeta };
let inlineEdit: InlineEdit | null = null;
let inlineSaving = false;
let inlineError: string | null = null;
let inlineMetaKey: string | null = null;
let inlineMeta: EditMeta | null = null;
let pencilEntries: Array<{ field: EditableField; button: HTMLButtonElement }> = [];
const metaRequests = new Map<string, Promise<EditMeta | null>>();
const metaFailed = new Set<string>();
let commentDraft = '';
const commentMentions = new Map<string, string>();
let commentPosting = false;
let commentError: string | null = null;
let mentionState: { start: number; query: string; options: MentionOption[]; active: number } | null = null;
let mentionPopup: MentionPopupHandle | null = null;
let mentionSeq = 0;
let mentionTimer: ReturnType<typeof setTimeout> | null = null;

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

const SVG_NS = 'http://www.w3.org/2000/svg';
type SvgShape = { tag: string; attrs: Record<string, string> };

const svgNode = (shapes: SvgShape[], className?: string): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  if (className) svg.setAttribute('class', className);
  for (const shape of shapes) {
    const node = document.createElementNS(SVG_NS, shape.tag);
    for (const [name, value] of Object.entries(shape.attrs)) node.setAttribute(name, value);
    svg.append(node);
  }
  return svg;
};

const stateGlyphSvg = (category: string | null | undefined, className?: string): SVGSVGElement => {
  const look = stateLook(category);
  const shapes: SvgShape[] = [];
  if (look.icon === 'circle') {
    shapes.push({ tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } });
  } else if (look.icon === 'progress') {
    shapes.push(
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
      { tag: 'path', attrs: { d: 'M12 3a9 9 0 0 1 0 18z', fill: 'currentColor', stroke: 'none' } },
    );
  } else if (look.icon === 'check') {
    shapes.push(
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
      { tag: 'polyline', attrs: { points: '8 12.5 11 15.5 16 9' } },
    );
  } else {
    shapes.push(
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
      { tag: 'line', attrs: { x1: '9', y1: '9', x2: '15', y2: '15' } },
      { tag: 'line', attrs: { x1: '15', y1: '9', x2: '9', y2: '15' } },
    );
  }
  const svg = svgNode(shapes, className);
  svg.style.color = look.color;
  return svg;
};

const statePill = (category: string | null | undefined, name: string): HTMLElement => {
  const look = stateLook(category);
  const pill = el('span', 'oc-state-pill');
  pill.style.setProperty('--oc-state-color', look.color);
  pill.append(stateGlyphSvg(category), el('span', 'oc-state-pill-label', name));
  return pill;
};

const avatarFallback = (name: string, className?: string): HTMLElement => el(
  'span',
  className ? `oc-avatar-fallback ${className}` : 'oc-avatar-fallback',
  name.trim().slice(0, 1).toUpperCase() || '?',
);

const avatarNode = (name: string, avatarUrl: string | null, className?: string): HTMLElement => {
  if (!avatarUrl) return avatarFallback(name, className);
  const image = document.createElement('img');
  image.className = className ? `oc-avatar ${className}` : 'oc-avatar';
  image.src = avatarUrl;
  image.alt = '';
  image.loading = 'lazy';
  image.addEventListener('error', () => image.replaceWith(avatarFallback(name, className)), { once: true });
  return image;
};

const personNode = (name: string, avatarUrl: string | null): HTMLElement => {
  const wrap = el('span', 'oc-person');
  wrap.append(avatarNode(name, avatarUrl), el('span', 'oc-person-name', name));
  return wrap;
};

const relatedButton = (issue: GuestTrackerItemSummary, onOpen: (identifier: string) => void): HTMLButtonElement => {
  const button = el('button', 'oc-related-btn') as HTMLButtonElement;
  button.type = 'button';
  button.title = issue.title;
  button.append(
    stateGlyphSvg(issue.state?.category),
    el('span', 'oc-related-key', issue.identifier),
    el('span', 'oc-related-title', issue.title),
  );
  if (issue.assignee?.name) button.append(el('span', 'oc-related-assignee', issue.assignee.name));
  button.addEventListener('click', () => onOpen(issue.identifier));
  return button;
};

const iconButton = (
  root: HTMLElement,
  label: string,
  shapes: SvgShape[],
  onClick: () => void,
): HTMLButtonElement => {
  const button = el('button', 'oc-icon-btn') as HTMLButtonElement;
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(svgNode(shapes));
  button.addEventListener('click', onClick);
  root.append(button);
  return button;
};

const COPY_ICON: SvgShape[] = [
  { tag: 'rect', attrs: { x: '9', y: '9', width: '11', height: '11', rx: '2' } },
  { tag: 'path', attrs: { d: 'M5 15V5a1 1 0 0 1 1-1h10' } },
];

const EXTERNAL_ICON: SvgShape[] = [
  { tag: 'path', attrs: { d: 'M14 4h6v6' } },
  { tag: 'path', attrs: { d: 'M20 4l-9 9' } },
  { tag: 'path', attrs: { d: 'M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6' } },
];

const REFRESH_ICON: SvgShape[] = [
  { tag: 'path', attrs: { d: 'M20 11a8 8 0 0 0-14.6-3' } },
  { tag: 'path', attrs: { d: 'M4 5v4h4' } },
  { tag: 'path', attrs: { d: 'M4 13a8 8 0 0 0 14.6 3' } },
  { tag: 'path', attrs: { d: 'M20 19v-4h-4' } },
];

const PENCIL_ICON: SvgShape[] = [
  { tag: 'path', attrs: { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4z' } },
  { tag: 'path', attrs: { d: 'M14 5l5 5' } },
];

const CHEVRON_DOWN_ICON: SvgShape[] = [
  { tag: 'path', attrs: { d: 'M6 9l6 6 6-6' } },
];

const style = document.createElement('style');
style.textContent = `
  :root { color-scheme: light dark; }
  html, body { height: 100%; }
  html { background: var(--oc-bg); color: var(--oc-fg); font-family: var(--oc-font); font-size: 13px; line-height: 1.4; }
  body { margin: 0; background: var(--oc-bg); color: var(--oc-fg); }
  * { box-sizing: border-box; }
  #root { height: 100%; }
  .oc-panel { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--oc-bg); color: var(--oc-fg); }
  .oc-status-card { padding: 12px; }
  .oc-list-pane { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
  .oc-filters { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 8px; }
  .oc-filter-row { display: flex; flex-wrap: nowrap; align-items: center; gap: 6px; }
  .oc-filter-row .oc-sdk-select { flex: 1 1 0; min-width: 0; position: relative; }
  .oc-filter-row .oc-sdk-select:first-child { flex: 1.3 1 0; }
  .oc-filter-row .oc-sdk-field-label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .oc-filter-row .oc-sdk-select .oc-sdk-trigger { width: 100%; height: 28px; padding: 0 8px; justify-content: space-between; font-size: 12px; }
  .oc-quick-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: -3px; }
  .oc-filter-heading { font-size: 11px; font-weight: 600; color: var(--oc-muted); }
  .oc-quick-actions { display: flex; align-items: center; gap: 2px; margin-inline-end: -4px; }
  .oc-quick-actions .oc-sdk-btn[data-size="xs"] { height: 22px; padding-inline: 6px; font-size: 11px; color: var(--oc-muted); }
  .oc-quick-actions .oc-sdk-btn[data-size="xs"]:hover { color: var(--oc-fg); }
  .oc-quick-actions .oc-icon-btn { width: 22px; height: 22px; margin: 0; }
  .oc-presets { display: flex; flex-wrap: wrap; gap: 2px; align-items: center; width: 100%; min-width: 0; padding: 2px; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) - 2px); background: var(--oc-muted-surface); }
  .oc-presets .oc-sdk-btn[data-size="xs"] { height: 22px; padding-inline: 7px; border-radius: calc(var(--oc-radius) - 4px); flex: 0 0 auto; }
  .oc-presets .oc-sdk-btn[data-variant="secondary"] { background: var(--oc-bg); color: var(--oc-fg); box-shadow: 0 1px 2px rgb(0 0 0 / 0.14), inset 0 0 0 1px var(--oc-border); }
  .oc-presets .oc-sdk-btn[data-variant="ghost"]:hover { background: color-mix(in srgb, var(--oc-fg) 7%, transparent); color: var(--oc-fg); }
  .oc-preset-sep { width: 1px; height: 16px; margin: 0 3px; background: var(--oc-border); flex: none; align-self: center; }
  .oc-saved-presets { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 2px; min-width: 0; }
  .oc-saved-pill { display: inline-flex; align-items: center; border-radius: calc(var(--oc-radius) - 4px); }
  .oc-saved-pill[data-active="true"] { background: var(--oc-bg); box-shadow: 0 1px 2px rgb(0 0 0 / 0.14), inset 0 0 0 1px var(--oc-border); }
  .oc-saved-pill .oc-sdk-btn[data-size="xs"] { height: 22px; padding-inline: 7px 3px; flex: 0 0 auto; }
  .oc-saved-pill[data-active="true"] .oc-sdk-btn[data-variant="secondary"] { background: transparent; box-shadow: none; }
  .oc-saved-remove { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 22px; border: 0; padding: 0; background: transparent; color: var(--oc-muted); font-size: 13px; line-height: 1; cursor: pointer; border-radius: calc(var(--oc-radius) - 4px); }
  .oc-saved-remove:hover, .oc-saved-remove:focus-visible { color: var(--oc-fg); background: color-mix(in srgb, var(--oc-fg) 9%, transparent); outline: none; }
  .oc-save-filter { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--oc-border); border-radius: var(--oc-radius); background: var(--oc-muted-surface); }
  .oc-save-filter .oc-sdk-field-note { font-size: 11px; color: var(--oc-muted); }
  .oc-save-filter .oc-sdk-input { height: 30px; font-size: 12px; }
  .oc-save-error { color: var(--oc-error-text); font-size: 11px; }
  .oc-save-actions { display: flex; gap: 6px; }
  .oc-sdk-popup .oc-sdk-option:disabled { min-height: 22px; padding: 7px 8px 3px; opacity: 1; pointer-events: none; cursor: default; font-size: 10px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--oc-muted); }
  .oc-sdk-popup .oc-sdk-option:disabled:hover, .oc-sdk-popup .oc-sdk-option:disabled[data-active="true"] { background: transparent; }
  .oc-sdk-popup .oc-sdk-option:disabled .oc-sdk-option-check { display: none; }
  .oc-recents { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-top: -2px; }
  .oc-recents .oc-sdk-btn[data-size="xs"] { height: 22px; padding-inline: 8px; border-radius: 999px; background: var(--oc-muted-surface); color: var(--oc-muted); }
  .oc-recents .oc-sdk-btn[data-size="xs"]:hover { color: var(--oc-fg); }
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
  .oc-issue-list { display: flex; flex-direction: column; gap: 2px; outline: none; }
  .oc-issue-row { display: flex; align-items: flex-start; gap: 8px; width: 100%; border: 0; border-radius: var(--oc-radius); padding: 7px 8px; background: transparent; color: var(--oc-fg); font: inherit; text-align: left; cursor: pointer; }
  .oc-issue-row:hover { background: var(--oc-hover); }
  .oc-issue-row[aria-selected="true"], .oc-issue-row[data-active="true"] { background: var(--oc-selection); }
  .oc-issue-row:focus-visible { outline: 1.5px solid var(--oc-focus, var(--oc-primary)); outline-offset: -1.5px; }
  .oc-issue-state { width: 15px; height: 15px; flex: none; margin-top: 1px; }
  .oc-issue-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1 1 auto; }
  .oc-issue-title { font-size: 12.5px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .oc-issue-sub { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 7px; min-width: 0; font-size: 11px; color: var(--oc-muted); }
  .oc-issue-key { font-family: var(--oc-mono); font-size: 11px; color: var(--oc-muted); }
  .oc-issue-assignee { display: inline-flex; align-items: center; gap: 3px; min-width: 0; max-width: 130px; }
  .oc-issue-assignee-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-issue-meta { white-space: nowrap; }
  .oc-issue-label { display: inline-flex; align-items: center; gap: 3px; max-width: 90px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .oc-list-empty { padding: 18px 10px; text-align: center; color: var(--oc-muted); font-size: 12px; }
  .oc-more { padding: 4px 12px 10px; }
  .oc-detail-pane { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
  .oc-detail-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 8px 12px 14px; display: flex; flex-direction: column; gap: 12px; }
  .oc-detail-top { display: flex; align-items: center; gap: 6px; min-height: 24px; }
  .oc-detail-top > .oc-sdk-btn { margin-inline-start: -4px; }
  .oc-detail-key { display: flex; align-items: center; gap: 6px; min-width: 0; margin-inline-start: 2px; overflow: hidden; }
  .oc-detail-key-code { font-family: var(--oc-mono); font-size: 11px; color: var(--oc-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .oc-detail-head-actions { margin-inline-start: auto; display: flex; align-items: center; gap: 2px; flex: none; }
  .oc-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: 0; border-radius: 4px; background: transparent; color: var(--oc-muted); cursor: pointer; padding: 0; }
  .oc-icon-btn:hover, .oc-icon-btn:focus-visible { background: var(--oc-hover); color: var(--oc-fg); outline: none; }
  .oc-icon-btn svg { width: 14px; height: 14px; }
  .oc-state-pill { display: inline-flex; height: 22px; align-items: center; gap: 4px; padding: 0 7px; border-radius: calc(var(--oc-radius) - 2px); background: color-mix(in srgb, var(--oc-state-color, var(--oc-muted)) 14%, transparent); font-size: 11px; font-weight: 500; color: var(--oc-fg); max-width: 150px; min-width: 0; }
  .oc-state-pill svg { width: 13px; height: 13px; flex: none; color: var(--oc-state-color, var(--oc-muted)); }
  .oc-state-pill-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-state-pill-button { display: inline-flex; height: 24px; align-items: center; gap: 3px; padding: 0 6px; border: 0; border-radius: calc(var(--oc-radius) - 1px); background: color-mix(in srgb, var(--oc-state-color, var(--oc-muted)) 14%, transparent); color: inherit; cursor: pointer; }
  .oc-state-pill-button .oc-state-pill { height: auto; padding: 0; background: transparent; }
  .oc-state-pill-button:hover { background: color-mix(in srgb, var(--oc-state-color, var(--oc-muted)) 22%, transparent); }
  .oc-state-pill-button:focus-visible { outline: 1.5px solid var(--oc-focus, var(--oc-primary)); outline-offset: 1px; }
  .oc-state-pill-chevron { width: 12px; height: 12px; flex: none; color: var(--oc-muted); }
  .oc-detail-title { margin: 0; font-size: 14px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; color: var(--oc-fg); }
  .oc-detail-rows { display: grid; grid-template-columns: fit-content(40%) minmax(0, 1fr); gap: 6px 14px; margin: 0; padding-bottom: 12px; border-bottom: 1px solid var(--oc-border); align-items: center; }
  .oc-detail-rows dt { min-width: 0; font-size: 11px; color: var(--oc-muted); overflow-wrap: anywhere; }
  .oc-detail-rows dd { margin: 0; min-width: 0; font-size: 11.5px; color: var(--oc-muted); text-align: start; overflow-wrap: anywhere; }
  .oc-person { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
  .oc-avatar { width: 16px; height: 16px; border-radius: 50%; object-fit: cover; flex: none; background: var(--oc-muted-surface); }
  .oc-avatar-fallback { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; flex: none; background: var(--oc-muted-surface); font-size: 9px; line-height: 1; color: var(--oc-muted); }
  .oc-avatar.oc-avatar-sm, .oc-avatar-fallback.oc-avatar-sm { width: 14px; height: 14px; font-size: 8px; }
  .oc-labels { display: inline-flex; flex-wrap: wrap; gap: 2px 8px; align-items: center; }
  .oc-label { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; max-width: 9rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-label-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--oc-muted); flex: none; }
  .oc-related-btn { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; border: 0; border-radius: 4px; padding: 2px 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .oc-related-btn:hover .oc-related-title, .oc-related-btn:focus-visible .oc-related-title { color: var(--oc-fg); }
  .oc-related-btn:focus-visible { outline: 1.5px solid var(--oc-focus, var(--oc-primary)); outline-offset: 1px; }
  .oc-related-btn svg { width: 13px; height: 13px; flex: none; }
  .oc-related-key { flex: none; font-family: var(--oc-mono); font-size: 11px; color: var(--oc-muted); }
  .oc-related-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--oc-muted); }
  .oc-related-assignee { margin-inline-start: auto; padding-inline-start: 6px; flex: none; font-size: 11px; color: var(--oc-muted); }
  .oc-children { display: flex; flex-direction: column; gap: 4px; list-style: none; margin: 0; padding: 0; }
  .oc-detail-section { display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--oc-border); padding-top: 10px; }
  .oc-detail-section-title { margin: 0; display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; color: var(--oc-fg); }
  .oc-section-count { font-size: 11px; font-weight: 400; color: var(--oc-muted); font-variant-numeric: tabular-nums; }
  .oc-link-btn { align-self: flex-start; border: 0; padding: 0; background: none; color: var(--oc-primary-text); font: inherit; font-size: 11px; cursor: pointer; }
  .oc-link-btn:hover { text-decoration: underline; }
  .oc-branch { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; max-width: 100%; }
  .oc-branch code { font-family: var(--oc-mono); font-size: 11px; overflow-wrap: anywhere; color: var(--oc-fg); }
  .oc-description { margin: 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; color: var(--oc-fg); }
  .oc-md > :first-child { margin-top: 0; }
  .oc-md > :last-child { margin-bottom: 0; }
  .oc-md p { margin: 0 0 6px; }
  .oc-md h3, .oc-md h4, .oc-md h5, .oc-md h6 { margin: 10px 0 4px; font-weight: 600; line-height: 1.3; color: var(--oc-fg); }
  .oc-md h3 { font-size: 14px; }
  .oc-md h4 { font-size: 13px; }
  .oc-md h5, .oc-md h6 { font-size: 12px; }
  .oc-md ul, .oc-md ol { margin: 0 0 6px; padding-inline-start: 18px; }
  .oc-md li { margin: 2px 0; }
  .oc-md a { color: var(--oc-primary-text); text-decoration: underline; text-underline-offset: 2px; }
  .oc-md code { font-family: var(--oc-mono); font-size: 11px; padding: 1px 4px; border-radius: 3px; background: var(--oc-muted-surface); }
  .oc-md pre { margin: 0 0 6px; padding: 8px; border-radius: var(--oc-radius); background: var(--oc-muted-surface); overflow-x: auto; }
  .oc-md pre code { padding: 0; background: none; white-space: pre; }
  .oc-md blockquote { margin: 0 0 6px; padding-inline-start: 8px; border-inline-start: 2px solid var(--oc-border); color: var(--oc-muted); }
  .oc-md hr { border: 0; border-top: 1px solid var(--oc-border); margin: 8px 0; }
  .oc-md table { border-collapse: collapse; margin: 0 0 6px; font-size: 11px; display: block; max-width: 100%; overflow-x: auto; }
  .oc-md th, .oc-md td { border: 1px solid var(--oc-border); padding: 3px 6px; text-align: start; vertical-align: top; }
  .oc-md th { font-weight: 600; background: var(--oc-muted-surface); }
  .oc-md img { max-width: 100%; height: auto; border-radius: var(--oc-radius); }
  .oc-comments { display: flex; flex-direction: column; gap: 10px; }
  .oc-comment { display: flex; flex-direction: column; gap: 4px; }
  .oc-comment-head { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; color: var(--oc-muted); }
  .oc-comment-head .oc-person-name { font-weight: 600; color: var(--oc-fg); }
  .oc-comment-time { flex: none; }
  .oc-comment-body { padding-inline-start: 21px; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; color: var(--oc-fg); }
  .oc-comment-form { display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }
  .oc-comment-form .oc-sdk-field { gap: 4px; }
  .oc-comment-actions { display: flex; align-items: center; gap: 8px; }
  .oc-detail-footer { flex: none; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; border-top: 1px solid var(--oc-border); padding: 8px 12px; background: var(--oc-bg); }
  .oc-detail-footer .oc-sdk-btn { flex: 1 1 auto; }
  .oc-provider-link { display: inline-flex; align-items: center; gap: 3px; height: 24px; padding: 0 4px; border: 0; border-radius: 4px; background: transparent; color: var(--oc-muted); font-size: 11px; cursor: pointer; white-space: nowrap; }
  .oc-provider-link:hover { color: var(--oc-fg); background: var(--oc-hover); }
  .oc-provider-link svg { width: 13px; height: 13px; flex: none; }
  .oc-field-pencil { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 18px; height: 18px; margin-inline-start: 3px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--oc-muted); cursor: pointer; line-height: 1; vertical-align: middle; }
  .oc-field-pencil:hover, .oc-field-pencil:focus-visible { color: var(--oc-fg); background: var(--oc-hover); outline: none; }
  .oc-field-pencil svg { display: block; width: 11px; height: 11px; }
  .oc-meta-value { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 4px; min-width: 0; }
  .oc-meta-value > span:not(.oc-field-pencil):not(.oc-labels):not(.oc-person) { min-width: 0; overflow-wrap: anywhere; }
  .oc-meta-value > .oc-field-pencil, .oc-meta-value > .oc-person, .oc-meta-value > .oc-labels { margin-inline-start: 0; }
  .oc-description-wrap { position: relative; min-width: 0; }
  .oc-description-wrap > .oc-description, .oc-description-wrap > .oc-muted { padding-inline-end: 22px; }
  .oc-description-wrap > .oc-field-pencil { position: absolute; top: 0; right: 0; margin: 0; }
  .oc-inline-field { display: flex; flex-direction: column; gap: 6px; width: 100%; min-width: 0; }
  .oc-inline-field .oc-sdk-field { gap: 4px; }
  .oc-inline-field .oc-sdk-input, .oc-inline-field select.oc-sdk-input { width: 100%; height: 28px; padding: 0 8px; font-size: 11.5px; }
  .oc-inline-field textarea.oc-sdk-input { height: auto; min-height: 120px; padding: 8px; font-size: 12px; }
  .oc-inline-field .oc-sdk-field-note { font-size: 10.5px; color: var(--oc-muted); }
  .oc-inline-hint { font-size: 10.5px; color: var(--oc-muted); }
  .oc-inline-error { margin: 0; color: var(--oc-error-text); font-size: 11px; overflow-wrap: anywhere; }
  .oc-inline-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .oc-inline-title .oc-sdk-input { font-size: 13px; font-weight: 600; }
  .oc-inline-row { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; }
  .oc-inline-row .oc-sdk-input { flex: 1 1 auto; width: auto; min-width: 0; height: 26px; padding-inline: 8px; }
  .oc-inline-row select.oc-sdk-input { flex: 0 1 170px; }
  .oc-inline-row .oc-inline-actions { flex: none; flex-wrap: nowrap; gap: 4px; }
  .oc-inline-row .oc-sdk-btn[data-size="xs"] { height: 24px; padding-inline: 7px; }
  .oc-inline-field .oc-sdk-input:focus, .oc-inline-field .oc-sdk-input:focus-visible { outline: none; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oc-fg) 35%, transparent); }
  .oc-detail-rows dd .oc-inline-field { width: 100%; }
  .oc-choice-popup { display: flex; flex-direction: column; min-width: 250px; max-width: min(360px, calc(100vw - 16px)); max-height: min(360px, calc(100vh - 16px)); padding: 4px; overflow: hidden; }
  .oc-choice-popup[data-variant="state"] { min-width: 210px; max-width: min(300px, calc(100vw - 16px)); padding: 6px; gap: 2px; }
  .oc-choice-popup .oc-sdk-popup-search { flex: 0 0 auto; }
  .oc-choice-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; outline: none; }
  .oc-choice-icon { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; flex: none; }
  .oc-choice-icon svg { width: 16px; height: 16px; }
  .oc-choice-popup[data-variant="state"] .oc-sdk-option { min-height: 32px; gap: 10px; padding: 5px 8px; font-size: 12px; }
  .oc-choice-popup[data-variant="state"] .oc-sdk-option-label { font-weight: 500; }
  .oc-choice-popup .oc-sdk-option-hint { margin-inline-start: auto; color: var(--oc-muted); font-size: 10.5px; }
  .oc-choice-popup[data-variant="state"] .oc-sdk-option-hint { max-width: 52%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-choice-footer { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; margin-top: 4px; padding: 6px 2px 2px; border-top: 1px solid var(--oc-border); }
  .oc-choice-error { flex: 1 1 auto; min-width: 0; color: var(--oc-error-text); font-size: 10.5px; overflow-wrap: anywhere; }
  .oc-choice-spacer { flex: 1 1 auto; }
  .oc-choice-footer .oc-sdk-btn { flex: none; }
  .oc-choice-create .oc-sdk-option-label { color: var(--oc-primary-text); }
  .oc-mention-popup { display: flex; flex-direction: column; width: 280px; max-width: calc(100vw - 16px); max-height: min(260px, 40vh); padding: 4px; overflow: hidden; }
  .oc-mention-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
  .oc-mention-preview { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: 11px; }
  .oc-mention-chip { display: inline-flex; align-items: center; gap: 3px; padding: 0 6px 0 2px; border-radius: 999px; background: color-mix(in srgb, var(--oc-primary) 10%, transparent); color: var(--oc-fg); font-size: 11.5px; font-weight: 500; line-height: 1.6; text-decoration: none; white-space: nowrap; vertical-align: baseline; }
  .oc-mention-chip:hover { background: color-mix(in srgb, var(--oc-primary) 18%, transparent); text-decoration: none; }
  .oc-mention-chip .oc-avatar-fallback, .oc-mention-chip .oc-avatar { width: 14px; height: 14px; font-size: 7px; }
  .oc-md a.oc-mention-chip { color: var(--oc-fg); text-decoration: none; }
  .oc-md a.oc-mention-chip:hover { color: var(--oc-fg); text-decoration: none; }
  .oc-attachments { display: flex; flex-direction: column; gap: 6px; }
  .oc-attachment-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .oc-attachment-thumb-wrap { flex: none; width: 44px; height: 44px; border-radius: calc(var(--oc-radius) - 1px); overflow: hidden; background: var(--oc-muted-surface); border: 1px solid var(--oc-border); display: flex; align-items: center; justify-content: center; color: var(--oc-muted); font-size: 9px; text-align: center; }
  .oc-attachment-thumb-wrap.oc-clickable { cursor: zoom-in; }
  .oc-attachment-thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
  .oc-attachment-file-tag { font-family: var(--oc-mono); font-size: 9px; font-weight: 600; text-transform: uppercase; }
  .oc-attachment-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .oc-attachment-name { font-size: 11.5px; font-weight: 500; color: var(--oc-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-attachment-meta { font-size: 10.5px; color: var(--oc-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-attachment-open { flex: none; font-size: 10.5px; }
  .oc-lightbox { position: fixed; inset: 0; z-index: 10000; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 18px; background: rgba(0, 0, 0, 0.78); outline: none; }
  .oc-lightbox img { max-width: min(100%, 920px); max-height: calc(100vh - 110px); object-fit: contain; border-radius: var(--oc-radius); background: var(--oc-bg); box-shadow: 0 10px 40px rgba(0, 0, 0, 0.4); }
  .oc-lightbox-bar { display: flex; align-items: center; gap: 10px; max-width: 100%; color: #fff; font-size: 11.5px; }
  .oc-lightbox-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 45vw; }
  .oc-lightbox-action { border: 1px solid rgba(255, 255, 255, 0.35); border-radius: 4px; padding: 3px 8px; background: rgba(255, 255, 255, 0.12); color: #fff; font: inherit; font-size: 11px; cursor: pointer; }
  .oc-lightbox-action:hover, .oc-lightbox-action:focus-visible { background: rgba(255, 255, 255, 0.24); outline: none; }
  .oc-palette-overlay { position: fixed; inset: 0; z-index: 9000; display: flex; align-items: flex-start; justify-content: center; padding: 12vh 10px 10px; background: rgba(0, 0, 0, 0.24); }
  .oc-palette { width: min(420px, 100%); max-height: 70vh; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) + 2px); background: var(--oc-bg); color: var(--oc-fg); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.24); }
  .oc-palette-input { flex: none; width: 100%; border: 0; border-bottom: 1px solid var(--oc-border); padding: 10px 12px; background: transparent; color: var(--oc-fg); font: inherit; font-size: 13px; outline: none; }
  .oc-palette-input::placeholder { color: var(--oc-muted); }
  .oc-palette-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 4px; }
  .oc-palette-group { padding: 6px 8px 3px; font-size: 10px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--oc-muted); }
  .oc-palette-row { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; border-radius: calc(var(--oc-radius) - 1px); padding: 6px 8px; background: transparent; color: var(--oc-fg); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
  .oc-palette-row:hover, .oc-palette-row[data-active="true"] { background: var(--oc-hover); }
  .oc-palette-row:focus-visible { outline: 1.5px solid var(--oc-focus, var(--oc-primary)); outline-offset: -1.5px; }
  .oc-palette-row-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-palette-row-hint { flex: 0 1 auto; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10.5px; color: var(--oc-muted); }
  .oc-palette-empty { padding: 16px 10px; text-align: center; font-size: 11.5px; color: var(--oc-muted); }
  .oc-palette-hint { flex: none; display: flex; align-items: center; gap: 8px; padding: 5px 10px; border-top: 1px solid var(--oc-border); font-size: 10px; color: var(--oc-muted); }
  .oc-edit-error { border: 1px solid var(--oc-error); border-radius: var(--oc-radius); padding: 8px 10px; color: var(--oc-error-text); background: var(--oc-muted-surface); font-size: 12px; overflow-wrap: anywhere; }
  .oc-muted { color: var(--oc-muted); font-size: 12px; }
  .oc-hidden { display: none !important; }
  @media (max-width: 520px) {
    .oc-state-pill { max-width: 96px; }
    .oc-provider-link .oc-provider-label { display: none; }
    .oc-filters { padding-inline: 10px; }
    .oc-filter-row { gap: 6px; }
    .oc-filter-row .oc-sdk-select { flex: 1 1 0; }
    .oc-list-scroll { padding-inline: 4px; }
    .oc-detail-scroll { padding-inline: 10px; }
    .oc-detail-footer { padding-inline: 10px; }
    .oc-detail-footer .oc-sdk-btn { flex: 1 1 40%; }
    .oc-comment-body { padding-inline-start: 0; }
    .oc-issue-row { padding: 8px 6px; }
    .oc-status-card { padding-inline: 10px; }
    .oc-suggest { font-size: 13px; }
    .oc-suggest-row { min-height: 34px; }
    .oc-actions .oc-sdk-btn { flex: 1 1 auto; }
  }
`;
document.head.append(style);

const shell = el('div', 'oc-panel');
root.append(shell);

const statusCard = el('div', 'oc-status-card oc-hidden');
shell.append(statusCard);

const listPane = el('div', 'oc-list-pane');
shell.append(listPane);

const filters = el('div', 'oc-filters');
listPane.append(filters);

const quickHead = el('div', 'oc-quick-head');
quickHead.append(el('span', 'oc-filter-heading', 'Quick filters'));
filters.append(quickHead);
const quickActions = el('div', 'oc-quick-actions');
quickHead.append(quickActions);
const clearBox = el('span', 'oc-quick-clear oc-hidden');
quickActions.append(clearBox);
mountButton(clearBox, {
  label: 'Clear',
  variant: 'ghost',
  size: 'xs',
  onClick: () => clearAllFilters(),
});
const saveViewButton = mountButton(quickActions, {
  label: 'Save view',
  variant: 'ghost',
  size: 'xs',
  onClick: () => openSaveFilter(),
});
iconButton(quickActions, 'Refresh issues', REFRESH_ICON, () => {
  previewCache.clear();
  projectServiceTried = false;
  peopleServiceTried = false;
  if (selected) {
    void selectItem(selected.identifier);
    return;
  }
  void reload();
});
const presetBox = el('div', 'oc-presets');
filters.append(presetBox);
const presetButtons: Array<{ id: string; handle: ReturnType<typeof mountButton> }> = [];
const syncPresetButtons = (): void => {
  for (const button of presetButtons) {
    button.handle.update({ variant: button.id === activePreset ? 'secondary' : 'ghost' });
  }
  syncClearButton();
};
for (const preset of PRESET_DEFS) {
  const handle = mountButton(presetBox, {
    label: preset.label,
    variant: preset.id === activePreset ? 'secondary' : 'ghost',
    size: 'xs',
    onClick: () => void applyPreset(preset.id),
  });
  presetButtons.push({ id: preset.id, handle });
}
const savedDivider = el('span', 'oc-preset-sep oc-hidden');
const savedPillBox = el('span', 'oc-saved-presets oc-hidden');
presetBox.append(savedDivider, savedPillBox);

function paintSavedFilters(): void {
  savedPillBox.replaceChildren();
  const hasSaved = savedFilters.length > 0;
  savedDivider.classList.toggle('oc-hidden', !hasSaved);
  savedPillBox.classList.toggle('oc-hidden', !hasSaved);
  for (const filter of savedFilters) {
    const wrap = el('span', 'oc-saved-pill');
    wrap.dataset.active = activeSavedFilter === filter.id ? 'true' : 'false';
    wrap.title = `Saved quick filter: ${filter.name}`;
    const applyWrap = el('span');
    mountButton(applyWrap, {
      label: filter.name,
      variant: activeSavedFilter === filter.id ? 'secondary' : 'ghost',
      size: 'xs',
      onClick: () => applySavedFilter(filter),
    });
    wrap.append(applyWrap);
    const remove = el('button', 'oc-saved-remove', '×') as HTMLButtonElement;
    remove.type = 'button';
    remove.title = `Remove quick filter ${filter.name}`;
    remove.setAttribute('aria-label', `Remove quick filter ${filter.name}`);
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      removeSavedFilter(filter.id);
    });
    wrap.append(remove);
    savedPillBox.append(wrap);
  }
  syncClearButton();
}

function currentFiltersActive(): boolean {
  return hasActivePanelFilters({
    project: projectFilter,
    state: stateFilter,
    people: peopleFilter,
    search,
    activePreset,
    activeSavedFilter,
  });
}

function currentViewIsAlreadySaved(): boolean {
  const snapshot = { project: projectFilter, state: stateFilter, people: peopleFilter, search };
  return PRESET_DEFS.some((preset) => presetMatchesSnapshot(preset, snapshot))
    || savedFilters.some((filter) => quickFilterMatchesSnapshot(filter, snapshot));
}

function syncClearButton(): void {
  const active = currentFiltersActive();
  clearBox.classList.toggle('oc-hidden', !active);
  saveViewButton.update({ disabled: !active || currentViewIsAlreadySaved() });
}

function clearAllFilters(): void {
  if (reloadTimer) {
    clearTimeout(reloadTimer);
    reloadTimer = null;
  }
  projectFilter = null;
  stateFilter = 'all';
  peopleFilter = 'any';
  search = '';
  query = null;
  activePreset = null;
  activeSavedFilter = null;
  projectSelect.update({ value: 'all' });
  stateSelect.update({ value: stateFilter });
  updatePeopleSelect();
  searchField.update({ value: '' });
  suggestBox.classList.add('oc-hidden');
  updatePreview('');
  if (saveFilterOpen) closeSaveFilter();
  syncPresetButtons();
  paintSavedFilters();
  void reload();
}

function selectedPersonUsername(): string | null {
  return peopleFilter.startsWith('user:') ? peopleFilter.slice(5) : null;
}

function selectedPerson(): SavedQuickFilterPerson | null {
  const username = selectedPersonUsername();
  if (username === null) return null;
  const option = peopleCatalog.find((entry) => entry.id === peopleFilter);
  return { username, name: option?.label ?? username };
}

function escapeJqlValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function clearQuickSelection(): void {
  const hadSaved = activeSavedFilter !== null;
  activePreset = null;
  activeSavedFilter = null;
  syncPresetButtons();
  if (hadSaved) paintSavedFilters();
}

function applySavedFilter(filter: SavedQuickFilter): void {
  activePreset = null;
  activeSavedFilter = filter.id;
  syncPresetButtons();
  paintSavedFilters();
  if (filter.person) {
    peopleCatalog = mergePersonOptions(
      peopleCatalog,
      personOptionsFrom([{ username: filter.person.username, name: filter.person.name }]),
    );
    peopleFilter = `user:${filter.person.username}`;
  } else {
    peopleFilter = filter.people === 'created' || filter.people === 'any' ? filter.people : 'me';
  }
  stateFilter = filter.state;
  updatePeopleSelect();
  stateSelect.update({ value: stateFilter });
  if (filter.project) {
    projectFilter = filter.project.id;
    projectCatalog = mergeProjectOptions(projectCatalog, [filter.project]);
  } else {
    projectFilter = null;
  }
  updateProjectSelect();
  search = filter.query;
  query = search.trim() === '' ? null : (issueKeyFromInput(search) ?? search.trim());
  searchField.update({ value: search });
  suggestBox.classList.add('oc-hidden');
  updatePreview(search);
  syncClearButton();
  if (reloadTimer) {
    clearTimeout(reloadTimer);
    reloadTimer = null;
  }
  void reload();
}

function removeSavedFilter(id: string): void {
  const target = savedFilters.find((entry) => entry.id === id);
  if (!target) return;
  savedFilters = removeSavedQuickFilter(savedFilters, id);
  if (activeSavedFilter === id) activeSavedFilter = null;
  paintSavedFilters();
  void persistSavedFilters();
  void host.toast({ kind: 'success', message: `Removed quick filter “${target.name}”` }).catch(() => {});
}

async function persistSavedFilters(): Promise<void> {
  try {
    await host.storage.set(savedFiltersKey(accountName), savedFilters);
  } catch {
    // storage is optional for this view
  }
}

const filterRow = el('div', 'oc-filter-row');
filters.append(filterRow);

const projectSelectOptions = (): GroupedSelectOption[] => groupSelectOptions([
  { id: 'defined-projects', label: 'Defined filters', options: [{ id: 'all', label: 'All projects' }] },
  { id: 'projects', label: 'Projects', options: projectCatalog.filter((option) => isProjectScope(option.id)) },
  { id: 'boards', label: 'Boards', options: projectCatalog.filter((option) => option.id.startsWith('board-')) },
  { id: 'sprints', label: 'Active sprints', options: projectCatalog.filter((option) => option.id.startsWith('sprint-')) },
]);
const updateProjectSelect = (): void => {
  projectSelect.update({ options: projectSelectOptions(), value: projectFilter ?? 'all' });
};

const projectSelect = mountGroupedSelect(filterRow, {
  label: 'Scope',
  value: projectFilter ?? 'all',
  options: projectSelectOptions(),
  searchable: true,
  searchPlaceholder: 'Search projects, boards, sprints',
  onChange: (id) => {
    if (id.startsWith('group:')) return;
    projectFilter = id === 'all' ? null : id;
    projectSelect.update({ value: projectFilter ?? 'all' });
    peopleServiceTried = false;
    clearQuickSelection();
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
    clearQuickSelection();
    void reload();
  },
});
const peopleSelectOptions = (): GroupedSelectOption[] => groupSelectOptions([
  {
    id: 'defined-people',
    label: 'Defined filters',
    options: PEOPLE_OPTIONS.map((option) => ({ id: option.id, label: option.label })),
  },
  { id: 'people', label: 'People', options: peopleCatalog },
]);
const updatePeopleSelect = (): void => {
  peopleSelect.update({ options: peopleSelectOptions(), value: peopleFilter });
};
let peopleSearchTimer: ReturnType<typeof setTimeout> | null = null;
let peopleSearchSeq = 0;

function peopleProjectParam(): { project?: string } {
  return projectFilter !== null && isProjectScope(projectFilter) ? { project: projectFilter } : {};
}

function schedulePeopleRemoteSearch(value: string): void {
  if (peopleSearchTimer) clearTimeout(peopleSearchTimer);
  const seq = ++peopleSearchSeq;
  const personQuery = value.trim();
  if (personQuery === '') return;
  const tokens = personQuery.split(/\s+/).filter((token) => token !== '');
  const remoteQuery = tokens.length > 1
    ? [...tokens].sort((left, right) => right.length - left.length)[0] ?? personQuery
    : personQuery;
  peopleSearchTimer = setTimeout(async () => {
    if (seq !== peopleSearchSeq) return;
    const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
    if (!issueUrl) return;
    try {
      const answer = await serviceCall<{ people: Array<{ username: string; name: string }> }>('/edit/people', {
        issueUrl,
        ...peopleProjectParam(),
        query: remoteQuery,
      });
      if (seq !== peopleSearchSeq) return;
      const incoming = personOptionsFrom(answer.people);
      if (incoming.length === 0) return;
      const merged = mergePersonOptions(peopleCatalog, incoming);
      const same = merged.length === peopleCatalog.length
        && merged.every((option, index) => (
          option.id === peopleCatalog[index]?.id
          && option.label === peopleCatalog[index]?.label
          && option.hint === peopleCatalog[index]?.hint
        ));
      if (same) return;
      peopleCatalog = merged;
      updatePeopleSelect();
    } catch {
      // Local matches stay visible when the remote search is unavailable.
    }
  }, 180);
}

const peopleSelect = mountGroupedSelect(filterRow, {
  label: 'People',
  value: peopleFilter,
  options: peopleSelectOptions(),
  searchable: true,
  searchPlaceholder: 'Search people',
  onSearch: (value) => schedulePeopleRemoteSearch(value),
  onChange: (id) => {
    if (id.startsWith('group:')) return;
    peopleFilter = id === 'created' || id === 'any' ? id : (id.startsWith('user:') ? id : 'me');
    updatePeopleSelect();
    clearQuickSelection();
    updatePreview(search);
    void reload();
  },
});

const saveFilterBox = el('div', 'oc-save-filter oc-hidden');
const saveFieldWrap = el('div');
const saveErrorLine = el('div', 'oc-save-error oc-hidden');
let saveConfirmHandle: ReturnType<typeof mountButton>;
const saveNameField = mountTextField(saveFieldWrap, {
  label: '',
  value: saveFilterName,
  placeholder: 'Name this view',
  helper: 'Saves the current scope, state, people and search.',
  onChange: (value) => {
    saveFilterName = value;
    saveErrorLine.classList.add('oc-hidden');
    saveConfirmHandle.update({ disabled: value.trim() === '' });
  },
});
const saveActions = el('div', 'oc-save-actions');
saveConfirmHandle = mountButton(saveActions, {
  label: 'Save',
  size: 'xs',
  disabled: true,
  onClick: () => saveCurrentView(),
});
mountButton(saveActions, {
  label: 'Cancel',
  variant: 'ghost',
  size: 'xs',
  onClick: () => closeSaveFilter(),
});
saveFilterBox.append(saveFieldWrap, saveErrorLine, saveActions);
filters.append(saveFilterBox);
const saveInput = saveFieldWrap.querySelector('input');
saveInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    saveCurrentView();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeSaveFilter();
  }
});

function showSaveError(message: string): void {
  saveErrorLine.textContent = message;
  saveErrorLine.classList.remove('oc-hidden');
}

function openSaveFilter(): void {
  if (!connected || !currentFiltersActive() || currentViewIsAlreadySaved()) return;
  if (saveFilterOpen) {
    closeSaveFilter();
    return;
  }
  saveFilterOpen = true;
  saveFilterName = '';
  saveNameField.update({ value: '' });
  saveConfirmHandle.update({ disabled: true });
  saveErrorLine.classList.add('oc-hidden');
  saveFilterBox.classList.remove('oc-hidden');
  saveInput?.focus();
}

function closeSaveFilter(): void {
  saveFilterOpen = false;
  saveFilterName = '';
  saveErrorLine.classList.add('oc-hidden');
  saveFilterBox.classList.add('oc-hidden');
}

function saveCurrentView(): void {
  if (!currentFiltersActive()) {
    showSaveError('The default view is always available. Change a filter before saving a view.');
    return;
  }
  if (currentViewIsAlreadySaved()) {
    showSaveError('This view already matches a quick filter. Change a filter before saving a new one.');
    return;
  }
  const name = saveFilterName.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (name === '') {
    showSaveError('Give this quick filter a name.');
    return;
  }
  const existingIndex = savedFilters.findIndex((entry) => entry.name.toLowerCase() === name.toLowerCase());
  if (existingIndex < 0 && savedFilters.length >= MAX_SAVED_FILTERS) {
    showSaveError(`You can keep up to ${MAX_SAVED_FILTERS} saved quick filters. Remove one first.`);
    return;
  }
  const project = projectFilter === null
    ? null
    : (() => {
      const found = projectCatalog.find((option) => option.id === projectFilter);
      return found ? { ...found } : { id: projectFilter, label: projectFilter };
    })();
  const id = existingIndex >= 0
    ? savedFilters[existingIndex]!.id
    : `user-${Date.now().toString(36)}-${savedFilterSeq++}`;
  const person = selectedPerson();
  const result = upsertSavedQuickFilter(savedFilters, {
    id,
    name,
    people: person ? 'any' : peopleFilter,
    person,
    state: stateFilter,
    query: search.trim().slice(0, 300),
    project,
  });
  savedFilters = result.list;
  activePreset = null;
  activeSavedFilter = result.saved.id;
  syncPresetButtons();
  paintSavedFilters();
  void persistSavedFilters();
  closeSaveFilter();
  void host.toast({ kind: 'success', message: `${result.replaced ? 'Updated' : 'Saved'} quick filter “${name}”` }).catch(() => {});
}

const absorbProjectsFromItems = (): void => {
  const containers = items.flatMap((item) => (item.container ? [item.container] : []));
  if (containers.length === 0) return;
  const merged = mergeProjectOptions(projectCatalog, projectOptionsFrom(containers));
  const same = merged.length === projectCatalog.length
    && merged.every((option, index) => option.id === projectCatalog[index]?.id && option.hint === projectCatalog[index]?.hint);
  if (same) return;
  projectCatalog = merged;
  updateProjectSelect();
};

const loadProjectCatalog = async (): Promise<void> => {
  if (projectServiceTried) return;
  const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
  if (!issueUrl) return;
  projectServiceTried = true;
  try {
    const answer = await serviceCall<{ containers: Array<{ id: string; key: string | null; name: string; kind: string; parent?: { id: string; key: string | null; name: string } | null }> }>('/edit/containers', { issueUrl });
    const incoming = scopeOptionsFrom(answer.containers);
    const merged = mergeProjectOptions(projectCatalog, incoming);
    const same = merged.length === projectCatalog.length
      && merged.every((option, index) => (
        option.id === projectCatalog[index]?.id
        && option.label === projectCatalog[index]?.label
        && option.hint === projectCatalog[index]?.hint
      ));
    if (!same) {
      projectCatalog = merged;
      updateProjectSelect();
    }
  } catch {
    // The editing token is optional; projects seen in loaded issues still filter.
  }
};

const loadPeopleCatalog = async (): Promise<void> => {
  if (peopleServiceTried) return;
  const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
  if (!issueUrl) return;
  peopleServiceTried = true;
  try {
    const answer = await serviceCall<{ people: Array<{ username: string; name: string }> }>('/edit/people', {
      issueUrl,
      ...peopleProjectParam(),
    });
    const currentSelected = peopleFilter.startsWith('user:')
      ? peopleCatalog.find((option) => option.id === peopleFilter) ?? null
      : null;
    const incoming = personOptionsFrom(answer.people);
    const merged = mergePersonOptions(currentSelected ? [currentSelected] : [], incoming);
    if (merged.length === 0) {
      const derived = personOptionsFrom(items.flatMap((item) => (
        item.assignee?.name ? [{ username: item.assignee.name, name: item.assignee.name }] : []
      )));
      if (derived.length > 0) {
        peopleCatalog = mergePersonOptions(currentSelected ? [currentSelected] : [], derived);
        updatePeopleSelect();
        return;
      }
    }
    peopleCatalog = merged;
    updatePeopleSelect();
  } catch {
    if (peopleCatalog.length === 0) {
      const derived = personOptionsFrom(items.flatMap((item) => (
        item.assignee?.name ? [{ username: item.assignee.name, name: item.assignee.name }] : []
      )));
      if (derived.length > 0) {
        peopleCatalog = derived;
        updatePeopleSelect();
      }
    }
  }
};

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
  const explicitAssignee = /assignee\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(jql);
  const currentUserAssignee = /assignee\s*=\s*currentUser\(\)/i.test(jql);
  if (currentUserAssignee) {
    peopleFilter = 'me';
  } else if (explicitAssignee?.[1]) {
    const username = explicitAssignee[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    const personId = `user:${username}`;
    if (!peopleCatalog.some((option) => option.id === personId)) {
      peopleCatalog = mergePersonOptions(peopleCatalog, personOptionsFrom([{ username, name: username }]));
    }
    peopleFilter = personId;
  } else {
    peopleFilter = 'any';
  }
  updatePeopleSelect();
  const nextState = jql.includes('statusCategory != Done') ? 'open' : 'all';
  stateFilter = nextState;
  stateSelect.update({ value: stateFilter });
  const projectMatch = /project\s*=\s*"([A-Za-z][A-Za-z0-9_]*)"/.exec(jql);
  if (projectMatch?.[1]) {
    const key = projectMatch[1].toUpperCase();
    projectFilter = key;
    projectCatalog = mergeProjectOptions(projectCatalog, projectOptionsFrom([{ id: key, key, name: key }]));
    updateProjectSelect();
  }
  clearQuickSelection();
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
  placeholder: 'Search, or paste an issue ID or link',
  label: 'Search Jira issues',
  onChange: (value) => {
    search = value;
    const key = issueKeyFromInput(value);
    query = value.trim() === '' ? null : (key ?? value.trim());
    clearQuickSelection();
    scheduleSuggest(value);
    updatePreview(value);
    scheduleRecentPersist(value);
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => void reload(), 180);
  },
});

const searchInput = searchWrap.querySelector('input');
searchInput?.addEventListener('paste', (event) => {
  const clipboard = (event as ClipboardEvent).clipboardData;
  const key = issueKeyFromInput(clipboard?.getData('text') ?? '');
  if (key === null) return;
  event.preventDefault();
  search = key;
  query = key;
  searchField.update({ value: key });
  suggestBox.classList.add('oc-hidden');
  updatePreview(key);
  scheduleRecentPersist(key);
  if (reloadTimer) {
    clearTimeout(reloadTimer);
    reloadTimer = null;
  }
  previewCache.clear();
  void selectItem(key);
});

const spinnerBox = el('div', 'oc-spinner oc-hidden');
listPane.append(spinnerBox);
mountSpinner(spinnerBox, { label: 'Reading Jira…', size: 'sm' });

const errorLine = el('p', 'oc-error oc-hidden');
listPane.append(errorLine);

const listScroll = el('div', 'oc-list-scroll');
listPane.append(listScroll);
const listBox = el('div', 'oc-issue-list');
listBox.setAttribute('role', 'listbox');
listBox.setAttribute('aria-label', 'Jira issues');
listBox.tabIndex = 0;
listScroll.append(listBox);
let activeRowId: string | null = null;

const setActiveRow = (id: string | null): void => {
  activeRowId = id;
  let activeNode: HTMLElement | null = null;
  for (const child of Array.from(listBox.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const on = child.dataset.id === id;
    child.dataset.active = on ? 'true' : 'false';
    if (on) activeNode = child;
  }
  if (activeNode) {
    listBox.setAttribute('aria-activedescendant', activeNode.id);
    activeNode.scrollIntoView?.({ block: 'nearest' });
  } else {
    listBox.removeAttribute('aria-activedescendant');
  }
};

const priorityText = (priority: string): string => `${priority.charAt(0).toUpperCase()}${priority.slice(1)}`;

const listKeys = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter']);

const moveListActive = (key: string): boolean => {
  if (items.length === 0) return false;
  const currentId = activeRowId ?? selected?.identifier ?? items[0]?.identifier ?? null;
  let index = items.findIndex((item) => item.identifier === currentId);
  if (index < 0) index = key === 'End' ? items.length - 1 : 0;
  if (key === 'ArrowDown') index = Math.min(items.length - 1, index + 1);
  else if (key === 'ArrowUp') index = Math.max(0, index - 1);
  else if (key === 'Home') index = 0;
  else if (key === 'End') index = items.length - 1;
  else return index >= 0;
  setActiveRow(items[index]?.identifier ?? null);
  return index >= 0;
};

listBox.addEventListener('keydown', (event) => {
  if (items.length === 0) return;
  if (!listKeys.has(event.key)) return;
  if (event.key === 'Enter') {
    if (event.target !== listBox) return;
    const currentId = activeRowId ?? items[0]?.identifier ?? null;
    const item = items.find((entry) => entry.identifier === currentId) ?? items[0];
    if (item) {
      event.preventDefault();
      void selectItem(item.identifier);
    }
    return;
  }
  event.preventDefault();
  moveListActive(event.key);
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
        const key = issueKeyFromInput(value);
        search = key ?? value;
        query = key ?? value;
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

const hydrateSavedFilters = async (): Promise<void> => {
  try {
    savedFilters = parseSavedQuickFilters(await host.storage.get(savedFiltersKey(accountName)));
  } catch {
    savedFilters = [];
  }
  if (activeSavedFilter && !savedFilters.some((entry) => entry.id === activeSavedFilter)) activeSavedFilter = null;
  paintSavedFilters();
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
  activePreset = id;
  activeSavedFilter = null;
  syncPresetButtons();
  paintSavedFilters();
  peopleFilter = preset.people === 'created' || preset.people === 'any' ? preset.people : 'me';
  stateFilter = preset.state;
  search = preset.query;
  query = preset.query.trim() === '' ? null : (issueKeyFromInput(preset.query) ?? preset.query.trim());
  updatePeopleSelect();
  stateSelect.update({ value: stateFilter });
  searchField.update({ value: search });
  suggestBox.classList.add('oc-hidden');
  updatePreview(search);
  syncClearButton();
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
  const preview = previewJql(value, selectedPersonUsername());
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

const paintList = (): void => {
  const selectedId = selected?.identifier ?? null;
  listBox.replaceChildren();
  if (items.length === 0) {
    listBox.append(el('div', 'oc-list-empty', 'No issues match these filters.'));
  } else {
    for (const item of items) {
      const row = el('button', 'oc-issue-row') as HTMLButtonElement;
      row.type = 'button';
      row.id = `jira-row-${item.identifier}`;
      row.dataset.id = item.identifier;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', item.identifier === selectedId ? 'true' : 'false');
      row.tabIndex = -1;
      row.title = `${item.identifier} · ${item.title}`;
      const glyph = stateGlyphSvg(item.state?.category, 'oc-issue-state');
      glyph.setAttribute('aria-label', item.state?.name ?? 'Issue');
      const main = el('span', 'oc-issue-main');
      main.append(el('span', 'oc-issue-title', item.title));
      const sub = el('span', 'oc-issue-sub');
      sub.append(el('span', 'oc-issue-key', item.identifier));
      if (item.assignee?.name) {
        const assignee = el('span', 'oc-issue-assignee');
        assignee.append(
          avatarNode(item.assignee.name, item.assignee.avatarUrl, 'oc-avatar-sm'),
          el('span', 'oc-issue-assignee-name', item.assignee.name),
        );
        sub.append(assignee);
      }
      const age = ageOf(item.updatedAt);
      if (age !== '') sub.append(el('span', 'oc-issue-meta', age));
      if (item.priority && item.priority !== 'none') sub.append(el('span', 'oc-issue-meta', priorityText(item.priority)));
      for (const label of (item.labels ?? []).slice(0, 2)) {
        const tag = el('span', 'oc-issue-label');
        tag.append(el('span', 'oc-label-dot'), el('span', undefined, label.name));
        sub.append(tag);
      }
      main.append(sub);
      row.append(glyph, main);
      row.addEventListener('click', () => void selectItem(item.identifier));
      listBox.append(row);
    }
  }
  const desiredActive = activeRowId && items.some((item) => item.identifier === activeRowId)
    ? activeRowId
    : selectedId;
  setActiveRow(desiredActive);
  moreBox.classList.toggle('oc-hidden', !hasMore);
  moreButton.update({ disabled: !hasMore || loading, loading });
};

const postComment = async (item: GuestTrackerItem): Promise<void> => {
  const body = applyCommentMentions(commentDraft.trim(), commentMentions).trim();
  if (body === '' || commentPosting) return;
  commentPosting = true;
  commentError = null;
  paintDetail();
  try {
    await serviceCall<{ identifier: string; commentId: string }>('/edit/comment', {
      identifier: item.identifier,
      issueUrl: item.url,
      body,
    });
    commentDraft = '';
    commentMentions.clear();
    commentPosting = false;
    previewCache.clear();
    await host.toast({ kind: 'success', message: `Commented on ${item.identifier}` });
    await selectItem(item.identifier);
  } catch (error) {
    commentPosting = false;
    commentError = errorText(error);
    paintDetail();
  }
};

const inlineFieldLabel = (field: EditableField): string => {
  switch (field) {
    case 'summary': return 'Summary';
    case 'description': return 'Description';
    case 'assignee': return 'Assignee';
    case 'priority': return 'Priority';
    case 'labels': return 'Labels';
    case 'dueDate': return 'Due date';
    case 'components': return 'Components';
    case 'fixVersions': return 'Fix versions';
    case 'storyPoints': return 'Story points';
  }
};

const inlineFieldValue = (meta: EditMeta, field: InlineField): string => {
  switch (field) {
    case 'summary': return meta.summary;
    case 'description': return meta.description;
    case 'priority': return meta.priority;
    case 'dueDate': return meta.dueDate;
    case 'storyPoints': return meta.storyPoints?.value ?? '';
  }
};

const isPopoverField = (field: EditableField): field is PopoverField =>
  field === 'assignee' || field === 'labels' || field === 'components' || field === 'fixVersions';

const loadInlineMeta = async (item: GuestTrackerItem): Promise<EditMeta | null> => {
  if (inlineMetaKey === item.identifier && inlineMeta) return inlineMeta;
  try {
    const meta = await serviceCall<EditMeta>('/edit/meta', {
      identifier: item.identifier,
      issueUrl: item.url,
    });
    inlineMetaKey = item.identifier;
    inlineMeta = meta;
    return meta;
  } catch (error) {
    await host.toast({ kind: 'error', message: errorText(error) }).catch(() => {});
    return null;
  }
};

const cancelInlineEdit = (): void => {
  if (inlineSaving) return;
  inlineEdit = null;
  inlineError = null;
  paintDetail();
};

const openInlineEdit = async (item: GuestTrackerItem, field: InlineField): Promise<void> => {
  if (!connected || !selected || inlineSaving) return;
  const meta = await loadInlineMeta(item);
  if (!meta || !selected || selected.identifier !== item.identifier) return;
  if (!meta.editable[field]) {
    await host.toast({ kind: 'error', message: `${inlineFieldLabel(field)} is not editable for this issue.` }).catch(() => {});
    return;
  }
  inlineEdit = { field, value: inlineFieldValue(meta, field), meta };
  inlineError = null;
  paintDetail();
  setTimeout(() => {
    detailScroll.querySelector<HTMLElement>('[data-inline-input="true"]')?.focus();
  }, 0);
};

const saveInlineEdit = async (): Promise<void> => {
  if (!selected || !inlineEdit || inlineSaving) return;
  const item = selected;
  const edit = inlineEdit;
  inlineSaving = true;
  inlineError = null;
  paintDetail();
  try {
    await serviceCall<{ identifier: string; updated: boolean }>('/edit/update', {
      identifier: item.identifier,
      issueUrl: item.url,
      fields: { [edit.field]: edit.value },
    });
    inlineSaving = false;
    inlineEdit = null;
    inlineError = null;
    inlineMeta = null;
    inlineMetaKey = null;
    metaFailed.delete(item.identifier);
    previewCache.clear();
    await host.toast({ kind: 'success', message: `Updated ${inlineFieldLabel(edit.field).toLowerCase()}` });
    await read(false);
    await selectItem(item.identifier);
  } catch (error) {
    inlineSaving = false;
    inlineError = errorText(error);
    paintDetail();
  }
};

const applyFieldUpdate = async (
  item: GuestTrackerItem,
  field: EditableField,
  value: unknown,
  label = inlineFieldLabel(field).toLowerCase(),
): Promise<void> => {
  await serviceCall<{ identifier: string; updated: boolean }>('/edit/update', {
    identifier: item.identifier,
    issueUrl: item.url,
    fields: { [field]: value },
  });
  inlineMeta = null;
  inlineMetaKey = null;
  previewCache.clear();
  await host.toast({ kind: 'success', message: `Updated ${label}` });
  await read(false);
  await selectItem(item.identifier);
};

const serverKeyOf = (item: GuestTrackerItem): string => {
  try {
    const url = new URL(item.url);
    const lower = url.pathname.toLowerCase();
    const browse = lower.indexOf('/browse/');
    return `${url.origin}${browse >= 0 ? url.pathname.slice(0, browse) : ''}`;
  } catch {
    return item.url;
  }
};

const loadCurrentUser = async (item: GuestTrackerItem): Promise<{ username: string; name: string } | null> => {
  const key = serverKeyOf(item);
  if (currentUser && currentUserKey === key) return currentUser;
  try {
    const answer = await serviceCall<{ user: { username: string; name: string } }>('/edit/me', { issueUrl: item.url });
    currentUser = answer.user;
    currentUserKey = key;
    return currentUser;
  } catch {
    return null;
  }
};

const openPopoverField = async (item: GuestTrackerItem, field: PopoverField, anchor: HTMLElement): Promise<void> => {
  if (!connected || !selected) return;
  const meta = await loadInlineMeta(item);
  if (!meta || !selected || selected.identifier !== item.identifier) return;
  if (!meta.editable[field]) {
    await host.toast({ kind: 'error', message: `${inlineFieldLabel(field)} is not editable for this issue.` }).catch(() => {});
    return;
  }
  if (field === 'assignee') {
    await loadPeopleCatalog();
    const me = await loadCurrentUser(item);
    const meLower = me?.username.toLowerCase() ?? null;
    const currentLower = meta.assignee.toLowerCase();
    const pinned: ChoiceOption[] = [];
    if (me) {
      pinned.push({
        id: '__me__',
        label: 'Assigned to me',
        hint: me.name,
        selected: meta.assignee !== '' && currentLower === meLower,
      });
    }
    pinned.push({ id: '__unassigned__', label: 'Unassigned', selected: meta.assignee === '' });

    const recentOptions: ChoiceOption[] = [];
    const seenPeople = new Set<string>();
    if (meLower) seenPeople.add(`user:${meLower}`);
    for (const person of recentPeople) {
      const id = `user:${person.username}`;
      if (seenPeople.has(id.toLowerCase())) continue;
      seenPeople.add(id.toLowerCase());
      recentOptions.push({
        id,
        label: person.name,
        hint: person.username,
        selected: meta.assignee !== '' && person.username.toLowerCase() === currentLower,
      });
      if (recentOptions.length >= 5) break;
    }
    const peopleOptions: ChoiceOption[] = peopleCatalog
      .filter((option) => option.id.startsWith('user:'))
      .filter((option) => !seenPeople.has(option.id.toLowerCase()))
      .map((option) => ({
        ...option,
        selected: meta.assignee !== '' && option.id.slice(5).toLowerCase() === currentLower,
      }));
    if (meta.assignee !== '' && !pinned.some((option) => option.selected)
      && !recentOptions.some((option) => option.selected)
      && !peopleOptions.some((option) => option.selected)) {
      peopleOptions.unshift({
        id: `user:${meta.assignee}`,
        label: meta.assigneeLabel ?? meta.assignee,
        hint: meta.assignee,
        selected: true,
      });
    }
    const options: ChoiceOption[] = [];
    const pushGroup = (id: string, label: string, entries: ChoiceOption[]): void => {
      if (entries.length === 0) return;
      options.push({ id: `group:${id}`, label, disabled: true }, ...entries);
    };
    pushGroup('pinned', 'Pinned', pinned);
    pushGroup('recent', 'Recently used', recentOptions);
    pushGroup('people', 'People', peopleOptions);

    openChoicePopover({
      anchor,
      placeholder: 'Search people',
      emptyText: 'No people found',
      options,
      remoteSearch: async (query) => {
        const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
        if (!issueUrl) return [];
        const tokens = query.trim().split(/\s+/).filter((token) => token !== '');
        const remoteQuery = tokens.length > 1
          ? [...tokens].sort((left, right) => right.length - left.length)[0] ?? query.trim()
          : query.trim();
        if (remoteQuery === '') return [];
        try {
          const answer = await serviceCall<{ people: Array<{ username: string; name: string }> }>('/edit/people', {
            issueUrl,
            ...peopleProjectParam(),
            query: remoteQuery,
          });
          const incoming = personOptionsFrom(answer.people);
          if (incoming.length > 0) {
            peopleCatalog = mergePersonOptions(peopleCatalog, incoming);
            updatePeopleSelect();
          }
          return incoming.map((option) => ({
            ...option,
            selected: meta.assignee !== '' && option.id.slice(5).toLowerCase() === currentLower,
          }));
        } catch {
          return [];
        }
      },
      onPick: (option) => {
        let username = '';
        let personName = '';
        if (option.id === '__unassigned__') {
          username = '';
        } else if (option.id === '__me__') {
          if (!me) return;
          username = me.username;
          personName = me.name;
        } else {
          username = option.id.replace(/^user:/, '');
          personName = option.label;
        }
        if (username !== '' && (!me || username.toLowerCase() !== me.username.toLowerCase())) {
          recentPeople = rememberRecentPerson(recentPeople, { username, name: personName || username });
          void persistRecentPeople();
        }
        void applyFieldUpdate(item, 'assignee', username, 'assignee').catch((error) => {
          void host.toast({ kind: 'error', message: errorText(error) }).catch(() => {});
        });
      },
    });
    return;
  }
  if (field === 'labels') {
    const currentLabels = meta.labels.split(',').map((label) => label.trim()).filter((label) => label !== '');
    const isSelected = (label: string): boolean =>
      currentLabels.some((entry) => entry.toLowerCase() === label.toLowerCase());
    const known = new Map<string, string>();
    for (const label of currentLabels) known.set(label.toLowerCase(), label);
    for (const loaded of items) {
      for (const label of loaded.labels ?? []) {
        if (label.name.trim() !== '') known.set(label.name.toLowerCase(), label.name);
      }
    }
    const options: ChoiceOption[] = [...known.values()]
      .sort((left, right) => left.localeCompare(right))
      .map((label) => ({ id: label, label, selected: isSelected(label) }));
    openChoicePopover({
      anchor,
      placeholder: 'Search labels',
      emptyText: 'No labels found',
      multi: true,
      allowCreate: true,
      options,
      remoteSearch: async (query) => {
        const issueUrl = item.url ?? knownIssueUrl;
        if (!issueUrl || query.trim() === '') return [];
        try {
          const answer = await serviceCall<{ labels: string[] }>('/edit/labels', {
            issueUrl,
            identifier: item.identifier,
            query: query.trim(),
          });
          return answer.labels
            .filter((label) => label.trim() !== '')
            .map((label) => ({ id: label, label, selected: isSelected(label) }));
        } catch {
          return [];
        }
      },
      onSave: async (selectedIds) => {
        await applyFieldUpdate(item, 'labels', selectedIds, 'labels');
      },
    });
    return;
  }
  const isComponents = field === 'components';
  const source = isComponents ? meta.components : meta.fixVersions;
  const options: ChoiceOption[] = source.options.map((option) => ({
    id: option.id,
    label: option.name,
    selected: source.selected.includes(option.id),
  }));
  openChoicePopover({
    anchor,
    placeholder: isComponents ? 'Search components' : 'Search fix versions',
    emptyText: isComponents ? 'No components found' : 'No fix versions found',
    multi: true,
    options,
    onSave: async (selectedIds) => {
      await applyFieldUpdate(item, field, selectedIds, isComponents ? 'components' : 'fix versions');
    },
  });
};

const openStateMenu = async (item: GuestTrackerItem, anchor: HTMLElement): Promise<void> => {
  if (!connected) return;
  try {
    const answer = await serviceCall<{
      identifier: string;
      transitions: Array<{ id: string; name: string; toId: string | null; toName: string; toCategory: string | null }>;
    }>('/edit/transitions', { identifier: item.identifier, issueUrl: item.url });
    const currentId = item.state?.id ?? null;
    const seen = new Set<string>();
    const options: ChoiceOption[] = [];
    for (const transition of answer.transitions) {
      if (currentId !== null && transition.toId === currentId) continue;
      const key = transition.toId ?? transition.id;
      if (seen.has(key)) continue;
      seen.add(key);
      options.push({
        id: transition.id,
        label: transition.toName,
        ...(transition.name !== transition.toName ? { hint: transition.name } : {}),
        category: transition.toCategory,
      });
    }
    if (options.length === 0) {
      await host.toast({ kind: 'info', message: 'No workflow transitions are available for this issue.' }).catch(() => {});
      return;
    }
    openChoicePopover({
      anchor,
      placeholder: 'Search states',
      emptyText: 'No transitions found',
      options,
      variant: 'state',
      searchable: options.length > 8,
      renderIcon: (option) => stateGlyphSvg(option.category),
      onPick: (option) => {
        void (async () => {
          try {
            await serviceCall<{ identifier: string; transitioned: boolean }>('/edit/transition', {
              identifier: item.identifier,
              issueUrl: item.url,
              transitionId: option.id,
            });
            previewCache.clear();
            await host.toast({ kind: 'success', message: `Moved ${item.identifier} to ${option.label}` });
            await read(false);
            await selectItem(item.identifier);
          } catch (error) {
            await host.toast({ kind: 'error', message: errorText(error) }).catch(() => {});
          }
        })();
      },
    });
  } catch (error) {
    await host.toast({ kind: 'error', message: errorText(error) }).catch(() => {});
  }
};

const fieldPencilButton = (label: string, onClick: (anchor: HTMLButtonElement) => void): HTMLButtonElement => {
  const button = el('button', 'oc-field-pencil') as HTMLButtonElement;
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(svgNode(PENCIL_ICON));
  button.addEventListener('click', () => onClick(button));
  return button;
};

const inlineFieldForRow = (row: ReturnType<typeof detailMetaRows>[number]): EditableField | null => {
  if (row.kind === 'assignee') return 'assignee';
  if (row.kind === 'labels') return 'labels';
  if (row.kind !== 'text') return null;
  if (row.fieldId === 'components') return 'components';
  if (row.fieldId === 'fix-version') return 'fixVersions';
  if (row.fieldId === 'story-points') return 'storyPoints';
  if (row.fieldId === 'due-date' || row.label === 'Due date') return 'dueDate';
  if (row.fieldId === 'priority' || row.label === 'Priority') return 'priority';
  return null;
};

const renderInlineFieldEditor = (field: InlineField, edit: InlineEdit): HTMLElement => {
  const wrap = el('div', field === 'summary' ? 'oc-inline-field oc-inline-title' : 'oc-inline-field');
  const setValue = (value: string): void => {
    if (inlineEdit && inlineEdit.field === field) inlineEdit.value = value;
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelInlineEdit();
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void saveInlineEdit();
    }
  };
  const actions = el('div', 'oc-inline-actions');
  mountButton(actions, {
    label: 'Save',
    size: 'xs',
    loading: inlineSaving,
    onClick: () => void saveInlineEdit(),
  });
  mountButton(actions, {
    label: 'Cancel',
    variant: 'ghost',
    size: 'xs',
    disabled: inlineSaving,
    onClick: () => cancelInlineEdit(),
  });
  if (field === 'description') {
    const fieldWrap = el('div');
    wrap.append(fieldWrap);
    mountTextField(fieldWrap, {
      label: 'Description',
      value: edit.value,
      multiline: true,
      rows: 8,
      placeholder: 'Markdown',
      helper: 'Markdown is converted to Jira wiki markup on save.',
      disabled: inlineSaving,
      onChange: setValue,
    });
    const area = fieldWrap.querySelector('textarea');
    if (area) {
      area.dataset.inlineInput = 'true';
      area.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelInlineEdit();
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void saveInlineEdit();
        }
      });
    }
    if (inlineError) wrap.append(el('p', 'oc-inline-error', inlineError));
    wrap.append(actions);
    return wrap;
  }
  const row = el('div', 'oc-inline-row');
  if (field === 'priority') {
    const select = el('select', 'oc-sdk-input') as HTMLSelectElement;
    select.dataset.inlineInput = 'true';
    select.disabled = inlineSaving;
    for (const option of edit.meta.priorityOptions) {
      const node = document.createElement('option');
      node.value = option.id;
      node.textContent = option.name;
      if (option.id === edit.value) node.selected = true;
      select.append(node);
    }
    select.addEventListener('change', () => setValue(select.value));
    select.addEventListener('keydown', onKeyDown);
    row.append(select);
  } else {
    const input = el('input', 'oc-sdk-input') as HTMLInputElement;
    input.type = 'text';
    input.value = edit.value;
    input.disabled = inlineSaving;
    input.dataset.inlineInput = 'true';
    input.placeholder = field === 'storyPoints'
      ? 'Number'
      : (field === 'dueDate' ? 'YYYY-MM-DD' : 'Summary');
    if (field === 'storyPoints') input.title = 'Leave blank to clear';
    input.addEventListener('input', () => setValue(input.value));
    input.addEventListener('keydown', onKeyDown);
    row.append(input);
  }
  row.append(actions);
  wrap.append(row);
  if (inlineError) wrap.append(el('p', 'oc-inline-error', inlineError));
  return wrap;
};

const syncPencilVisibility = (): void => {
  const meta = selected && inlineMetaKey === selected.identifier ? inlineMeta : null;
  for (const entry of pencilEntries) {
    const editable = meta !== null && meta.editable[entry.field] === true;
    entry.button.classList.toggle('oc-hidden', !editable);
  }
};

const ensureEditMeta = async (item: GuestTrackerItem): Promise<void> => {
  if (!connected) return;
  if (inlineMetaKey === item.identifier && inlineMeta) {
    syncPencilVisibility();
    return;
  }
  if (metaFailed.has(item.identifier)) {
    syncPencilVisibility();
    return;
  }
  let pending = metaRequests.get(item.identifier);
  if (!pending) {
    pending = serviceCall<EditMeta>('/edit/meta', {
      identifier: item.identifier,
      issueUrl: item.url,
    }).then((meta) => {
      if (selected && selected.identifier === item.identifier) {
        inlineMetaKey = item.identifier;
        inlineMeta = meta;
        metaFailed.delete(item.identifier);
        syncPencilVisibility();
      }
      return meta;
    }).catch(() => {
      metaFailed.add(item.identifier);
      return null;
    }).finally(() => {
      metaRequests.delete(item.identifier);
      if (selected?.identifier === item.identifier) syncPencilVisibility();
    });
    metaRequests.set(item.identifier, pending);
  }
  await pending;
};

const closeMentionMenu = (): void => {
  if (mentionTimer) {
    clearTimeout(mentionTimer);
    mentionTimer = null;
  }
  mentionSeq += 1;
  const popup = mentionPopup;
  mentionPopup = null;
  mentionState = null;
  popup?.close();
};

const foldSearchText = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const filterMentionOptions = (options: readonly PersonOption[], query: string): MentionOption[] => {
  const needle = foldSearchText(query.trim());
  return options
    .filter((option) => {
      if (needle === '') return true;
      const text = foldSearchText(`${option.label} ${option.hint ?? ''} ${option.id.replace(/^user:/, '')}`);
      return text.includes(needle);
    })
    .slice(0, 10)
    .map((option) => ({ id: option.id, label: option.label, ...(option.hint ? { hint: option.hint } : {}) }));
};

const searchPeopleForMention = async (query: string): Promise<PersonOption[]> => {
  const issueUrl = selected?.url ?? items[0]?.url ?? knownIssueUrl;
  if (!issueUrl) return [];
  const tokens = query.trim().split(/\s+/).filter((token) => token !== '');
  const remoteQuery = tokens.length > 1
    ? [...tokens].sort((left, right) => right.length - left.length)[0] ?? query.trim()
    : query.trim();
  if (remoteQuery === '') return [];
  try {
    const answer = await serviceCall<{ people: Array<{ username: string; name: string }> }>('/edit/people', {
      issueUrl,
      ...peopleProjectParam(),
      query: remoteQuery,
    });
    const incoming = personOptionsFrom(answer.people);
    if (incoming.length > 0) {
      peopleCatalog = mergePersonOptions(peopleCatalog, incoming);
      updatePeopleSelect();
    }
    return incoming;
  } catch {
    return [];
  }
};

const resolveMentionPerson = (username: string): MentionPerson => {
  const lower = username.toLowerCase();
  const catalogPerson = peopleCatalog.find((option) => option.id.toLowerCase() === `user:${lower}`);
  if (catalogPerson) return { username, name: catalogPerson.label, avatarUrl: null };
  if (currentUser && currentUser.username.toLowerCase() === lower) {
    return { username, name: currentUser.name, avatarUrl: null };
  }
  const recentPerson = recentPeople.find((person) => person.username.toLowerCase() === lower);
  if (recentPerson) return { username, name: recentPerson.name, avatarUrl: null };
  return { username, name: username, avatarUrl: null };
};

const insertMention = (textarea: HTMLTextAreaElement, option: MentionOption): void => {
  if (!mentionState || !selected) return;
  const username = option.id.startsWith('user:') ? option.id.slice(5) : option.id;
  const caret = textarea.selectionStart ?? commentDraft.length;
  const inserted = insertMentionToken(commentDraft, caret, mentionState.start, option.label);
  commentMentions.set(option.label, username);
  closeMentionMenu();
  textarea.value = inserted.text;
  textarea.focus();
  textarea.setSelectionRange(inserted.caret, inserted.caret);
  commentDraft = inserted.text;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
};

const showMentionMenu = (textarea: HTMLTextAreaElement, start: number, query: string): void => {
  const options = filterMentionOptions(peopleCatalog, query);
  mentionState = { start, query, options, active: 0 };
  if (!mentionPopup) {
    mentionPopup = openMentionPopup({
      anchor: textarea,
      options,
      activeIndex: 0,
      emptyText: 'No people found',
      onPick: (option) => insertMention(textarea, option),
      onClose: () => {
        mentionPopup = null;
        mentionState = null;
      },
    });
  } else {
    mentionPopup.update(options, 0);
  }
  const seq = ++mentionSeq;
  if (mentionTimer) clearTimeout(mentionTimer);
  mentionTimer = setTimeout(async () => {
    if (seq !== mentionSeq || !mentionState) return;
    let incoming: PersonOption[] = [];
    if (query === '') {
      if (peopleCatalog.length === 0) {
        incoming = await searchPeopleForMention('');
        if (incoming.length === 0 && knownIssueUrl) {
          await loadPeopleCatalog();
        }
      }
    } else {
      incoming = await searchPeopleForMention(query);
    }
    if (seq !== mentionSeq || !mentionState) return;
    const merged = incoming.length > 0 ? mergePersonOptions(peopleCatalog, incoming) : peopleCatalog;
    const nextOptions = filterMentionOptions(merged, mentionState.query);
    mentionState.options = nextOptions;
    mentionState.active = Math.min(mentionState.active, Math.max(0, nextOptions.length - 1));
    mentionPopup?.update(nextOptions, mentionState.active);
  }, 180);
};

const revokeAttachmentUrls = (): void => {
  for (const url of attachmentObjectUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore URLs created before the panel could release them.
    }
  }
  attachmentObjectUrls = [];
};

const closeLightbox = (): void => {
  if (lightboxCleanup) {
    const cleanup = lightboxCleanup;
    lightboxCleanup = null;
    cleanup();
  }
};

const openAttachmentLightbox = (src: string, attachment: AttachmentInfo, item: GuestTrackerItem): void => {
  closeLightbox();
  const overlay = el('div', 'oc-lightbox');
  overlay.tabIndex = -1;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', `Attachment preview: ${attachment.filename}`);
  const image = document.createElement('img');
  image.src = src;
  image.alt = attachment.filename;
  const bar = el('div', 'oc-lightbox-bar');
  bar.append(el('span', 'oc-lightbox-name', attachment.filename));
  const open = el('button', 'oc-lightbox-action', 'Open in Jira') as HTMLButtonElement;
  open.type = 'button';
  open.addEventListener('click', () => {
    if (item.url) void host.openUrl(attachment.url);
  });
  const close = el('button', 'oc-lightbox-action', 'Close') as HTMLButtonElement;
  close.type = 'button';
  close.addEventListener('click', () => closeLightbox());
  bar.append(open, close);
  overlay.append(image, bar);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeLightbox();
  });
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeLightbox();
    }
  };
  document.addEventListener('keydown', onKey, true);
  lightboxCleanup = () => {
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
  };
  document.body.append(overlay);
  overlay.focus();
};

const decodeBase64 = (value: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

const paintAttachmentRows = (
  attachments: AttachmentInfo[],
  body: HTMLElement,
  item: GuestTrackerItem,
  seq: number,
): void => {
  const imageBudget = { left: 12 };
  for (const attachment of attachments) {
    const row = el('div', 'oc-attachment-row');
    const thumbWrap = el('div', 'oc-attachment-thumb-wrap');
    const info = el('div', 'oc-attachment-info');
    info.append(el('div', 'oc-attachment-name', attachment.filename));
    const details = [attachment.mime, formatBytes(attachment.size)].filter((part) => part !== '').join(' · ');
    info.append(el('div', 'oc-attachment-meta', details));
    const open = el('button', 'oc-link-btn oc-attachment-open', 'Open in Jira') as HTMLButtonElement;
    open.type = 'button';
    open.addEventListener('click', () => void host.openUrl(attachment.url));
    row.append(thumbWrap, info, open);
    body.append(row);

    const canPreview = isImageMime(attachment.mime) && attachment.size <= 4_000_000 && imageBudget.left > 0;
    if (!canPreview) {
      const ext = /\.([a-z0-9]{1,5})$/i.exec(attachment.filename)?.[1] ?? 'FILE';
      thumbWrap.append(el('span', 'oc-attachment-file-tag', ext.toUpperCase()));
      continue;
    }
    imageBudget.left -= 1;
    const img = document.createElement('img');
    img.className = 'oc-attachment-thumb';
    img.alt = attachment.filename;
    img.loading = 'lazy';
    const showFallback = (): void => {
      if (!thumbWrap.isConnected) return;
      const ext = /\.([a-z0-9]{1,5})$/i.exec(attachment.filename)?.[1] ?? 'FILE';
      thumbWrap.replaceChildren(el('span', 'oc-attachment-file-tag', ext.toUpperCase()));
      thumbWrap.classList.remove('oc-clickable');
    };
    img.addEventListener('error', showFallback);
    void serviceCall<{ id: string; mime: string; size: number; base64: string }>('/edit/attachment', {
      identifier: item.identifier,
      issueUrl: item.url,
      attachmentId: attachment.id,
    }).then((payload) => {
      if (seq !== attachmentSeq || !thumbWrap.isConnected) return;
      const bytes = decodeBase64(payload.base64);
      const blob = new Blob([bytes], { type: payload.mime || attachment.mime });
      const objectUrl = URL.createObjectURL(blob);
      attachmentObjectUrls.push(objectUrl);
      img.src = objectUrl;
      thumbWrap.replaceChildren(img);
      thumbWrap.classList.add('oc-clickable');
      thumbWrap.title = `Preview ${attachment.filename}`;
      thumbWrap.addEventListener('click', () => openAttachmentLightbox(objectUrl, attachment, item));
    }).catch(() => {
      showFallback();
    });
  }
};

const loadAttachments = async (
  item: GuestTrackerItem,
  section: HTMLElement,
  title: HTMLElement,
  body: HTMLElement,
  seq: number,
): Promise<void> => {
  if (!connected || !item.url) return;
  try {
    const answer = await serviceCall<{ identifier: string; attachments: AttachmentInfo[] }>('/edit/attachments', {
      identifier: item.identifier,
      issueUrl: item.url,
    });
    if (seq !== attachmentSeq || !section.isConnected || selected?.identifier !== item.identifier) return;
    if (answer.attachments.length === 0) return;
    section.classList.remove('oc-hidden');
    title.append(el('span', 'oc-section-count', String(answer.attachments.length)));
    paintAttachmentRows(answer.attachments, body, item, seq);
  } catch {
    // Attachments need the editing token; leave the Markdown attachment links usable.
  }
};

const paintDetail = (): void => {
  closeMentionMenu();
  closeLightbox();
  attachmentSeq += 1;
  const detailSeq = attachmentSeq;
  revokeAttachmentUrls();
  pencilEntries = [];
  detailScroll.replaceChildren();
  detailFooter.replaceChildren();
  detailFooter.classList.add('oc-hidden');
  if (!selected) {
    detailPane.classList.add('oc-hidden');
    if (connected) listPane.classList.remove('oc-hidden');
    return;
  }
  detailPane.classList.remove('oc-hidden');
  listPane.classList.add('oc-hidden');

  const item = selected;
  const top = el('div', 'oc-detail-top');
  mountButton(top, {
    label: 'Back',
    variant: 'ghost',
    size: 'xs',
    onClick: () => {
      selected = null;
      inlineEdit = null;
      inlineError = null;
      inlineSaving = false;
      paintDetail();
      paintList();
      if (connected) listPane.classList.remove('oc-hidden');
    },
  });
  const keyWrap = el('div', 'oc-detail-key');
  if (item.state?.name) {
    const stateButton = el('button', 'oc-state-pill-button') as HTMLButtonElement;
    stateButton.type = 'button';
    stateButton.title = 'Change state';
    stateButton.setAttribute('aria-label', `Change state (currently ${item.state.name})`);
    stateButton.style.setProperty('--oc-state-color', stateLook(item.state.category).color);
    stateButton.append(statePill(item.state.category, item.state.name), svgNode(CHEVRON_DOWN_ICON, 'oc-state-pill-chevron'));
    stateButton.addEventListener('click', () => void openStateMenu(item, stateButton));
    keyWrap.append(stateButton);
  }
  keyWrap.append(el('span', 'oc-detail-key-code', item.identifier));
  top.append(keyWrap);
  const registerPencil = (field: EditableField, button: HTMLButtonElement): HTMLButtonElement => {
    pencilEntries.push({ field, button });
    return button;
  };
  const headActions = el('div', 'oc-detail-head-actions');
  registerPencil('summary', iconButton(headActions, 'Edit title', PENCIL_ICON, () => void openInlineEdit(item, 'summary')));
  iconButton(headActions, 'Refresh issue', REFRESH_ICON, () => {
    previewCache.clear();
    inlineMeta = null;
    inlineMetaKey = null;
    metaFailed.delete(item.identifier);
    void selectItem(item.identifier);
  });
  iconButton(headActions, 'Copy issue link', COPY_ICON, () => void copyIssueLink());
  if (item.url) {
    const provider = el('button', 'oc-provider-link') as HTMLButtonElement;
    provider.type = 'button';
    provider.title = 'Open in Jira Data Center';
    provider.append(el('span', 'oc-provider-label', 'Jira Data Center'), svgNode(EXTERNAL_ICON));
    provider.addEventListener('click', () => {
      if (item.url) void host.openUrl(item.url);
    });
    headActions.append(provider);
  }
  top.append(headActions);
  detailScroll.append(top);
  if (inlineEdit?.field === 'summary') {
    detailScroll.append(renderInlineFieldEditor('summary', inlineEdit));
  } else {
    detailScroll.append(el('h2', 'oc-detail-title', item.title));
  }

  const editButtonFor = (field: EditableField): HTMLButtonElement => registerPencil(field, fieldPencilButton(
    `Edit ${inlineFieldLabel(field).toLowerCase()}`,
    (anchor) => {
      if (isPopoverField(field)) void openPopoverField(item, field, anchor);
      else void openInlineEdit(item, field);
    },
  ));
  const rows = el('dl', 'oc-detail-rows');
  for (const row of detailMetaRows(item)) {
    const dt = el('dt', undefined, row.label);
    const dd = el('dd');
    const editableField = inlineFieldForRow(row);
    if (editableField && !isPopoverField(editableField) && inlineEdit?.field === editableField) {
      dd.append(renderInlineFieldEditor(editableField, inlineEdit));
      rows.append(dt, dd);
      continue;
    }
    if (row.kind === 'parent') {
      dd.append(relatedButton(row.item, (id) => void selectItem(id)));
    } else if (row.kind === 'assignee') {
      const valueWrap = el('span', 'oc-meta-value');
      if (row.name) valueWrap.append(personNode(row.name, row.avatarUrl));
      else valueWrap.append(el('span', 'oc-muted', 'Unassigned'));
      if (editableField) valueWrap.append(editButtonFor(editableField));
      dd.append(valueWrap);
    } else if (row.kind === 'labels') {
      const valueWrap = el('span', 'oc-meta-value');
      if (row.labels.length > 0) {
        const wrap = el('span', 'oc-labels');
        for (const label of row.labels) {
          const chip = el('span', 'oc-label');
          chip.append(el('span', 'oc-label-dot'), el('span', undefined, label));
          wrap.append(chip);
        }
        valueWrap.append(wrap);
      } else {
        valueWrap.append(el('span', 'oc-muted', 'None'));
      }
      if (editableField) valueWrap.append(editButtonFor(editableField));
      dd.append(valueWrap);
    } else {
      const valueWrap = el('span', 'oc-meta-value');
      valueWrap.append(el('span', row.value === 'None' ? 'oc-muted' : undefined, row.value));
      if (editableField) valueWrap.append(editButtonFor(editableField));
      dd.append(valueWrap);
    }
    rows.append(dt, dd);
  }
  const branchHint = branchHintFor(item);
  rows.append(el('dt', undefined, 'Branch'));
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
  rows.append(branchDd);
  detailScroll.append(rows);

  const descriptionWrap = el('div', 'oc-description-wrap');
  if (inlineEdit?.field === 'description') {
    descriptionWrap.append(renderInlineFieldEditor('description', inlineEdit));
  } else {
    const description = (item.description ?? '').trim();
    if (description !== '') {
      const body = el('div', 'oc-description oc-md');
      body.append(renderMarkdown(document, description));
      decorateMentionLinks(body, resolveMentionPerson);
      descriptionWrap.append(body);
    } else {
      descriptionWrap.append(el('p', 'oc-muted', 'No description.'));
    }
    descriptionWrap.append(registerPencil('description', fieldPencilButton('Edit description', () => void openInlineEdit(item, 'description'))));
  }
  detailScroll.append(descriptionWrap);

  const attachmentsSection = el('section', 'oc-detail-section oc-hidden');
  const attachmentsTitle = el('h3', 'oc-detail-section-title', 'Attachments');
  const attachmentsBody = el('div', 'oc-attachments');
  attachmentsSection.append(attachmentsTitle, attachmentsBody);
  detailScroll.append(attachmentsSection);

  const children = item.children ?? [];
  if (children.length > 0) {
    const section = el('section', 'oc-detail-section');
    const title = el('h3', 'oc-detail-section-title', 'Sub-issues');
    const progress = childrenProgress(item);
    if (progress) {
      title.append(el('span', 'oc-section-count', progress.more ? `${progress.total}+` : `${progress.done}/${progress.total}`));
    }
    section.append(title);
    const childList = el('ul', 'oc-children');
    for (const child of children) {
      const row = el('li');
      row.append(relatedButton(child, (id) => void selectItem(id)));
      childList.append(row);
    }
    section.append(childList);
    if (item.childrenMore && item.url) {
      const openAll = el('button', 'oc-link-btn', 'Open all sub-issues in Jira') as HTMLButtonElement;
      openAll.type = 'button';
      openAll.addEventListener('click', () => {
        if (item.url) void host.openUrl(item.url);
      });
      section.append(openAll);
    }
    detailScroll.append(section);
  }

  const comments = item.comments ?? [];
  const section = el('section', 'oc-detail-section');
  const title = el('h3', 'oc-detail-section-title', 'Comments');
  if (comments.length > 0) title.append(el('span', 'oc-section-count', commentsCountLabel(comments.length)));
  section.append(title);
  if (comments.length === 0) {
    section.append(el('p', 'oc-muted', 'No comments yet.'));
  } else {
    const commentList = el('div', 'oc-comments');
    for (const comment of comments) {
      const article = el('article', 'oc-comment');
      const head = el('div', 'oc-comment-head');
      head.append(personNode(comment.author?.name ?? 'Unknown', comment.author?.avatarUrl ?? null));
      const time = ageOf(comment.createdAt ?? undefined);
      if (time !== '') head.append(el('span', 'oc-comment-time', time));
      article.append(head);
      const body = el('div', 'oc-comment-body oc-md');
      body.append(renderMarkdown(document, comment.body ?? ''));
      decorateMentionLinks(body, resolveMentionPerson);
      article.append(body);
      commentList.append(article);
    }
    section.append(commentList);
  }
  if (connected) {
    const form = el('div', 'oc-comment-form');
    if (commentError) form.append(el('p', 'oc-edit-error', commentError));
    const fieldWrap = el('div');
    form.append(fieldWrap);
    let postHandle: ReturnType<typeof mountButton>;
    mountTextField(fieldWrap, {
      label: 'Leave a comment',
      value: commentDraft,
      multiline: true,
      rows: 3,
      placeholder: 'Write a comment in Markdown — @ to mention',
      helper: 'Markdown is converted to Jira wiki markup when posted.',
      disabled: commentPosting,
      onChange: (value) => {
        commentDraft = value;
        postHandle.update({ disabled: commentPosting || value.trim() === '' });
      },
    });
    const mentionPreview = el('div', 'oc-mention-preview oc-hidden');
    form.append(mentionPreview);
    const paintCommentMentions = (): void => {
      for (const name of [...commentMentions.keys()]) {
        if (!commentDraft.includes(`@${name}`)) commentMentions.delete(name);
      }
      mentionPreview.replaceChildren();
      if (commentMentions.size === 0) {
        mentionPreview.classList.add('oc-hidden');
        return;
      }
      mentionPreview.classList.remove('oc-hidden');
      mentionPreview.append(el('span', 'oc-chip-label', 'Mentions'));
      for (const [name, username] of commentMentions) {
        const person = resolveMentionPerson(username);
        const chip = el('span', 'oc-mention-chip');
        chip.title = `${name} (${username})`;
        chip.append(avatarNode(person.name, person.avatarUrl ?? null, 'oc-avatar-sm'), el('span', 'oc-mention-chip-name', `@${person.name}`));
        mentionPreview.append(chip);
      }
    };
    paintCommentMentions();
    const commentTextarea = fieldWrap.querySelector('textarea');
    if (commentTextarea) {
      const area = commentTextarea;
      area.addEventListener('input', () => {
        paintCommentMentions();
        const caret = area.selectionStart ?? commentDraft.length;
        const match = mentionQueryAtCaret(commentDraft, caret);
        if (!match) {
          closeMentionMenu();
          return;
        }
        showMentionMenu(area, match.start, match.query);
      });
      area.addEventListener('keydown', (event) => {
        if (!mentionState) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const count = mentionState.options.length;
          if (count === 0) return;
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          mentionState.active = (mentionState.active + delta + count) % count;
          mentionPopup?.update(mentionState.options, mentionState.active);
        } else if (event.key === 'Enter' || event.key === 'Tab') {
          if (mentionState.options.length === 0) return;
          event.preventDefault();
          const option = mentionState.options[mentionState.active] ?? mentionState.options[0];
          if (option) insertMention(area, option);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          closeMentionMenu();
        }
      });
    }
    const actions = el('div', 'oc-comment-actions');
    postHandle = mountButton(actions, {
      label: 'Post comment',
      size: 'xs',
      loading: commentPosting,
      disabled: commentPosting || commentDraft.trim() === '',
      onClick: () => void postComment(item),
    });
    form.append(actions);
    section.append(form);
  }
  detailScroll.append(section);

  detailFooter.replaceChildren();
  detailFooter.classList.remove('oc-hidden');
  mountButton(detailFooter, {
    label: 'Start work',
    variant: 'default',
    size: 'xs',
    disabled: !connected,
    onClick: () => void startWork(),
  });
  mountButton(detailFooter, {
    label: 'Link to chat',
    variant: 'outline',
    size: 'xs',
    disabled: !connected,
    onClick: () => {
      if (!connected || !selected) return;
      void host.attach(chipOf(selected)).catch(() => {
        if (selected) void host.compose({ text: selected.url, mode: 'append' });
      });
    },
  });
  mountButton(detailFooter, {
    label: 'Summarize',
    variant: 'ghost',
    size: 'xs',
    disabled: !selected,
    onClick: () => void summarizeToChat(),
  });
  syncPencilVisibility();
  void ensureEditMeta(item);
  void loadAttachments(item, attachmentsSection, attachmentsTitle, attachmentsBody, detailSeq);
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
    const personUsername = selectedPersonUsername();
    const personClause = personUsername === null ? null : `assignee = "${escapeJqlValue(personUsername)}"`;
    const requestQuery = personClause === null
      ? query
      : (query !== null && query.trim() !== '' ? `${query} ${personClause}` : personClause);
    const peopleMode = peopleFilter === 'created'
      ? 'created'
      : (peopleFilter === 'any' || personUsername !== null ? 'any' : 'me');
    const answer = await host.tracker.list({
      ...(requestQuery !== null ? { query: requestQuery } : {}),
      ...(append && cursor !== null ? { cursor } : {}),
      state: stateFilter,
      people: peopleMode,
      priority: 'all',
      ...(projectFilter !== null ? { containerId: projectFilter } : {}),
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
    if (items[0]?.url) knownIssueUrl = items[0].url;
    absorbProjectsFromItems();
    void loadProjectCatalog();
    void loadPeopleCatalog();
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
  inlineEdit = null;
  inlineError = null;
  inlineSaving = false;
  commentDraft = '';
  commentMentions.clear();
  commentPosting = false;
  commentError = null;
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
        inlineEdit = null;
        inlineError = null;
        inlineSaving = false;
        inlineMeta = null;
        inlineMetaKey = null;
        commentDraft = '';
        commentMentions.clear();
        commentPosting = false;
        commentError = null;
      }
      if (!selected) {
        inlineEdit = null;
        inlineError = null;
        showError(`Jira issue ${identifier} was not found or is not visible.`);
      }
    }
  } catch (error) {
    selected = null;
    inlineEdit = null;
    inlineError = null;
    showError(errorText(error));
  }
  paintDetail();
  paintList();
};

type PaletteItem = { id: string; label: string; hint?: string; group: string; run: () => void };

let paletteClose: (() => void) | null = null;

const closeDetailPane = (): void => {
  selected = null;
  inlineEdit = null;
  inlineError = null;
  inlineSaving = false;
  closeMentionMenu();
  paintDetail();
  paintList();
  if (connected) listPane.classList.remove('oc-hidden');
  listBox.focus();
};

const refreshIssues = (): void => {
  previewCache.clear();
  projectServiceTried = false;
  peopleServiceTried = false;
  if (selected) {
    inlineMeta = null;
    inlineMetaKey = null;
    metaFailed.delete(selected.identifier);
    void selectItem(selected.identifier);
    return;
  }
  void reload();
};

const buildPaletteItems = (): PaletteItem[] => {
  const entries: PaletteItem[] = [];
  const push = (entry: PaletteItem): void => {
    entries.push(entry);
  };
  const iconButtons = Array.from(quickActions.querySelectorAll<HTMLButtonElement>('button'));
  if (connected) {
    const refreshButton = iconButtons.find((button) => (button.getAttribute('aria-label') ?? button.title).toLowerCase().includes('refresh'));
    push({
      id: 'refresh',
      label: 'Refresh issues',
      hint: 'Reload the list',
      group: 'Actions',
      run: () => refreshButton ? refreshButton.click() : refreshIssues(),
    });
  }
  for (const preset of PRESET_DEFS) {
    push({
      id: `preset:${preset.id}`,
      label: preset.label,
      hint: 'Quick filter',
      group: 'Quick filters',
      run: () => void applyPreset(preset.id),
    });
  }
  if (currentFiltersActive()) {
    push({
      id: 'clear-filters',
      label: 'Clear filters',
      hint: 'Reset scope, state, people and search',
      group: 'Actions',
      run: () => clearAllFilters(),
    });
    if (!currentViewIsAlreadySaved()) {
      push({
        id: 'save-view',
        label: 'Save view',
        hint: 'Save the current filters',
        group: 'Actions',
        run: () => openSaveFilter(),
      });
    }
  }
  if (!selected) return entries;
  const item = selected;
  if (item.state?.name && connected) {
    push({
      id: 'change-state',
      label: 'Change state',
      hint: item.state.name,
      group: 'Issue',
      run: () => detailScroll.querySelector<HTMLButtonElement>('.oc-state-pill-button')?.click(),
    });
  }
  const meta = selected && inlineMetaKey === selected.identifier ? inlineMeta : null;
  const priorityLabel = meta?.priorityOptions.find((option) => option.id === meta.priority)?.name ?? '';
  const fieldEntries: Array<{ field: EditableField; label: string; hint: string }> = [
    { field: 'summary', label: 'Edit title', hint: 'Summary' },
    { field: 'description', label: 'Edit description', hint: 'Markdown' },
    { field: 'priority', label: 'Edit priority', hint: priorityLabel },
    { field: 'assignee', label: 'Edit assignee', hint: meta?.assigneeLabel ?? '' },
    { field: 'labels', label: 'Edit labels', hint: meta?.labels ?? '' },
    { field: 'dueDate', label: 'Edit due date', hint: meta?.dueDate ?? '' },
    { field: 'components', label: 'Edit components', hint: '' },
    { field: 'fixVersions', label: 'Edit fix versions', hint: '' },
    { field: 'storyPoints', label: 'Edit story points', hint: meta?.storyPoints?.value ?? '' },
  ];
  for (const entry of fieldEntries) {
    const pencil = pencilEntries.find((candidate) => candidate.field === entry.field && !candidate.button.classList.contains('oc-hidden'));
    if (!pencil || !connected) continue;
    push({
      id: `edit:${entry.field}`,
      label: entry.label,
      ...(entry.hint ? { hint: entry.hint } : {}),
      group: 'Issue',
      run: () => pencil.button.click(),
    });
  }
  if (connected) {
    push({
      id: 'comment',
      label: 'Add comment',
      hint: 'Write below the thread',
      group: 'Actions',
      run: () => {
        const textarea = detailScroll.querySelector<HTMLTextAreaElement>('.oc-comment-form textarea');
        if (!textarea) return;
        textarea.scrollIntoView?.({ block: 'nearest' });
        textarea.focus();
      },
    });
  }
  push({
    id: 'copy-link',
    label: 'Copy issue link',
    hint: item.identifier,
    group: 'Actions',
    run: () => void copyIssueLink(),
  });
  push({
    id: 'copy-branch',
    label: 'Copy branch name',
    hint: branchHintFor(item),
    group: 'Actions',
    run: () => void copyBranch(),
  });
  if (connected) {
    push({
      id: 'start-work',
      label: 'Start work',
      hint: 'Create worktree and session',
      group: 'Actions',
      run: () => void startWork(),
    });
    push({
      id: 'link-chat',
      label: 'Link to chat',
      hint: item.identifier,
      group: 'Actions',
      run: () => {
        if (!connected || !selected) return;
        void host.attach(chipOf(selected)).catch(() => {
          if (selected) void host.compose({ text: selected.url, mode: 'append' });
        });
      },
    });
  }
  push({
    id: 'summarize',
    label: 'Summarize issue to chat',
    hint: item.identifier,
    group: 'Actions',
    run: () => void summarizeToChat(),
  });
  if (item.url) {
    push({
      id: 'open-jira',
      label: 'Open in Jira',
      hint: item.identifier,
      group: 'Actions',
      run: () => {
        if (item.url) void host.openUrl(item.url);
      },
    });
  }
  push({
    id: 'back',
    label: 'Back to issue list',
    hint: 'Escape',
    group: 'Navigation',
    run: () => closeDetailPane(),
  });
  return entries;
};

const openPalette = (): void => {
  if (paletteClose) return;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const allItems = buildPaletteItems();
  let visible = allItems;
  let activeIndex = allItems.length > 0 ? 0 : -1;
  const overlay = el('div', 'oc-palette-overlay');
  const dialog = el('div', 'oc-palette');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Command palette');
  const input = document.createElement('input');
  input.className = 'oc-palette-input';
  input.type = 'text';
  input.placeholder = 'Type a command or quick filter';
  input.setAttribute('aria-label', 'Search commands');
  input.autocomplete = 'off';
  input.spellcheck = false;
  const list = el('div', 'oc-palette-list');
  list.setAttribute('role', 'listbox');
  const hint = el('div', 'oc-palette-hint');
  hint.textContent = '↑↓ navigate · Enter run · Tab cycle · Esc close · / open';
  dialog.append(input, list, hint);
  overlay.append(dialog);

  const close = (): void => {
    if (paletteClose !== close) return;
    paletteClose = null;
    document.removeEventListener('pointerdown', onPointerDown, true);
    overlay.remove();
    if (opener && opener.isConnected) opener.focus();
  };

  const paint = (): void => {
    list.replaceChildren();
    if (visible.length === 0) {
      list.append(el('div', 'oc-palette-empty', 'No matching commands'));
      activeIndex = -1;
      return;
    }
    activeIndex = Math.max(0, Math.min(activeIndex, visible.length - 1));
    let groupName: string | null = null;
    visible.forEach((item, index) => {
      if (item.group !== groupName) {
        groupName = item.group;
        list.append(el('div', 'oc-palette-group', item.group));
      }
      const row = el('button', 'oc-palette-row') as HTMLButtonElement;
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.dataset.active = index === activeIndex ? 'true' : 'false';
      row.dataset.paletteIndex = String(index);
      row.append(el('span', 'oc-palette-row-label', item.label));
      if (item.hint) row.append(el('span', 'oc-palette-row-hint', item.hint));
      row.addEventListener('pointerenter', () => {
        if (activeIndex === index) return;
        activeIndex = index;
        for (const child of Array.from(list.querySelectorAll<HTMLElement>('.oc-palette-row'))) {
          child.dataset.active = child.dataset.paletteIndex === String(index) ? 'true' : 'false';
        }
      });
      row.addEventListener('click', () => runItem(item));
      list.append(row);
    });
    const activeRow = list.querySelector<HTMLElement>(`.oc-palette-row[data-palette-index="${activeIndex}"]`);
    activeRow?.scrollIntoView?.({ block: 'nearest' });
  };

  const runItem = (item: PaletteItem): void => {
    close();
    item.run();
  };

  const onInput = (): void => {
    visible = filterPaletteItems(allItems, input.value);
    activeIndex = visible.length > 0 ? 0 : -1;
    paint();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      activeIndex = nextFocusedIndex(activeIndex, visible.length, event.key);
      paint();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      activeIndex = nextFocusedIndex(activeIndex, visible.length, event.shiftKey ? 'ArrowUp' : 'ArrowDown');
      paint();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const item = visible[activeIndex];
      if (item) runItem(item);
    }
  };

  const onPointerDown = (event: Event): void => {
    if (event.target instanceof Node && dialog.contains(event.target)) return;
    close();
  };

  input.addEventListener('input', onInput);
  overlay.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onPointerDown, true);
  paletteClose = close;
  document.body.append(overlay);
  paint();
  input.focus();
};

const isTypingTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return type !== 'checkbox' && type !== 'radio' && type !== 'button';
  }
  return false;
};

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.altKey) return;
  if (paletteClose) return;
  if (lightboxCleanup) return;
  if (isTypingTarget(event.target)) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('.oc-sdk-popup, .oc-palette, .oc-filters')) return;

  if (event.key === '/' && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    openPalette();
    return;
  }
  if (event.key === 'Escape' && selected) {
    event.preventDefault();
    closeDetailPane();
    return;
  }
  if (!selected && items.length > 0 && event.target !== listBox && listKeys.has(event.key)) {
    if (event.key === 'Enter') {
      const currentId = activeRowId ?? items[0]?.identifier ?? null;
      const item = items.find((entry) => entry.identifier === currentId) ?? items[0];
      if (item) {
        event.preventDefault();
        void selectItem(item.identifier);
      }
      return;
    }
    if (moveListActive(event.key)) event.preventDefault();
  }
});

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
  void hydrateSavedFilters();
  void hydrateRecentPeople();
  void reload();
});

host.onConnection((connection) => {
  connected = connection.connected;
  accountName = connection.connected ? connection.account : null;
  paintStatus();
  applyButton.update({ disabled: !connected || !!latestPreview.warning || !latestPreview.jql });
  void hydrateRecent();
  void hydrateSavedFilters();
  void hydrateRecentPeople();
  if (!connection.connected) {
    closeSaveFilter();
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
