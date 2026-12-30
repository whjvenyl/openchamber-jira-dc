import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { MENTIONS_RESOLVE_PATH, MENTIONS_SEARCH_PATH, TRACKER_PROVIDER_PATH, type TrackerProviderResult } from '@openchamber/sdk';

import { EDIT_PATHS, EDIT_ROUTES } from '../src/shared/edit-contract.ts';
import type { EditingHandler } from './editing.ts';
import type { MentionsHandler } from './mentions.ts';
import { OperationTimeoutError, withTimeout } from './timeout.ts';

// Loopback HTTP server for the Jira tracker service. OpenChamber posts each
// tracker call to `/tracker` with the service bearer token.

export const MAX_BODY = 512 * 1024;
export const MAX_UPLOAD_BODY = 6_000_000;
export const BODY_TIMEOUT_MS = 10_000;
export const EDIT_ROUTE_TIMEOUT_MS = 19_000;
export const TRACKER_ROUTE_TIMEOUT_MS = 29_000;
const MAX_ERROR = 400;
const HEADERS_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;

export type ServiceServerOptions = {
  token: string;
  tracker: (body: string) => Promise<TrackerProviderResult | null>;
  editing?: EditingHandler;
  mentions?: MentionsHandler;
  bodyTimeoutMs?: number;
  editingTimeoutMs?: number;
  trackerTimeoutMs?: number;
  mentionsTimeoutMs?: number;
};

type RequestFailure = { status: number; code: string; message: string };

const answer = (response: ServerResponse, status: number, body: unknown) => {
  if (response.writableEnded || response.destroyed) return;
  const text = JSON.stringify(body);
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  response.end(text);
};

const failure = (status: number, code: string, message: string) => ({
  ok: false as const,
  error: { message: message.slice(0, MAX_ERROR), status, code },
});

const requestFailure = (error: unknown): RequestFailure | null => {
  if (!(error instanceof Error) || !('status' in error)) return null;
  const status = typeof error.status === 'number' ? error.status : 0;
  if (status === 413) return { status, code: 'PAYLOAD_TOO_LARGE', message: 'The request is too large.' };
  if (status === 408) return { status, code: 'REQUEST_TIMEOUT', message: 'The request did not arrive in time.' };
  if (status === 400) return { status, code: 'BAD_REQUEST', message: 'The request was cancelled or invalid.' };
  return null;
};

const readBody = (request: IncomingMessage, timeoutMs: number, maxBytes = MAX_BODY) =>
  new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (work: () => void) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      work();
    };
    const fail = (error: Error) => finish(() => reject(error));
    timer = setTimeout(() => {
      fail(Object.assign(new Error('The request did not arrive in time.'), { status: 408 }));
    }, Math.max(1, timeoutMs));
    request.on('data', (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        chunks.length = 0;
        fail(Object.assign(new Error('The request is too large.'), { status: 413 }));
        request.resume();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => finish(() => resolve(Buffer.concat(chunks).toString('utf8'))));
    request.on('error', (error) => fail(error));
    request.on('aborted', () => fail(Object.assign(new Error('The request was cancelled.'), { status: 400 })));
    request.on('close', () => {
      if (!settled) fail(Object.assign(new Error('The request was cancelled.'), { status: 400 }));
    });
  });

const answerRequestFailure = (response: ServerResponse, request: IncomingMessage, failureInfo: RequestFailure) => {
  if (failureInfo.status === 408) response.setHeader('connection', 'close');
  answer(response, failureInfo.status, failure(failureInfo.status, failureInfo.code, failureInfo.message));
  if (failureInfo.status === 408) response.once('finish', () => request.destroy());
};

export const createServiceServer = ({
  token,
  tracker,
  editing,
  mentions,
  bodyTimeoutMs = BODY_TIMEOUT_MS,
  editingTimeoutMs = EDIT_ROUTE_TIMEOUT_MS,
  trackerTimeoutMs = TRACKER_ROUTE_TIMEOUT_MS,
  mentionsTimeoutMs = 10_000,
}: ServiceServerOptions): Server => {
  const authorized = (request: IncomingMessage) => token !== '' && request.headers.authorization === `Bearer ${token}`;

  const server = createServer(async (request, response) => {
    if (!authorized(request)) {
      answer(response, 401, failure(401, 'UNAUTHORIZED', 'The service token is missing.'));
      return;
    }
    if (request.method === 'GET' && request.url === '/health') {
      answer(response, 200, { ok: true });
      return;
    }
    if (request.method === 'POST' && mentions && (request.url === MENTIONS_SEARCH_PATH || request.url === MENTIONS_RESOLVE_PATH)) {
      try {
        const body = await readBody(request, bodyTimeoutMs);
        const reply = await withTimeout(
          mentions(request.url, body),
          mentionsTimeoutMs,
          'The Jira mentions handler did not answer in time.',
        );
        answer(response, reply.status, reply.body);
      } catch (error) {
        const known = requestFailure(error);
        if (known) {
          if (known.status === 408) response.setHeader('connection', 'close');
          answer(response, known.status, { error: { code: known.code, message: known.message } });
          if (known.status === 408) response.once('finish', () => request.destroy());
          return;
        }
        if (error instanceof OperationTimeoutError) {
          answer(response, 504, { error: { code: 'MENTIONS_TIMEOUT', message: 'The Jira mentions handler did not answer in time.' } });
          return;
        }
        answer(response, 500, { error: { code: 'MENTIONS_FAILED', message: 'The Jira Data Center mentions handler failed.' } });
      }
      return;
    }
    if (request.method === 'POST' && request.url === TRACKER_PROVIDER_PATH) {
      try {
        const body = await readBody(request, bodyTimeoutMs);
        const result = await withTimeout(
          tracker(body),
          trackerTimeoutMs,
          'The Jira tracker handler did not answer in time.',
        );
        if (!result) {
          answer(response, 400, failure(400, 'BAD_REQUEST', 'The request is not a tracker call this service understands.'));
          return;
        }
        answer(response, 200, result);
      } catch (error) {
        const known = requestFailure(error);
        if (known) {
          answerRequestFailure(response, request, known);
          return;
        }
        if (error instanceof OperationTimeoutError) {
          answer(response, 504, failure(504, 'TRACKER_TIMEOUT', 'The Jira tracker handler did not answer in time.'));
          return;
        }
        answer(response, 500, failure(500, 'TRACKER_FAILED', 'The Jira Data Center tracker handler failed.'));
      }
      return;
    }
    if (request.method === 'POST' && editing && typeof request.url === 'string' && EDIT_PATHS.has(request.url)) {
      try {
        const body = await readBody(
          request,
          bodyTimeoutMs,
          request.url === EDIT_ROUTES.upload ? MAX_UPLOAD_BODY : MAX_BODY,
        );
        const reply = await withTimeout(
          editing(request.url, body),
          editingTimeoutMs,
          'The Jira edit handler did not answer in time.',
        );
        answer(response, reply.status, reply.body);
      } catch (error) {
        const known = requestFailure(error);
        if (known) {
          answerRequestFailure(response, request, known);
          return;
        }
        if (error instanceof OperationTimeoutError) {
          answer(response, 504, failure(504, 'EDIT_TIMEOUT', 'The Jira edit handler did not answer in time.'));
          return;
        }
        answer(response, 500, failure(500, 'EDIT_FAILED', 'The Jira edit handler failed.'));
      }
      return;
    }
    answer(response, 404, { error: { code: 'NOT_FOUND', message: 'Unknown service route.' } });
  });
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  return server;
};
