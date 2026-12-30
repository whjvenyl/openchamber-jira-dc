import { describe, expect, test } from 'bun:test';
import { createServer } from 'node:http';

import { defaultRequester } from './transport.ts';
import { EditingError } from './types.ts';

describe('Jira editing transport', () => {
  test('maps a hanging Jira request to a clear timeout error', async () => {
    const server = createServer(() => {
      // Never answer: the transport's wall-clock timeout must settle first.
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server did not bind');
    try {
      let error: unknown;
      try {
        await defaultRequester('GET', `http://127.0.0.1:${address.port}/rest/api/2/serverInfo`, {}, undefined, { timeoutMs: 20 });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(EditingError);
      expect(error).toMatchObject({ status: 504, code: 'JIRA_TIMEOUT', message: 'Jira did not answer in time.' });
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    }
  });
});
