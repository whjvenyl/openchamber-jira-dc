import { isRecord, textOf, truncate } from '../jira/rules.ts';
import { markdownToWiki, wikiToMarkdown } from '../jira/wiki.ts';
import {
  EDIT_ROUTES,
  type EditCommentData,
  type EditCommentDeleteData,
  type EditCommentsData,
  type EditCommentUpdateData,
} from '../../src/shared/edit-contract.ts';
import type { EditingContext } from './context.ts';
import { EditingError, type EditHandler } from './types.ts';

export const createCommentHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, parseTarget, readToken } = ctx;

  const comment = async (input: unknown): Promise<EditCommentData> => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const markdown = isRecord(input) && typeof input.body === 'string' ? input.body.trim() : '';
    if (markdown === '') throw new EditingError('A comment cannot be empty.', 400, 'INVALID');
    const body = markdownToWiki(markdown).trim() || markdown;
    const created = await api(server, token, 'POST', `/rest/api/2/issue/${encodeURIComponent(key)}/comment`, {
      body: { body },
    });
    const commentId = isRecord(created) && created.id !== undefined && created.id !== null ? String(created.id) : '';
    if (commentId === '') throw new EditingError('Jira created the comment but answered no id.', 502, 'JIRA_MALFORMED');
    return { identifier: key, commentId };
  };

  const comments = async (input: unknown): Promise<EditCommentsData> => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const rawStart = isRecord(input) && typeof input.startAt === 'number' && Number.isFinite(input.startAt) ? Math.floor(input.startAt) : 0;
    const startAt = Math.max(0, rawStart);
    const pageSize = 50;
    const payload = await api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}/comment`, {
      query: { startAt: String(startAt), maxResults: String(pageSize), orderBy: '-created' },
    });
    const rawList = isRecord(payload) && Array.isArray(payload.comments) ? payload.comments : [];
    const pageComments: EditCommentsData['comments'] = [];
    for (const entry of rawList) {
      if (!isRecord(entry)) continue;
      const rawId = entry.id ?? '';
      const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
      if (id === '') continue;
      const authorRaw = isRecord(entry.author) ? entry.author : null;
      const authorName = authorRaw
        ? textOf(authorRaw.displayName)?.trim() ?? textOf(authorRaw.name)?.trim() ?? null
        : null;
      pageComments.push({
        id: truncate(id, 1_024),
        body: truncate(wikiToMarkdown(textOf(entry.body) ?? ''), 65_536),
        createdAt: textOf(entry.created),
        author: authorName ? { name: authorName, avatarUrl: null } : null,
      });
    }
    pageComments.reverse();
    const rawTotal = isRecord(payload) && typeof payload.total === 'number' && Number.isFinite(payload.total) && payload.total >= 0
      ? Math.floor(payload.total)
      : null;
    const total = rawTotal ?? startAt + rawList.length;
    const hasMore = pageComments.length > 0 && startAt + rawList.length < total;
    return {
      identifier: key,
      comments: pageComments,
      total,
      hasMore,
      nextStartAt: hasMore ? startAt + rawList.length : null,
    };
  };

  const commentIdOf = (input: unknown): string => {
    const raw = isRecord(input) ? input.commentId ?? input.id : null;
    const id = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
    if (!/^\d+$/.test(id) || id.length > 64) throw new EditingError('A valid Jira comment id is required.', 400, 'INVALID');
    return id;
  };

  const commentUpdate = async (input: unknown): Promise<EditCommentUpdateData> => {
    const { key, server } = parseTarget(input);
    const commentId = commentIdOf(input);
    const token = await readToken(server);
    const markdown = isRecord(input) && typeof input.body === 'string' ? input.body.trim() : '';
    if (markdown === '') throw new EditingError('A comment cannot be empty.', 400, 'INVALID');
    const body = markdownToWiki(markdown).trim() || markdown;
    await api(server, token, 'PUT', `/rest/api/2/issue/${encodeURIComponent(key)}/comment/${encodeURIComponent(commentId)}`, {
      body: { body },
    });
    return { identifier: key, commentId, updated: true };
  };

  const commentDelete = async (input: unknown): Promise<EditCommentDeleteData> => {
    const { key, server } = parseTarget(input);
    const commentId = commentIdOf(input);
    const token = await readToken(server);
    await api(server, token, 'DELETE', `/rest/api/2/issue/${encodeURIComponent(key)}/comment/${encodeURIComponent(commentId)}`);
    return { identifier: key, commentId, deleted: true };
  };

  return {
    [EDIT_ROUTES.comment]: comment,
    [EDIT_ROUTES.comments]: comments,
    [EDIT_ROUTES.commentUpdate]: commentUpdate,
    [EDIT_ROUTES.commentDelete]: commentDelete,
  };
};
