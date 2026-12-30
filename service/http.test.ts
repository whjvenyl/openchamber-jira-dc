import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage } from 'node:http';

import { HttpTransportError, requestHttp, type HttpRequester, type HttpRequestSettings } from './http.ts';

type Scenario = {
  status?: number;
  headers?: Record<string, string>;
  chunks?: string[];
  declared?: number;
  hang?: boolean;
  hangResponse?: boolean;
  socketTimeout?: boolean;
  requestError?: boolean;
  responseError?: boolean;
  aborted?: boolean;
};

type Call = { url: URL; method: string; headers: Record<string, string>; body: string };

const fakeRequester = (scenario: Scenario, calls: Call[] = []): HttpRequester => ((
  url: URL,
  options: HttpRequestSettings,
  callback: (response: IncomingMessage) => void,
) => {
  const call: Call = {
    url: new URL(url.href),
    method: String(options.method),
    headers: (options.headers ?? {}) as Record<string, string>,
    body: '',
  };
  calls.push(call);
  const req = new EventEmitter() as EventEmitter & {
    write: (chunk: string | Buffer) => void;
    end: () => void;
    destroy: () => void;
  };
  req.write = (chunk: string | Buffer) => {
    call.body += String(chunk);
  };
  req.destroy = () => {
    queueMicrotask(() => req.emit('close'));
  };
  req.end = () => {
    if (scenario.hang) return;
    queueMicrotask(() => {
      if (scenario.requestError) {
        req.emit('error', new Error('socket failed'));
        req.emit('close');
        return;
      }
      if (scenario.socketTimeout) {
        req.emit('timeout');
        return;
      }
      const response = new EventEmitter() as EventEmitter & {
        statusCode: number;
        headers: Record<string, string>;
        complete: boolean;
        destroy: () => void;
        resume: () => void;
      };
      response.statusCode = scenario.status ?? 200;
      response.headers = {
        ...(scenario.declared !== undefined ? { 'content-length': String(scenario.declared) } : {}),
        ...(scenario.headers ?? {}),
      };
      response.complete = false;
      response.destroy = () => {
        response.complete = false;
        response.emit('close');
      };
      response.resume = () => {};
      callback(response as unknown as IncomingMessage);
      if (scenario.hangResponse) return;
      if (scenario.aborted) {
        response.emit('aborted');
        return;
      }
      if (scenario.responseError) {
        response.emit('error', new Error('connection reset'));
        return;
      }
      for (const chunk of scenario.chunks ?? []) response.emit('data', Buffer.from(chunk));
      response.complete = true;
      response.emit('end');
      queueMicrotask(() => req.emit('close'));
    });
  };
  return req as unknown as ClientRequest;
}) as unknown as HttpRequester;

const failure = async (promise: Promise<unknown>): Promise<HttpTransportError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpTransportError) return error;
    throw error;
  }
  throw new Error('expected the request to fail');
};

describe('Jira HTTP transport', () => {
  test('sends a bounded request and returns the answer', async () => {
    const calls: Call[] = [];
    const answer = await requestHttp('https://jira.example.com/rest/api/2/serverInfo', {
      method: 'PUT',
      headers: { authorization: 'Bearer tok' },
      body: '{"ok":true}',
      timeoutMs: 100,
      maxBytes: 1_024,
      request: fakeRequester({ status: 201, headers: { 'content-type': 'application/json' }, chunks: ['{"ok":true}'] }, calls),
    });
    expect(answer.status).toBe(201);
    expect(answer.body.toString('utf8')).toBe('{"ok":true}');
    expect(answer.headers['content-type']).toBe('application/json');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'PUT',
      headers: { authorization: 'Bearer tok' },
      body: '{"ok":true}',
    });
  });

  test('rejects invalid URLs, credentials and unsupported protocols', async () => {
    expect(await failure(requestHttp('not a url'))).toMatchObject({ code: 'BAD_URL' });
    expect(await failure(requestHttp('https://user:pw@jira.example.com/rest'))).toMatchObject({ code: 'BAD_URL' });
    expect(await failure(requestHttp('ftp://jira.example.com/rest'))).toMatchObject({ code: 'BAD_URL' });
    expect(await failure(requestHttp(`https://jira.example.com/${'a'.repeat(9_000)}`))).toMatchObject({ code: 'BAD_URL' });
  });

  test('caps declared and streamed answer sizes', async () => {
    expect(await failure(requestHttp('https://jira.example.com/rest', {
      maxBytes: 10,
      request: fakeRequester({ declared: 11 }),
    }))).toMatchObject({ code: 'TOO_LARGE' });
    expect(await failure(requestHttp('https://jira.example.com/rest', {
      maxBytes: 10,
      request: fakeRequester({ chunks: ['x'.repeat(11)] }),
    }))).toMatchObject({ code: 'TOO_LARGE' });
  });

  test('times out hanging requests and slow bodies with a wall-clock timer', async () => {
    const hung = await failure(requestHttp('https://jira.example.com/rest', {
      timeoutMs: 10,
      request: fakeRequester({ hang: true }),
    }));
    expect(hung).toMatchObject({ code: 'TIMEOUT' });

    const slowBody = await failure(requestHttp('https://jira.example.com/rest', {
      timeoutMs: 10,
      request: fakeRequester({ hangResponse: true }),
    }));
    expect(slowBody).toMatchObject({ code: 'TIMEOUT' });

    const socketTimeout = await failure(requestHttp('https://jira.example.com/rest', {
      timeoutMs: 100,
      request: fakeRequester({ socketTimeout: true }),
    }));
    expect(socketTimeout).toMatchObject({ code: 'TIMEOUT' });
  });

  test('maps transport failures to clear errors', async () => {
    expect(await failure(requestHttp('https://jira.example.com/rest', {
      request: fakeRequester({ requestError: true }),
    }))).toMatchObject({ code: 'UNREACHABLE' });
    expect(await failure(requestHttp('https://jira.example.com/rest', {
      request: fakeRequester({ responseError: true }),
    }))).toMatchObject({ code: 'CLOSED' });
    expect(await failure(requestHttp('https://jira.example.com/rest', {
      request: fakeRequester({ aborted: true }),
    }))).toMatchObject({ code: 'CLOSED' });
  });
});
