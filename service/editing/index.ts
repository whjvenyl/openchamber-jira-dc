import { EDIT_ROUTES } from '../../src/shared/edit-contract.ts';
import { createAttachmentHandlers } from './attachments.ts';
import { createCatalogHandlers } from './catalog.ts';
import { createCommentHandlers } from './comments.ts';
import { createContainerHandlers } from './containers.ts';
import { createEditingContext, type JiraEditingOptions } from './context.ts';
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
    body: { ok: false, error: { message: error instanceof Error ? error.message : 'The edit failed.', code: 'EDIT_FAILED' } },
  };
};

export const createJiraEditing = (options: JiraEditingOptions) => {
  const ctx = createEditingContext(options);
  const handlers: Record<string, EditHandler> = {
    ...createIssueFieldHandlers(ctx),
    ...createCommentHandlers(ctx),
    ...createCatalogHandlers(ctx),
    ...createAttachmentHandlers(ctx),
    ...createContainerHandlers(ctx),
    ...createWorkflowHandlers(ctx),
  };

  return {
    handle: async (path: string, rawBody: string): Promise<EditingReply> => {
      const handler = handlers[path];
      if (!handler) {
        return { status: 404, body: { ok: false, error: { message: 'Unknown Jira edit route.', code: 'NOT_FOUND' } } };
      }
      try {
        const input = JSON.parse(rawBody) as unknown;
        return { status: 200, body: { ok: true, data: await handler(input) } };
      } catch (error) {
        if (error instanceof SyntaxError) {
          return { status: 400, body: { ok: false, error: { message: 'The edit request is not valid JSON.', code: 'BAD_REQUEST' } } };
        }
        return errorReply(error);
      }
    },
  };
};

// Keep the route table reachable from the facade for diagnostics and tests.
export const JIRA_EDIT_ROUTES = EDIT_ROUTES;
