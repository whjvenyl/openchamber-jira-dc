import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { TRACKER_PROVIDER_PATH, type TrackerProviderResult } from '@openchamber/sdk';

import type { EditingHandler } from './editing.ts';

// Loopback HTTP server for the Jira tracker service. OpenChamber posts each
// tracker call to `/tracker` with the service bearer token.

export const MAX_BODY = 512 * 1024;
const MAX_ERROR = 400;

export type ServiceServerOptions = {
  token: string;
  tracker: (body: string) => Promise<TrackerProviderResult | null>;
  editing?: EditingHandler;
};

const answer = (response: ServerResponse, status: number, body: unknown) => {
  const text = JSON.stringify(body);
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  response.end(text);
};

const failure = (status: number, code: string, message: string) => ({
  ok: false as const,
  error: { message: message.slice(0, MAX_ERROR), status, code },
});

const readBody = (request: IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let stopped = false;
    request.on('data', (chunk: Buffer) => {
      if (stopped) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        stopped = true;
        chunks.length = 0;
        reject(Object.assign(new Error('The request is too large.'), { status: 413 }));
        request.resume();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!stopped) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', (error) => {
      if (!stopped) reject(error);
    });
  });

export const createServiceServer = ({ token, tracker, editing }: ServiceServerOptions): Server => {
  const authorized = (request: IncomingMessage) => token !== '' && request.headers.authorization === `Bearer ${token}`;

  return createServer(async (request, response) => {
    if (!authorized(request)) {
      answer(response, 401, failure(401, 'UNAUTHORIZED', 'The service token is missing.'));
      return;
    }
    if (request.method === 'GET' && request.url === '/health') {
      answer(response, 200, { ok: true });
      return;
    }
    if (request.method === 'POST' && request.url === TRACKER_PROVIDER_PATH) {
      try {
        const result = await tracker(await readBody(request));
        if (!result) {
          answer(response, 400, failure(400, 'BAD_REQUEST', 'The request is not a tracker call this service understands.'));
          return;
        }
        answer(response, 200, result);
      } catch (error) {
        const status = error instanceof Error && 'status' in error && error.status === 413 ? 413 : 500;
        if (status === 413) answer(response, 413, failure(413, 'PAYLOAD_TOO_LARGE', 'The tracker request is too large.'));
        else answer(response, 500, failure(500, 'TRACKER_FAILED', 'The Jira Data Center tracker handler failed.'));
      }
      return;
    }
    if (request.method === 'POST' && editing && (request.url === '/edit/meta' || request.url === '/edit/update' || request.url === '/edit/comment' || request.url === '/edit/projects' || request.url === '/edit/people' || request.url === '/edit/labels' || request.url === '/edit/me' || request.url === '/edit/attachments' || request.url === '/edit/attachment' || request.url === '/edit/containers' || request.url === '/edit/transitions' || request.url === '/edit/transition')) {
      try {
        const reply = await editing(request.url, await readBody(request));
        answer(response, reply.status, reply.body);
      } catch (error) {
        const status = error instanceof Error && 'status' in error && error.status === 413 ? 413 : 500;
        if (status === 413) answer(response, 413, failure(413, 'PAYLOAD_TOO_LARGE', 'The edit request is too large.'));
        else answer(response, 500, failure(500, 'EDIT_FAILED', 'The Jira edit handler failed.'));
      }
      return;
    }
    answer(response, 404, { error: { code: 'NOT_FOUND', message: 'Unknown service route.' } });
  });
};
