// Comment thread and composer for the issue preview: Markdown rendering,
// mention picker/draft chips and posting through the typed edit client.

import type { GuestTrackerItem } from '@openchamber/sdk';
import { mountButton, mountTextField } from '@openchamber/sdk/ui';

import { ageOf, applyCommentMentions, commentsCountLabel, formatBytes, insertMentionToken, isLongText, LONG_COMMENT_CHARS, LONG_COMMENT_LINES, mentionQueryAtCaret, mergePersonOptions, personOptionsFrom, type PersonOption, type RecentPerson } from '../model/index.ts';
import type { PanelClient } from '../client/api.ts';
import { avatarNode, el, personNode } from '../ui/dom.ts';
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
};

type MentionState = { start: number; query: string; options: MentionOption[]; active: number };
type PendingAttachment = {
  key: string;
  file: File;
  status: 'pending' | 'uploading' | 'uploaded' | 'error';
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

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
  let commentSaving = false;
  let currentUser: { username: string; name: string } | null = null;
  let currentUserKey: string | null = null;
  const meRequests = new Map<string, Promise<{ username: string; name: string } | null>>();
  const fallbackExpandedComments = new Set<string>();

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
    commentSaving = false;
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
    const comments = item.comments ?? [];
    const section = el('section', 'oc-detail-section');
    const title = el('h3', 'oc-detail-section-title', 'Comments');
    if (comments.length > 0) title.append(el('span', 'oc-section-count', commentsCountLabel(comments.length)));
    section.append(title);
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
    if (comments.length === 0) {
      section.append(el('p', 'oc-muted', 'No comments yet.'));
    } else {
      const commentList = el('div', 'oc-comments');
      for (const comment of comments) {
        const article = el('article', 'oc-comment');
        const own = isOwnComment(comment, me);
        const editing = own && editingCommentId === comment.id;
        const confirming = own && confirmDeleteId === comment.id;
        const head = el('div', 'oc-comment-head');
        head.append(personNode(comment.author?.name ?? 'Unknown', comment.author?.avatarUrl ?? null));
        const time = ageOf(comment.createdAt ?? undefined);
        if (time !== '') head.append(el('span', 'oc-comment-time', time));
        if (own && !editing) {
          const actions = el('span', 'oc-comment-item-actions');
          const editButton = el('button', 'oc-comment-action', 'Edit') as HTMLButtonElement;
          editButton.type = 'button';
          editButton.disabled = posting || commentSaving;
          editButton.addEventListener('click', () => {
            editingCommentId = comment.id;
            editingCommentDraft = comment.body ?? '';
            confirmDeleteId = null;
            error = null;
            options.onRepaint();
            setTimeout(() => {
              document.querySelector<HTMLTextAreaElement>('.oc-comment-edit textarea')?.focus();
            }, 0);
          });
          const deleteButton = el('button', 'oc-comment-action oc-danger', 'Delete') as HTMLButtonElement;
          deleteButton.type = 'button';
          deleteButton.disabled = posting || commentSaving;
          deleteButton.addEventListener('click', () => {
            confirmDeleteId = comment.id;
            editingCommentId = null;
            editingCommentDraft = '';
            error = null;
            options.onRepaint();
          });
          actions.append(editButton, deleteButton);
          head.append(actions);
        }
        article.append(head);
        if (editing) {
          const editWrap = el('div', 'oc-comment-edit');
          const area = document.createElement('textarea');
          area.rows = 3;
          area.value = editingCommentDraft;
          area.placeholder = 'Edit comment in Markdown';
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
            label: 'Save',
            size: 'xs',
            loading: commentSaving,
            onClick: () => void saveCommentEdit(item, comment.id),
          });
          mountButton(editActions, {
            label: 'Cancel',
            variant: 'ghost',
            size: 'xs',
            disabled: commentSaving,
            onClick: () => {
              editingCommentId = null;
              editingCommentDraft = '';
              options.onRepaint();
            },
          });
          editWrap.append(area, el('span', 'oc-muted', 'Markdown is converted to Jira wiki markup on save.'), editActions);
          article.append(editWrap);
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
            const toggle = el('button', 'oc-link-btn oc-comment-toggle', expandedComment ? 'Show less' : 'Show more') as HTMLButtonElement;
            toggle.type = 'button';
            toggle.setAttribute('aria-expanded', expandedComment ? 'true' : 'false');
            toggle.addEventListener('click', () => {
              if (expandedComment) expandedComments.delete(comment.id);
              else expandedComments.add(comment.id);
              options.onRepaint();
            });
            wrap.append(toggle);
            article.append(wrap);
          } else {
            article.append(body);
          }
        }
        if (confirming) {
          const confirm = el('div', 'oc-comment-confirm');
          confirm.append(el('span', undefined, 'Delete this comment?'));
          const actions = el('div', 'oc-comment-actions');
          mountButton(actions, {
            label: 'Delete',
            variant: 'ghost',
            size: 'xs',
            loading: commentSaving,
            onClick: () => void deleteOwnComment(item, comment.id),
          });
          mountButton(actions, {
            label: 'Keep',
            variant: 'ghost',
            size: 'xs',
            disabled: commentSaving,
            onClick: () => {
              confirmDeleteId = null;
              options.onRepaint();
            },
          });
          confirm.append(actions);
          article.append(confirm);
        }
        commentList.append(article);
      }
      section.append(commentList);
    }
    if (!connected) {
      section.append(el('p', 'oc-muted', 'Connect Jira to add a comment.'));
      return section;
    }
    const form = el('div', 'oc-comment-form');
    if (error) form.append(el('p', 'oc-edit-error', error));
    const fieldWrap = el('div');
    form.append(fieldWrap);
    let postHandle: ReturnType<typeof mountButton>;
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
      label: 'Leave a comment',
      value: draft,
      multiline: true,
      rows: 3,
      placeholder: 'Write a comment in Markdown — @ to mention',
      helper: 'Markdown is converted to Jira wiki markup when posted.',
      disabled: posting,
      onChange: (value) => {
        draft = value;
        postHandle.update({ disabled: posting || (value.trim() === '' && pendingFiles.length === 0) });
      },
    });
    const commentTextarea = fieldWrap.querySelector('textarea');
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
        const match = mentionQueryAtCaret(draft, caret);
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
    let attachButton: ReturnType<typeof mountButton> | null = null;
    attachButton = mountButton(actions, {
      label: 'Attach files',
      variant: 'ghost',
      size: 'xs',
      disabled: posting,
      onClick: () => attachInput.click(),
    });
    postHandle = mountButton(actions, {
      label: 'Post comment',
      size: 'xs',
      loading: posting,
      disabled: posting || (draft.trim() === '' && pendingFiles.length === 0),
      onClick: () => void post(item),
    });
    form.append(attachInput, pendingFilesList, actions);
    paintPendingFiles();
    section.append(form);
    return section;
  };

  return { renderSection, reset, closeMentionMenu };
};

export type CommentsController = ReturnType<typeof createCommentsController>;
