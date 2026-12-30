import { describe, expect, test } from 'bun:test';

import { createPanelClient } from './client.ts';

const fakeHost = (response: { status: number; body: string }) => {
  const calls: Array<{ path: string; body: unknown }> = [];
  return {
    calls,
    host: {
      serviceRequest: async (request: { path: string; body?: string }) => {
        calls.push({ path: request.path, body: JSON.parse(request.body ?? 'null') });
        return response;
      },
    } as never,
  };
};

describe('typed panel service client', () => {
  test('sends issue targets through the shared edit routes', async () => {
    const { calls, host } = fakeHost({ status: 200, body: '{"ok":true,"data":{"identifier":"PROJ-1","updated":true}}' });
    const client = createPanelClient(host);
    const item = { identifier: 'PROJ-1', url: 'https://jira.example.com/browse/PROJ-1' };
    await expect(client.update(item, { summary: 'New' })).resolves.toEqual({ identifier: 'PROJ-1', updated: true });
    expect(calls).toEqual([{
      path: '/edit/update',
      body: {
        identifier: 'PROJ-1',
        issueUrl: 'https://jira.example.com/browse/PROJ-1',
        fields: { summary: 'New' },
      },
    }]);
  });

  test('surfaces service error messages', async () => {
    const { host } = fakeHost({ status: 400, body: '{"ok":false,"error":{"message":"Token missing.","code":"EDIT_TOKEN_MISSING"}}' });
    const client = createPanelClient(host);
    await expect(client.transitions({ identifier: 'PROJ-1', url: 'https://jira.example.com/browse/PROJ-1' }))
      .rejects.toThrow('Token missing.');
  });

  test('rejects malformed answers without leaking parser errors', async () => {
    const { host } = fakeHost({ status: 200, body: 'not json' });
    const client = createPanelClient(host);
    await expect(client.me('https://jira.example.com/browse/PROJ-1')).rejects.toThrow('The Jira service answered something invalid.');
  });
});
