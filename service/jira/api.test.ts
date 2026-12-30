import { describe, expect, test } from 'bun:test';
import type { SourceControlOutboundRequest, SourceControlOutboundResponse, TrackerOutbound } from '@openchamber/sdk';

import { type Call, CallError, createJiraClient } from './api.ts';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): SourceControlOutboundResponse => ({
  status,
  headers,
  body: JSON.stringify(body),
});

const setup = (handler: (request: SourceControlOutboundRequest) => SourceControlOutboundResponse | Promise<SourceControlOutboundResponse>) => {
  const calls: SourceControlOutboundRequest[] = [];
  const outbound: TrackerOutbound = {
    request: async (_handle, request) => {
      calls.push(request);
      return handler(request);
    },
  };
  return { calls, client: createJiraClient(outbound) };
};

const call = (deadline?: number): Call => ({
  instance: 'https://jira.example.com',
  handle: 'handle',
  account: null,
  ...(deadline === undefined ? {} : { deadline }),
});

describe('Jira outbound client', () => {
  test('refuses to start a request after the operation deadline', async () => {
    const { calls, client } = setup(() => json({}));
    let error: unknown;
    try {
      await client.request(call(Date.now() - 1), 'GET', '/rest/api/2/serverInfo');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(CallError);
    expect(error).toMatchObject({ status: 504, code: 'JIRA_TIMEOUT', message: 'Jira did not answer in time.' });
    expect(calls).toHaveLength(0);
  });

  test('retries GET 429 and 503 answers but never writes', async () => {
    let reads = 0;
    const retried = setup(() => {
      reads += 1;
      if (reads < 3) return json({ errorMessages: ['busy'] }, 503, { 'retry-after': '0' });
      return json({ ok: true });
    });
    expect(await retried.client.request(call(), 'GET', '/rest/api/2/project')).toEqual({ ok: true });
    expect(retried.calls).toHaveLength(3);

    const write = setup(() => json({ errorMessages: ['busy'] }, 503, { 'retry-after': '0' }));
    await expect(write.client.request(call(), 'POST', '/rest/api/2/issue/PROJ-1/comment')).rejects.toMatchObject({
      status: 503,
      code: 'JIRA_UPSTREAM',
    });
    expect(write.calls).toHaveLength(1);
  });

  test('does not sleep past the remaining operation budget', async () => {
    const { calls, client } = setup(() => json({ errorMessages: ['busy'] }, 429, { 'retry-after': '5' }));
    let error: unknown;
    try {
      await client.request(call(Date.now() + 1_000), 'GET', '/rest/api/2/project');
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ status: 429 });
    expect(calls).toHaveLength(1);
  });
});
