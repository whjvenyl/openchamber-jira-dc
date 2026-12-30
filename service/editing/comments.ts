import { isRecord } from '../jira/rules.ts';
import { markdownToWiki } from '../jira/wiki.ts';
import {
  EDIT_ROUTES,
  type EditCommentData,
  type EditCommentDeleteData,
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
    [EDIT_ROUTES.commentUpdate]: commentUpdate,
    [EDIT_ROUTES.commentDelete]: commentDelete,
  };
};
