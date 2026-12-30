// Typed client for the Jira editing-token service. The panel never talks to
// Jira with the secret token; every call goes through the host serviceRequest
// proxy and this module owns the request shapes and response types.

import type { HostClient } from '@openchamber/sdk';

import {
  EDIT_ROUTES,
  type EditAttachmentDownload,
  type EditAttachmentsData,
  type EditCommentData,
  type EditContainersData,
  type EditLabelsData,
  type EditMeData,
  type EditMeta,
  type EditPeopleData,
  type EditTransitionResult,
  type EditTransitionsData,
  type EditUpdateData,
} from '../../src/shared/edit-contract.ts';

export type IssueRef = { identifier: string; url: string };

export type PanelClient = {
  meta: (item: IssueRef) => Promise<EditMeta>;
  update: (item: IssueRef, fields: Record<string, unknown>) => Promise<EditUpdateData>;
  comment: (item: IssueRef, body: string) => Promise<EditCommentData>;
  people: (input: { issueUrl: string; project?: string; query?: string }) => Promise<EditPeopleData>;
  labels: (input: { issueUrl: string; identifier?: string; query?: string }) => Promise<EditLabelsData>;
  me: (issueUrl: string) => Promise<EditMeData>;
  containers: (issueUrl: string) => Promise<EditContainersData>;
  transitions: (item: IssueRef) => Promise<EditTransitionsData>;
  transition: (item: IssueRef, transitionId: string) => Promise<EditTransitionResult>;
  attachments: (item: IssueRef) => Promise<EditAttachmentsData>;
  attachment: (item: IssueRef, attachmentId: string) => Promise<EditAttachmentDownload>;
};

type ServiceRequestHost = Pick<HostClient, 'serviceRequest'>;

export const serviceCall = async <T,>(host: ServiceRequestHost, path: string, payload: unknown): Promise<T> => {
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

export const createPanelClient = (host: ServiceRequestHost): PanelClient => {
  const target = (item: IssueRef) => ({ identifier: item.identifier, issueUrl: item.url });
  return {
    meta: (item) => serviceCall<EditMeta>(host, EDIT_ROUTES.meta, target(item)),
    update: (item, fields) => serviceCall<EditUpdateData>(host, EDIT_ROUTES.update, { ...target(item), fields }),
    comment: (item, body) => serviceCall<EditCommentData>(host, EDIT_ROUTES.comment, { ...target(item), body }),
    people: (input) => serviceCall<EditPeopleData>(host, EDIT_ROUTES.people, input),
    labels: (input) => serviceCall<EditLabelsData>(host, EDIT_ROUTES.labels, input),
    me: (issueUrl) => serviceCall<EditMeData>(host, EDIT_ROUTES.me, { issueUrl }),
    containers: (issueUrl) => serviceCall<EditContainersData>(host, EDIT_ROUTES.containers, { issueUrl }),
    transitions: (item) => serviceCall<EditTransitionsData>(host, EDIT_ROUTES.transitions, target(item)),
    transition: (item, transitionId) => serviceCall<EditTransitionResult>(host, EDIT_ROUTES.transition, { ...target(item), transitionId }),
    attachments: (item) => serviceCall<EditAttachmentsData>(host, EDIT_ROUTES.attachments, target(item)),
    attachment: (item, attachmentId) => serviceCall<EditAttachmentDownload>(host, EDIT_ROUTES.attachment, { ...target(item), attachmentId }),
  };
};
