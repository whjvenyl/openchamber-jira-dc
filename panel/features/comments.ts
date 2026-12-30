// Comment thread and composer for the issue preview: Markdown rendering,
// mention picker/draft chips and posting through the typed edit client.

import type { GuestTrackerItem } from '@openchamber/sdk';
import { mountButton, mountTextField } from '@openchamber/sdk/ui';

import { ageOf, applyCommentMentions, commentsCountLabel, formatBytes, insertMentionToken, isLongText, LONG_COMMENT_CHARS, LONG_COMMENT_LINES, mentionQueryAtCaret, mentionQueryFromStart, mergePersonOptions, personOptionsFrom, type PersonOption, type RecentPerson } from '../model/index.ts';
import type { PanelClient } from '../client/api.ts';
import { avatarNode, disclosureButton, el } from '../ui/dom.ts';
import { filledIcon, mountIconButton, ATTACHMENT_ICON, CHAT_ICON, DELETE_ICON, EDIT_ICON, MORE_ICON } from '../ui/button.ts';
import { decorateMentionLinks, type MentionPerson } from '../ui/mention-chip.ts';
import { openMentionPopup, type MentionOption, type MentionPopupHandle } from '../ui/mention-popup.ts';
import { renderMarkdown } from '../ui/markdown.ts';
import { fileToBase64, MAX_ATTACHMENT_UPLOAD_BYTES } from '../ui/file.ts';

export type CommentsControllerOptions = {
  api: PanelClient;
  toast: (options: { kind: 'info' | 'success' | 'error'; message: string }) => Promise<void> | void;
  getIssueUrl: () => string | null;
  getPeopleProject: () => { project?: string };
  getPeopleCatalog: () => PersonOption[];
  loadPeopleCatalog: () => Promise<void>;
  onPeopleFound: (incoming: PersonOption[]) => void;
  getCurrentUser: () => { username: string; name: string } | null;
  getRecentPeople: () => RecentPerson[];
  resolvePerson: (username: string) => MentionPerson;
  onRepaint: () => void;
  onPosted: (item: GuestTrackerItem) => Promise<void>;
  attachCommentToChat?: (comment: NonNullable<GuestTrackerItem['comments']>[number], item: GuestTrackerItem) => Promise<void> | void;
  attachAllCommentsToChat?: (item: GuestTrackerItem) => Promise<void> | void;
};

type MentionState = { start: number; query: string; options: MentionOption[]; active: number };
type PendingAttachment = {
  key: string;
  file: File;
  status: 'pending' | 'uploading' | 'uploaded' | 'error';
};
type CommentEntry = NonNullable<GuestTrackerItem['comments']>[number];
type OlderCommentsState = {
  comments: CommentEntry[];
  nextStartAt: number | null;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  total: number | null;
  checked: boolean;
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const foldSearchText = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const filterMentionOptions = (options: readonly PersonOption[], query: string): MentionOption[] => {
  const tokens = foldSearchText(query).split(/\s+/).filter((token) => token !== '');
  return options
    .filter((option) => {
      if (tokens.length === 0) return true;
      const text = foldSearchText(`${option.label} ${option.hint ?? ''} ${option.id.replace(/^user:/, '')}`);
      return tokens.every((token) => text.includes(token));
    })
    .slice(0, 10)
    .map((option) => ({ id: option.id, label: option.label, ...(option.hint ? { hint: option.hint } : {}) }));
};

export const createCommentsController = (options: CommentsControllerOptions) => {
  let draft = '';
  const mentions = new Map<string, string>();
  let posting = false;
  let error: string | null = null;
  let mentionState: MentionState | null = null;
  let mentionPopup: MentionPopupHandle | null = null;
  let mentionSeq = 0;
  let mentionTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingFiles: PendingAttachment[] = [];
  let fileSeq = 0;
  let editingCommentId: string | null = null;
  let editingCommentDraft = '';
  let confirmDeleteId: string | null = null;
  let openMenuId: string | null = null;
  let menuCloseHandler: ((event: Event) => void) | null = null;
  let menuCloseTimer: ReturnType<typeof setTimeout> | null = null;
  let commentSaving = false;
  let currentUser: { username: string; name: string } | null = null;
  let currentUserKey: string | null = null;
  const meRequests = new Map<string, Promise<{ username: string; name: string } | null>>();
  const fallbackExpandedComments = new Set<string>();
  const olderComments = new Map<string, OlderCommentsState>();

  const clearMenuClose = (): void => {
    if (menuCloseTimer) {
      clearTimeout(menuCloseTimer);
      menuCloseTimer = null;
    }
    if (menuCloseHandler) {
      document.removeEventListener('click', menuCloseHandler);
      menuCloseHandler = null;
    }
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

  const reset = (): void => {
    draft = '';
    mentions.clear();
    pendingFiles = [];
    posting = false;
    error = null;
    editingCommentId = null;
    editingCommentDraft = '';
    confirmDeleteId = null;
    openMenuId = null;
    clearMenuClose();
    commentSaving = false;
    olderComments.clear();
    closeMentionMenu();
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

  const ensureCurrentUser = (item: GuestTrackerItem): void => {
    if (!item.url) return;
    const key = serverKeyOf(item);
    if (currentUserKey === key && currentUser) return;
    if (meRequests.has(key)) return;
    const pending = options.api.me(item.url).then((answer) => {
      currentUser = answer.user;
      currentUserKey = key;
      if (options.getIssueUrl() === item.url) options.onRepaint();
      return answer.user;
    }).catch(() => null).finally(() => {
      meRequests.delete(key);
    });
    meRequests.set(key, pending);
  };

  const isOwnComment = (comment: GuestTrackerItem['comments'] extends Array<infer Entry> | undefined ? Entry : never, me: { username: string; name: string } | null): boolean => {
    if (!me) return false;
    const author = (comment?.author?.name ?? '').trim().toLowerCase();
    if (author === '') return false;
    return author === me.name.trim().toLowerCase() || author === me.username.trim().toLowerCase();
  };

  const saveCommentEdit = async (item: GuestTrackerItem, commentId: string): Promise<void> => {
    if (commentSaving) return;
    const body = editingCommentDraft.trim();
    if (body === '') {
      error = 'A comment cannot be empty.';
      options.onRepaint();
      return;
    }
    commentSaving = true;
    error = null;
    options.onRepaint();
    try {
      await options.api.updateComment(item, commentId, body);
      const older = olderComments.get(item.identifier);
      if (older) {
        older.comments = older.comments.map((comment) => (
          comment.id === commentId ? { ...comment, body } : comment
        ));
      }
      editingCommentId = null;
      editingCommentDraft = '';
      confirmDeleteId = null;
      commentSaving = false;
      await options.toast({ kind: 'success', message: `Updated comment on ${item.identifier}` });
      await options.onPosted(item);
    } catch (caught) {
      commentSaving = false;
      error = errorText(caught);
      options.onRepaint();
    }
  };

  const deleteOwnComment = async (item: GuestTrackerItem, commentId: string): Promise<void> => {
    if (commentSaving) return;
    commentSaving = true;
    error = null;
    options.onRepaint();
    try {
      await options.api.deleteComment(item, commentId);
      const older = olderComments.get(item.identifier);
      if (older) {
        older.comments = older.comments.filter((comment) => comment.id !== commentId);
      }
      editingCommentId = null;
      editingCommentDraft = '';
      confirmDeleteId = null;
      commentSaving = false;
      await options.toast({ kind: 'success', message: `Deleted comment on ${item.identifier}` });
      await options.onPosted(item);
    } catch (caught) {
      commentSaving = false;
      error = errorText(caught);
      options.onRepaint();
    }
  };

  const loadOlderComments = async (item: GuestTrackerItem): Promise<void> => {
    const issueUrl = options.getIssueUrl() ?? item.url;
    if (!issueUrl) return;
    const current = olderComments.get(item.identifier);
    if (current?.loading) return;
    const startAt = current?.nextStartAt ?? (item.comments?.length ?? 0);
    const baseState: OlderCommentsState = current ?? {
      comments: [],
      nextStartAt: null,
      hasMore: true,
      loading: false,
      error: null,
      total: null,
      checked: false,
    };
    olderComments.set(item.identifier, { ...baseState, loading: true, error: null });
    options.onRepaint();
    try {
      const answer = await options.api.comments({
        issueUrl,
        identifier: item.identifier,
        startAt,
      });
      const incoming: CommentEntry[] = answer.comments.map((comment) => ({
        id: comment.id,
        body: comment.body,
        createdAt: comment.createdAt,
        author: comment.author ? { name: comment.author.name, avatarUrl: comment.author.avatarUrl } : null,
      }));
      const seen = new Set<string>();
      const merged: CommentEntry[] = [];
      for (const comment of [...incoming, ...baseState.comments]) {
        if (seen.has(comment.id)) continue;
        seen.add(comment.id);
        merged.push(comment);
      }
      olderComments.set(item.identifier, {
        comments: merged,
        nextStartAt: answer.nextStartAt,
        hasMore: answer.hasMore,
        loading: false,
        error: null,
        total: answer.total,
        checked: true,
      });
      options.onRepaint();
    } catch (caught) {
      olderComments.set(item.identifier, {
        ...baseState,
        loading: false,
        error: errorText(caught),
        checked: true,
      });
      options.onRepaint();
    }
  };

  const searchPeople = async (query: string): Promise<PersonOption[]> => {
    const issueUrl = options.getIssueUrl();
    if (!issueUrl) return [];
    const tokens = query.trim().split(/\s+/).filter((token) => token !== '');
    const remoteQuery = tokens.length > 1
      ? [...tokens].sort((left, right) => right.length - left.length)[0] ?? query.trim()
      : query.trim();
    if (remoteQuery === '') return [];
    try {
      const answer = await options.api.people({
        issueUrl,
        ...options.getPeopleProject(),
        query: remoteQuery,
      });
      const incoming = personOptionsFrom(answer.people);
      if (incoming.length > 0) options.onPeopleFound(incoming);
      return incoming;
    } catch {
      return [];
    }
  };

  const insertMention = (textarea: HTMLTextAreaElement, option: MentionOption): void => {
    if (!mentionState) return;
    const username = option.id.startsWith('user:') ? option.id.slice(5) : option.id;
    const caret = textarea.selectionStart ?? draft.length;
    const inserted = insertMentionToken(draft, caret, mentionState.start, option.label);
    mentions.set(option.label, username);
    closeMentionMenu();
    textarea.value = inserted.text;
    textarea.focus();
    textarea.setSelectionRange(inserted.caret, inserted.caret);
    draft = inserted.text;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const showMentionMenu = (textarea: HTMLTextAreaElement, start: number, query: string): void => {
    const catalog = options.getPeopleCatalog();
    const list = filterMentionOptions(catalog, query);
    mentionState = { start, query, options: list, active: 0 };
    if (!mentionPopup) {
      mentionPopup = openMentionPopup({
        anchor: textarea,
        options: list,
        activeIndex: 0,
        emptyText: 'No people found',
        onPick: (option) => insertMention(textarea, option),
        onClose: () => {
          mentionPopup = null;
          mentionState = null;
        },
      });
    } else {
      mentionPopup.update(list, 0);
    }
    const seq = ++mentionSeq;
    if (mentionTimer) clearTimeout(mentionTimer);
    mentionTimer = setTimeout(async () => {
      if (seq !== mentionSeq || !mentionState) return;
      let incoming: PersonOption[] = [];
      if (query === '') {
        if (options.getPeopleCatalog().length === 0) {
          incoming = await searchPeople('');
          if (incoming.length === 0 && options.getIssueUrl()) await options.loadPeopleCatalog();
        }
      } else {
        incoming = await searchPeople(query);
      }
      if (seq !== mentionSeq || !mentionState) return;
      const merged = incoming.length > 0 ? mergePersonOptions(options.getPeopleCatalog(), incoming) : options.getPeopleCatalog();
      const nextOptions = filterMentionOptions(merged, mentionState.query);
      mentionState.options = nextOptions;
      mentionState.active = Math.min(mentionState.active, Math.max(0, nextOptions.length - 1));
      mentionPopup?.update(nextOptions, mentionState.active);
    }, 180);
  };

  const post = async (item: GuestTrackerItem): Promise<void> => {
    const body = applyCommentMentions(draft.trim(), mentions).trim();
    if ((body === '' && pendingFiles.length === 0) || posting) return;
    posting = true;
    error = null;
    options.onRepaint();
    try {
      for (const attachment of pendingFiles) {
        if (attachment.status === 'uploaded') continue;
        attachment.status = 'uploading';
        try {
          const base64 = await fileToBase64(attachment.file);
          await options.api.upload(item, {
            filename: attachment.file.name || 'attachment',
            mime: attachment.file.type || 'application/octet-stream',
            base64,
          });
          attachment.status = 'uploaded';
        } catch (uploadError) {
          attachment.status = 'error';
          throw uploadError;
        }
      }
      const fallbackBody = pendingFiles.length > 0
        ? `Attached: ${pendingFiles.map((attachment) => attachment.file.name).join(', ')}`
        : '';
      await options.api.comment(item, body || fallbackBody);
      draft = '';
      mentions.clear();
      pendingFiles = [];
      posting = false;
      await options.toast({ kind: 'success', message: `Commented on ${item.identifier}` });
      await options.onPosted(item);
    } catch (caught) {
      posting = false;
      error = errorText(caught);
      options.onRepaint();
    }
  };

  const renderSection = (
    item: GuestTrackerItem,
    connected: boolean,
    disclosure?: { expandedComments: Set<string> },
  ): HTMLElement => {
    const expandedComments = disclosure?.expandedComments ?? fallbackExpandedComments;
    const baseComments = item.comments ?? [];
    const olderState = olderComments.get(item.identifier);
    const seenCommentIds = new Set<string>();
    const comments: CommentEntry[] = [];
    for (const comment of [...(olderState?.comments ?? []), ...baseComments]) {
      if (seenCommentIds.has(comment.id)) continue;
      seenCommentIds.add(comment.id);
      comments.push(comment);
    }
    const section = el('section', 'oc-detail-section');
    clearMenuClose();
    const sectionHead = el('div', 'oc-section-head');
    const title = el('h3', 'oc-detail-section-title', 'Comments');
    if (comments.length > 0) title.append(el('span', 'oc-section-count', commentsCountLabel(comments.length)));
    sectionHead.append(title);
    if (comments.length > 0 && options.attachAllCommentsToChat) {
      const attachAll = el('button', 'oc-comment-bulk-action') as HTMLButtonElement;
      attachAll.type = 'button';
      attachAll.title = 'Add all comments to your message';
      attachAll.setAttribute('aria-label', 'Attach all comments to chat');
      attachAll.append(
        filledIcon(ATTACHMENT_ICON, 'oc-comment-action-icon'),
        el('span', undefined, 'Attach all to chat'),
      );
      attachAll.addEventListener('click', () => {
        void Promise.resolve(options.attachAllCommentsToChat?.(item)).catch(() => {});
      });
      sectionHead.append(attachAll);
    }
    section.append(sectionHead);
    const serverKey = serverKeyOf(item);
    const cachedMe = currentUserKey === serverKey ? currentUser : null;
    const me = cachedMe ?? options.getCurrentUser();
    if (comments.length > 0 && !cachedMe && !me) ensureCurrentUser(item);
    if (editingCommentId !== null && !comments.some((comment) => comment.id === editingCommentId)) {
      editingCommentId = null;
      editingCommentDraft = '';
    }
    if (confirmDeleteId !== null && !comments.some((comment) => comment.id === confirmDeleteId)) {
      confirmDeleteId = null;
    }
    if (openMenuId !== null && !comments.some((comment) => comment.id === openMenuId)) {
      openMenuId = null;
    }
    if (comments.length === 0) {
      section.append(el('p', 'oc-muted', 'No comments yet.'));
    } else {
      const commentList = el('div', 'oc-comments');
      for (const comment of comments) {
        const article = el('article', 'oc-comment');
        const own = isOwnComment(comment, me);
        const editing = own && editingCommentId === comment.id;
        const confirming = own && confirmDeleteId === comment.id;
        const authorName = comment.author?.name ?? 'Unknown';
        const avatarSlot = el('span', 'oc-comment-avatar');
        avatarSlot.append(avatarNode(authorName, comment.author?.avatarUrl ?? null, 'oc-avatar-md'));
        article.append(avatarSlot);
        const content = el('div', 'oc-comment-content');
        const head = el('div', 'oc-comment-head');
        head.append(el('span', 'oc-comment-author', authorName));
        const time = ageOf(comment.createdAt ?? undefined);
        if (time !== '') head.append(el('span', 'oc-comment-time', time));
        const actions = el('span', 'oc-comment-item-actions');
        if (options.attachCommentToChat) {
          const attachButton = el('button', 'oc-comment-attach-to-chat oc-comment-hover-action') as HTMLButtonElement;
          attachButton.type = 'button';
          attachButton.title = 'Add this comment to your message';
          attachButton.disabled = posting || commentSaving;
          attachButton.append(
            filledIcon(ATTACHMENT_ICON, 'oc-comment-action-icon'),
            el('span', undefined, 'Attach to chat'),
          );
          attachButton.addEventListener('click', () => {
            void Promise.resolve(options.attachCommentToChat?.(comment, item)).catch(() => {});
          });
          actions.append(attachButton);
        }
        if (own && !editing) {
          const menuOpen = openMenuId === comment.id;
          const menuWrap = el('span', 'oc-comment-menu-wrap');
          const menuButton = el('button', 'oc-comment-icon-btn oc-comment-hover-action') as HTMLButtonElement;
          menuButton.type = 'button';
          menuButton.disabled = posting || commentSaving;
          menuButton.setAttribute('aria-label', 'Comment actions');
          menuButton.setAttribute('aria-haspopup', 'menu');
          menuButton.setAttribute('aria-expanded', menuOpen ? 'true' : 'false');
          menuButton.append(filledIcon(MORE_ICON, 'oc-comment-action-icon'));
          menuWrap.append(menuButton);
          if (menuOpen) {
            menuWrap.classList.add('oc-open');
            const menu = el('div', 'oc-comment-menu');
            menu.setAttribute('role', 'menu');
            menu.setAttribute('aria-label', 'Comment actions');
            const editButton = el('button', 'oc-comment-menu-item') as HTMLButtonElement;
            editButton.type = 'button';
            editButton.setAttribute('role', 'menuitem');
            editButton.disabled = posting || commentSaving;
            editButton.append(filledIcon(EDIT_ICON, 'oc-comment-action-icon'), el('span', undefined, 'Edit'));
            editButton.addEventListener('click', (event) => {
              event.stopPropagation();
              openMenuId = null;
              editingCommentId = comment.id;
              editingCommentDraft = comment.body ?? '';
              confirmDeleteId = null;
              error = null;
              options.onRepaint();
              setTimeout(() => {
                document.querySelector<HTMLTextAreaElement>('.oc-comment-edit textarea')?.focus();
              }, 0);
            });
            const deleteButton = el('button', 'oc-comment-menu-item oc-danger') as HTMLButtonElement;
            deleteButton.type = 'button';
            deleteButton.setAttribute('role', 'menuitem');
            deleteButton.disabled = posting || commentSaving;
            deleteButton.append(filledIcon(DELETE_ICON, 'oc-comment-action-icon'), el('span', undefined, 'Delete'));
            deleteButton.addEventListener('click', (event) => {
              event.stopPropagation();
              openMenuId = null;
              confirmDeleteId = comment.id;
              editingCommentId = null;
              editingCommentDraft = '';
              error = null;
              options.onRepaint();
            });
            menu.append(editButton, deleteButton);
            menuWrap.append(menu);
            const wrapper = menuWrap;
            menuCloseHandler = (event) => {
              if (wrapper.contains(event.target as Node)) return;
              clearMenuClose();
              openMenuId = null;
              options.onRepaint();
            };
            menuCloseTimer = setTimeout(() => {
              menuCloseTimer = null;
              if (menuCloseHandler) document.addEventListener('click', menuCloseHandler);
            }, 0);
          }
          menuButton.addEventListener('click', (event) => {
            event.stopPropagation();
            clearMenuClose();
            openMenuId = openMenuId === comment.id ? null : comment.id;
            options.onRepaint();
          });
          actions.append(menuWrap);
        }
        if (actions.childElementCount > 0) head.append(actions);
        content.append(head);
        if (editing) {
          const editWrap = el('div', 'oc-comment-edit');
          const area = document.createElement('textarea');
          area.rows = 3;
          area.value = editingCommentDraft;
          area.placeholder = 'Edit';
          area.disabled = commentSaving;
          area.addEventListener('input', () => { editingCommentDraft = area.value; });
          area.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              editingCommentId = null;
              editingCommentDraft = '';
              options.onRepaint();
            } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void saveCommentEdit(item, comment.id);
            }
          });
          const editActions = el('div', 'oc-comment-actions');
          mountButton(editActions, {
            label: 'Cancel',
            variant: 'ghost',
            size: 'sm',
            disabled: commentSaving,
            onClick: () => {
              editingCommentId = null;
              editingCommentDraft = '';
              options.onRepaint();
            },
          });
          mountButton(editActions, {
            label: 'Save',
            size: 'sm',
            loading: commentSaving,
            onClick: () => void saveCommentEdit(item, comment.id),
          });
          editWrap.append(area, editActions);
          content.append(editWrap);
        } else {
          const bodyText = comment.body ?? '';
          const longComment = isLongText(bodyText, LONG_COMMENT_CHARS, LONG_COMMENT_LINES);
          const expandedComment = expandedComments.has(comment.id);
          const collapsedComment = longComment && !expandedComment;
          const body = el('div', `oc-comment-body oc-md${collapsedComment ? ' oc-clamped' : ''}`);
          body.append(renderMarkdown(document, bodyText));
          decorateMentionLinks(body, options.resolvePerson);
          if (longComment) {
            const wrap = el('div', 'oc-comment-body-wrap');
            wrap.append(body);
            const toggle = disclosureButton(expandedComment ? 'Collapse' : 'Expand', expandedComment, () => {
              if (expandedComment) expandedComments.delete(comment.id);
              else expandedComments.add(comment.id);
              options.onRepaint();
            }, 'oc-comment-toggle');
            wrap.append(toggle);
            content.append(wrap);
          } else {
            content.append(body);
          }
        }
        if (confirming) {
          const confirm = el('div', 'oc-comment-confirm');
          confirm.append(el('span', undefined, 'Delete this comment?'));
          const actions = el('div', 'oc-comment-actions');
          mountButton(actions, {
            label: 'Keep',
            variant: 'ghost',
            size: 'sm',
            disabled: commentSaving,
            onClick: () => {
              confirmDeleteId = null;
              options.onRepaint();
            },
          });
          mountButton(actions, {
            label: 'Delete',
            variant: 'destructive-confirm',
            size: 'sm',
            loading: commentSaving,
            onClick: () => void deleteOwnComment(item, comment.id),
          });
          confirm.append(actions);
          content.append(confirm);
        }
        article.append(content);
        commentList.append(article);
      }
      section.append(commentList);
      const olderBox = el('div', 'oc-comment-older');
      if (olderState?.loading) {
        mountButton(olderBox, {
          label: 'Loading older comments…',
          variant: 'ghost',
          size: 'xs',
          loading: true,
          disabled: true,
          onClick: () => {},
        });
      } else if (!olderState || olderState.hasMore) {
        const remaining = olderState?.total !== null && olderState?.total !== undefined
          ? olderState.total - comments.length
          : null;
        mountButton(olderBox, {
          label: remaining !== null && remaining > 0
            ? `Load older comments (${remaining} older)`
            : 'Load older comments',
          variant: 'ghost',
          size: 'xs',
          onClick: () => void loadOlderComments(item),
        });
      } else if (olderState.checked) {
        olderBox.append(el('span', 'oc-comment-older-note', olderState.total !== null
          ? `Showing all ${olderState.total} comments.`
          : 'All comments shown.'));
      }
      if (olderState?.error) olderBox.append(el('p', 'oc-edit-error', olderState.error));
      if (olderBox.childElementCount > 0) section.append(olderBox);
    }
    if (!connected) {
      section.append(el('p', 'oc-muted', 'Connect Jira to add a comment.'));
      return section;
    }
    const form = el('div', 'oc-comment-form');
    if (error) form.append(el('p', 'oc-edit-error', error));
    const fieldWrap = el('div');
    form.append(fieldWrap);
    let postHandle: ReturnType<typeof mountIconButton>;
    let fileError = '';
    const paintPendingFiles = (): void => {
      if (!pendingFilesList) return;
      pendingFilesList.replaceChildren();
      if (pendingFiles.length === 0) {
        pendingFilesList.classList.add('oc-hidden');
      } else {
        pendingFilesList.classList.remove('oc-hidden');
        for (const attachment of pendingFiles) {
          const row = el('div', 'oc-comment-file');
          const info = el('span', 'oc-comment-file-info');
          info.append(
            el('span', 'oc-comment-file-name', attachment.file.name || 'attachment'),
            el('span', 'oc-comment-file-size', formatBytes(attachment.file.size)),
          );
          const statusText = attachment.status === 'uploaded'
            ? 'Uploaded'
            : attachment.status === 'uploading'
              ? 'Uploading…'
              : attachment.status === 'error'
                ? 'Failed'
                : 'Ready';
          const status = el('span', 'oc-comment-file-status', statusText);
          const remove = el('button', 'oc-comment-file-remove', '×') as HTMLButtonElement;
          remove.type = 'button';
          remove.title = `Remove ${attachment.file.name || 'attachment'}`;
          remove.setAttribute('aria-label', `Remove ${attachment.file.name || 'attachment'}`);
          remove.disabled = posting || attachment.status === 'uploading';
          remove.addEventListener('click', () => {
            pendingFiles = pendingFiles.filter((entry) => entry.key !== attachment.key);
            fileError = '';
            paintPendingFiles();
          });
          row.append(info, status, remove);
          pendingFilesList.append(row);
        }
      }
      if (postHandle) {
        postHandle.update({ disabled: posting || (draft.trim() === '' && pendingFiles.length === 0) });
      }
      if (attachButton) attachButton.update({ disabled: posting });
    };
    const pendingFilesList = el('div', 'oc-comment-attachments oc-hidden');
    const attachInput = document.createElement('input');
    attachInput.type = 'file';
    attachInput.multiple = true;
    attachInput.className = 'oc-hidden';
    attachInput.setAttribute('data-comment-attachment-input', 'true');
    attachInput.addEventListener('change', () => {
      const files: File[] = [];
      if (attachInput.files) {
        for (let index = 0; index < attachInput.files.length; index += 1) {
          const file = attachInput.files[index];
          if (file) files.push(file);
        }
      }
      attachInput.value = '';
      for (const file of files) {
        if (file.size > MAX_ATTACHMENT_UPLOAD_BYTES) {
          fileError = `${file.name || 'File'} is too large (maximum 4 MB).`;
          continue;
        }
        pendingFiles.push({ key: `file-${++fileSeq}`, file, status: 'pending' });
      }
      if (fileError !== '') {
        error = fileError;
        options.onRepaint();
        return;
      }
      paintPendingFiles();
    });
    mountTextField(fieldWrap, {
      label: '',
      value: draft,
      multiline: true,
      rows: 3,
      placeholder: 'Leave a comment',
      helper: '',
      disabled: posting,
      onChange: (value) => {
        draft = value;
        postHandle.update({ disabled: posting || (value.trim() === '' && pendingFiles.length === 0) });
      },
    });
    const commentTextarea = fieldWrap.querySelector('textarea');
    if (commentTextarea) {
      commentTextarea.setAttribute('aria-label', 'Comment');
      commentTextarea.title = 'Markdown is converted to Jira wiki markup when posted. @ mentions are supported.';
      commentTextarea.spellcheck = false;
      commentTextarea.setAttribute('autocapitalize', 'off');
      commentTextarea.setAttribute('autocomplete', 'off');
    }
    const mentionPreview = el('div', 'oc-mention-preview oc-hidden');
    form.append(mentionPreview);
    const paintCommentMentions = (): void => {
      for (const name of [...mentions.keys()]) {
        if (!draft.includes(`@${name}`)) mentions.delete(name);
      }
      mentionPreview.replaceChildren();
      if (mentions.size === 0) {
        mentionPreview.classList.add('oc-hidden');
        return;
      }
      mentionPreview.classList.remove('oc-hidden');
      mentionPreview.append(el('span', 'oc-chip-label', 'Mentions'));
      for (const [name, username] of mentions) {
        const person = options.resolvePerson(username);
        const chip = el('span', 'oc-mention-chip');
        chip.title = `${name} (${username})`;
        chip.append(avatarNode(person.name, person.avatarUrl ?? null, 'oc-avatar-sm'), el('span', 'oc-mention-chip-name', `@${person.name}`));
        mentionPreview.append(chip);
      }
    };
    paintCommentMentions();
    if (commentTextarea) {
      const area = commentTextarea;
      area.addEventListener('input', () => {
        paintCommentMentions();
        const caret = area.selectionStart ?? draft.length;
        const extended = mentionState ? mentionQueryFromStart(draft, caret, mentionState.start) : null;
        const match = extended ?? mentionQueryAtCaret(draft, caret);
        if (!match) {
          closeMentionMenu();
          return;
        }
        showMentionMenu(area, match.start, match.query);
      });
      area.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void post(item);
          return;
        }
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
    let attachButton: ReturnType<typeof mountIconButton> | null = null;
    attachButton = mountIconButton(actions, {
      label: 'Attach files',
      variant: 'ghost',
      size: 'sm',
      disabled: posting,
      onClick: () => attachInput.click(),
    }, ATTACHMENT_ICON);
    attachButton.button.classList.add('oc-comment-attach-btn');
    attachButton.button.title = 'Attach files';
    attachButton.button.setAttribute('aria-label', 'Attach files');
    postHandle = mountIconButton(actions, {
      label: 'Comment',
      size: 'sm',
      loading: posting,
      disabled: posting || (draft.trim() === '' && pendingFiles.length === 0),
      onClick: () => void post(item),
    }, CHAT_ICON);
    postHandle.button.title = 'Comment (Ctrl/Cmd+Enter)';
    form.append(attachInput, pendingFilesList, actions);
    paintPendingFiles();
    section.append(form);
    return section;
  };

  return { renderSection, reset, closeMentionMenu };
};

export type CommentsController = ReturnType<typeof createCommentsController>;
