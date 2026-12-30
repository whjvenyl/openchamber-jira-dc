import { EDIT_ROUTES } from '../../src/shared/edit-contract.ts';
import { OperationTimeoutError, withTimeout } from '../timeout.ts';
import { createAttachmentHandlers } from './attachments.ts';
import { createCatalogHandlers } from './catalog.ts';
import { createBoardHandlers } from './board.ts';
import { createBoardScopeHandlers } from './board-scopes.ts';
import { createCommentHandlers } from './comments.ts';
import { createContainerHandlers } from './containers.ts';
import { createCreateHandlers } from './create.ts';
import { createFilterHandlers } from './filters.ts';
import { createLinkHandlers } from './links.ts';
import { createEditingContext, type JiraEditingOptions } from './context.ts';
import { OPERATION_TIMEOUT_MS } from './constants.ts';
import { createIssueFieldHandlers } from './meta.ts';
import { createWorkflowHandlers } from './workflow.ts';
import { EditingError, type EditHandler, type EditingReply } from './types.ts';

export type { JiraEditingOptions } from './context.ts';
export { createEditingContext } from './context.ts';

const errorReply = (error: unknown): EditingReply => {
  if (error instanceof EditingError) {
    return { status: error.status, body: { ok: false, error: { message: error.message, code: error.code } } };
  }
  return {
    status: 500,
    body: { ok: false, error: { message: 'The Jira edit request failed.', code: 'EDIT_FAILED' } },
  };
};

export const createJiraEditing = (options: JiraEditingOptions) => {
  const ctx = createEditingContext(options);
  const timeoutMs = options.timeoutMs ?? OPERATION_TIMEOUT_MS;
  const handlers: Record<string, EditHandler> = {
    ...createIssueFieldHandlers(ctx),
    ...createCommentHandlers(ctx),
    ...createCatalogHandlers(ctx),
    ...createAttachmentHandlers(ctx),
    ...createContainerHandlers(ctx),
    ...createWorkflowHandlers(ctx),
    ...createCreateHandlers(ctx),
    ...createFilterHandlers(ctx),
    ...createLinkHandlers(ctx),
    ...createBoardHandlers(ctx),
    ...createBoardScopeHandlers(ctx),
  };

  return {
    handle: async (path: string, rawBody: string): Promise<EditingReply> => {
      const handler = handlers[path];
      if (!handler) {
        return { status: 404, body: { ok: false, error: { message: 'Unknown Jira edit route.', code: 'NOT_FOUND' } } };
      }
      try {
        const input = JSON.parse(rawBody) as unknown;
        const data = await ctx.runWithDeadline(timeoutMs, () => withTimeout(
          handler(input),
          timeoutMs,
          'Jira did not answer in time.',
        ));
        return { status: 200, body: { ok: true, data } };
      } catch (error) {
        if (error instanceof SyntaxError) {
          return { status: 400, body: { ok: false, error: { message: 'The edit request is not valid JSON.', code: 'BAD_REQUEST' } } };
        }
        if (error instanceof OperationTimeoutError) {
          return { status: 504, body: { ok: false, error: { message: error.message, code: 'JIRA_TIMEOUT' } } };
        }
        return errorReply(error);
      }
    },
  };
};

// Keep the route table reachable from the facade for diagnostics and tests.
export const JIRA_EDIT_ROUTES = EDIT_ROUTES;
