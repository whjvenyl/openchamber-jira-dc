import {
  TRACKER_PROVIDER_ERROR_MESSAGE_MAX,
  TRACKER_PROVIDER_HEALTH_REASON_MAX,
  TrackerOutboundError,
  isTrackerProviderWriteMethod,
  readTrackerProviderRequest,
  trackerProviderTimeoutMs,
  type SourceControlJsonObject,
  type TrackerOutbound,
  type TrackerProviderError,
  type TrackerProviderInputs,
  type TrackerProviderMethod,
  type TrackerProviderRequest,
  type TrackerProviderResult,
} from '@openchamber/sdk';
import {
  type Call,
  CallError,
  createJiraClient,
} from '../jira/api.ts';
import { truncate } from '../jira/rules.ts';
import { OperationTimeoutError, withTimeout } from '../timeout.ts';
import { fetchAvatarBytes, type AvatarFetcher } from '../jira/avatar.ts';
import { createAuthHandlers } from './auth.ts';
import { createProviderContext } from './context.ts';
import { createItemHandlers } from './items.ts';
import { createWorkspaceHandlers } from './workspace.ts';
import type { ProviderHandlerMap } from './types.ts';

type Handlers = {
  [M in TrackerProviderMethod]: (call: Call, input: TrackerProviderInputs[M]) => Promise<unknown>;
};

const failureOf = (error: unknown): TrackerProviderError => {
  const failure: TrackerProviderError = {
    message: truncate(error instanceof Error ? error.message : String(error), TRACKER_PROVIDER_ERROR_MESSAGE_MAX) || 'Unexpected failure',
  };
  if (error instanceof TrackerOutboundError) {
    if (error.status >= 400 && error.status <= 599) failure.status = error.status;
    if (/^[A-Z_]{1,64}$/.test(error.code)) failure.code = error.code;
  } else if (error instanceof CallError) {
    if (error.status >= 400 && error.status <= 599) failure.status = error.status;
    if (error.code && /^[A-Z_]{1,64}$/.test(error.code)) failure.code = error.code;
  }
  return failure;
};

export type JiraTrackerProvider = {
  answer: (request: TrackerProviderRequest) => Promise<TrackerProviderResult>;
  handle: (body: string) => Promise<TrackerProviderResult | null>;
};

const HEALTH_METHODS: ReadonlySet<TrackerProviderMethod> = new Set<TrackerProviderMethod>([
  'items.list',
  'items.get',
  'items.updateState',
  'items.liveSummaries',
  'states.list',
  'containers.list',
  'comments.create',
]);

export const createJiraTrackerProvider = (options: {
  outbound: TrackerOutbound;
  avatarFetch?: AvatarFetcher;
  readSettings?: () => Promise<Record<string, string>>;
  rememberServer?: (server: string) => void;
  /** Overall method deadline override in milliseconds; defaults below the host limit. */
  timeoutMs?: number;
}): JiraTrackerProvider => {
  const client = createJiraClient(options.outbound);
  const ctx = createProviderContext(client, options.avatarFetch ?? fetchAvatarBytes, options.readSettings);
  const handlers = {
    ...createAuthHandlers(ctx),
    ...createItemHandlers(ctx),
    ...createWorkspaceHandlers(ctx),
  } as Handlers & ProviderHandlerMap;
  const healthNotes = new Map<string, string>();
  const SAFETY_MARGIN_MS = 2_000;

  const answer = async (request: TrackerProviderRequest): Promise<TrackerProviderResult> => {
    if (request.session.instance) options.rememberServer?.(request.session.instance);
    const method = request.method as TrackerProviderMethod;
    const timeoutMs = options.timeoutMs ?? Math.max(1_000, trackerProviderTimeoutMs(method) - SAFETY_MARGIN_MS);
    const call: Call = {
      instance: request.session.instance ?? '',
      handle: request.session.handle,
      account: request.session.account ?? null,
      deadline: Date.now() + timeoutMs,
    };
    const accountId = call.account?.id ?? null;
    const healthKey = accountId === null ? null : `${call.instance}\0${accountId}`;
    try {
      const handler = handlers[method] as (value: Call, input: unknown) => Promise<SourceControlJsonObject>;
      const data = await withTimeout(handler(call, request.input), timeoutMs, 'Jira did not answer in time.');
      if (healthKey === null || !HEALTH_METHODS.has(method)) return { ok: true, data };
      const note = healthNotes.get(healthKey);
      if (isTrackerProviderWriteMethod(method)) {
        if (note === undefined) return { ok: true, data };
        healthNotes.delete(healthKey);
        return { ok: true, data, health: { state: 'ok' } };
      }
      if (note === undefined) return { ok: true, data };
      return { ok: true, data, health: { state: 'needs-attention', reason: note } };
    } catch (error) {
      if (error instanceof OperationTimeoutError) {
        return {
          ok: false,
          error: { message: 'Jira did not answer in time.', status: 504, code: 'JIRA_TIMEOUT' },
        };
      }
      const failure = error instanceof Error ? error : new Error(String(error));
      const status = failure instanceof CallError
        ? failure.status
        : failure instanceof TrackerOutboundError
          ? failure.status
          : 0;
      if (healthKey !== null && status === 403 && isTrackerProviderWriteMethod(method)) {
        healthNotes.set(healthKey, truncate(failure.message, TRACKER_PROVIDER_HEALTH_REASON_MAX) || 'Jira refused the change.');
      }
      return { ok: false, error: failureOf(failure) };
    }
  };

  return {
    answer,
    handle: async (body) => {
      const request = readTrackerProviderRequest(body);
      return request ? answer(request) : null;
    },
  };
};

