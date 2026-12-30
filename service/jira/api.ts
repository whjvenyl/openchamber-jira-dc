import type {
  SourceControlOutboundRequest,
  SourceControlOutboundResponse,
  TrackerOutbound,
} from '@openchamber/sdk';

import { failureCode, refusalMessage, textOf, truncate } from './rules.ts';

// Jira Data Center HTTP access through OpenChamber's tracker outbound proxy.
// The service never sees the token: each call carries the per-call handle.

export type JiraPerson = {
  key?: unknown;
  accountId?: unknown;
  name?: unknown;
  displayName?: unknown;
  emailAddress?: unknown;
  avatarUrls?: Record<string, unknown>;
};

export type JiraStatus = {
  id?: unknown;
  name?: unknown;
  statusCategory?: { key?: unknown; name?: unknown };
};

export type JiraComment = {
  id?: unknown;
  body?: unknown;
  author?: JiraPerson | null;
  created?: unknown;
};

export type JiraIssue = {
  id?: unknown;
  key?: unknown;
  fields?: {
    summary?: unknown;
    description?: unknown;
    status?: JiraStatus;
    priority?: { name?: unknown } | null;
    labels?: unknown;
    assignee?: JiraPerson | null;
    reporter?: JiraPerson | null;
    project?: JiraProject | null;
    issuetype?: { id?: unknown; name?: unknown } | null;
    attachment?: unknown;
    updated?: unknown;
    created?: unknown;
    parent?: JiraIssue | null;
    subtasks?: JiraIssue[];
    duedate?: unknown;
    components?: unknown;
    fixVersions?: unknown;
    [key: string]: unknown;
  };
};

export type JiraSearch = {
  issues?: JiraIssue[];
  total?: unknown;
  startAt?: unknown;
  maxResults?: unknown;
};

export type JiraProject = {
  id?: unknown;
  key?: unknown;
  name?: unknown;
  archived?: unknown;
  lead?: { key?: unknown; name?: unknown; accountId?: unknown } | null;
};
export type JiraTransition = { id?: unknown; name?: unknown; to?: JiraStatus };
export type JiraTransitions = { transitions?: JiraTransition[] };
export type JiraProjectStatuses = Array<{ id?: unknown; name?: unknown; statuses?: JiraStatus[] }>;

export type Call = {
  instance: string;
  handle: string;
  account: { id: string; login: string | null } | null;
  /** Wall-clock deadline for the whole provider method, in epoch milliseconds. */
  deadline?: number;
};

export class CallError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly fields: readonly string[];

  constructor(message: string, status: number, options: { code?: string; fields?: readonly string[] } = {}) {
    super(message);
    this.name = 'CallError';
    this.status = status;
    this.code = options.code;
    this.fields = options.fields ?? [];
  }
}

type JiraFailure = { detail: string; fields: string[] };

const jiraFailure = (response: SourceControlOutboundResponse): JiraFailure => {
  const failedFields: string[] = [];
  try {
    const parsed: unknown = JSON.parse(response.body);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as { errorMessages?: unknown; errors?: unknown; message?: unknown };
      const messages: string[] = [];
      if (Array.isArray(record.errorMessages)) {
        messages.push(...record.errorMessages.filter((value): value is string => typeof value === 'string' && value.trim() !== ''));
      }
      if (record.errors && typeof record.errors === 'object' && !Array.isArray(record.errors)) {
        for (const [field, value] of Object.entries(record.errors)) {
          if (typeof value === 'string' && value.trim() !== '') {
            messages.push(`${field}: ${value}`);
            failedFields.push(field);
          }
        }
      }
      if (messages.length === 0 && typeof record.message === 'string' && record.message.trim() !== '') messages.push(record.message);
      if (messages.length > 0) return { detail: messages.join(' '), fields: failedFields };
    }
  } catch {
    // fall through to the raw body
  }
  return { detail: truncate(response.body.trim(), 300), fields: failedFields };
};

const headerValue = (headers: Record<string, string> | undefined, name: string): string | null => {
  if (!headers) return null;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return null;
};

const retryAfterMs = (headers: Record<string, string> | undefined): number | null => {
  const value = headerValue(headers, 'retry-after');
  if (value === null) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1_000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

const RETRY_MAX_ATTEMPTS = 3;
const RETRY_BUDGET_MS = 10_000;
const RETRY_MIN_BUDGET_MS = 500;

const timeoutFailure = (): CallError => new CallError('Jira did not answer in time.', 504, { code: 'JIRA_TIMEOUT' });

export type JiraRequestOptions = {
  query?: Record<string, string>;
  body?: unknown;
};

export type JiraClient = {
  raw(call: Call, request: SourceControlOutboundRequest): Promise<SourceControlOutboundResponse>;
  request<T>(call: Call, method: 'GET' | 'POST', path: string, options?: JiraRequestOptions): Promise<T>;
  orNull<T>(request: Promise<T>): Promise<T | null>;
};

export const createJiraClient = (outbound: TrackerOutbound): JiraClient => {
  const ensureTime = (call: Call): void => {
    if (call.deadline !== undefined && call.deadline <= Date.now()) throw timeoutFailure();
  };

  const raw = async (call: Call, request: SourceControlOutboundRequest): Promise<SourceControlOutboundResponse> => {
    ensureTime(call);
    return outbound.request(call.handle, request);
  };

  const request = async <T>(
    call: Call,
    method: 'GET' | 'POST',
    path: string,
    options: JiraRequestOptions = {},
  ): Promise<T> => {
    const deadline = Date.now() + RETRY_BUDGET_MS;
    let lastFailure: CallError | null = null;
    for (let attempt = 1; ; attempt += 1) {
      ensureTime(call);
      const budgetEnd = Math.min(deadline, call.deadline ?? Number.POSITIVE_INFINITY);
      if (lastFailure && Date.now() + RETRY_MIN_BUDGET_MS > budgetEnd) throw lastFailure;
      const response = await raw(call, {
        method,
        path,
        ...(options.query ? { query: options.query } : {}),
        headers: options.body !== undefined
          ? { accept: 'application/json', 'content-type': 'application/json' }
          : { accept: 'application/json' },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });

      if (response.status < 200 || response.status >= 300) {
        const { detail, fields } = jiraFailure(response);
        const wait = retryAfterMs(response.headers);
        const failure = new CallError(
          refusalMessage(response.status, detail, wait),
          response.status,
          { code: failureCode(response.status), fields },
        );
        if (method !== 'GET' || (response.status !== 429 && response.status !== 503) || attempt >= RETRY_MAX_ATTEMPTS) {
          throw failure;
        }
        if (wait === null || Date.now() + wait + RETRY_MIN_BUDGET_MS > budgetEnd) throw failure;
        lastFailure = failure;
        await sleep(wait);
        continue;
      }

      if (response.status === 204 || response.body.trim() === '') return undefined as T;
      try {
        return JSON.parse(response.body) as T;
      } catch {
        throw new CallError('Jira answered with something other than JSON.', 502, { code: 'JIRA_MALFORMED' });
      }
    }
  };

  return {
    raw,
    request,
    orNull: async <T>(promise: Promise<T>): Promise<T | null> => {
      try {
        return await promise;
      } catch (error) {
        if (error instanceof CallError && error.status === 404) return null;
        throw error;
      }
    },
  };
};

export const jiraTextOf = textOf;
