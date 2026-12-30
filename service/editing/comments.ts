import { isRecord } from '../jira/rules.ts';
import { markdownToWiki } from '../jira/wiki.ts';
import { EDIT_ROUTES, type EditCommentData } from '../../src/shared/edit-contract.ts';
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

  return { [EDIT_ROUTES.comment]: comment };
};
