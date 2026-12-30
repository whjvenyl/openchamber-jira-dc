import { describe, expect, test } from 'bun:test';
import http, { type Server } from 'node:http';

import { createServiceServer, MAX_BODY, MAX_UPLOAD_BODY } from './server.ts';
import type { EditingHandler } from './editing.ts';
import type { MentionsHandler } from './mentions.ts';

const token = 'svc-tok';
const auth = { authorization: `Bearer ${token}` };

const start = async (
  tracker: (body: string) => Promise<any> = async () => ({ ok: true, data: {} }),
  editing?: EditingHandler,
  options: { bodyTimeoutMs?: number; editingTimeoutMs?: number; trackerTimeoutMs?: number; mentions?: MentionsHandler; mentionsTimeoutMs?: number } = {},
) => {
  const bodies: string[] = [];
  const server: Server = createServiceServer({
    token,
    tracker: async (body) => {
      bodies.push(body);
      return tracker(body);
    },
    ...(editing ? { editing } : {}),
    ...options,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server did not bind');
  const base = `http://127.0.0.1:${address.port}`;
  const request = (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, {
    ...init,
    headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
  });
  return {
    base,
    bodies,
    request,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
};

describe('Jira tracker service server', () => {
  test('requires the bearer token and serves health and tracker routes', async () => {
    const app = await start(async (body) => body === 'bad' ? null : { ok: true, data: { echo: body } });
    try {
      expect((await app.request('/health')).status).toBe(401);
      const health = await app.request('/health', { headers: auth });
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true });

      const ok = await app.request('/tracker', { method: 'POST', headers: auth, body: '{"v":1}' });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ ok: true, data: { echo: '{"v":1}' } });
      const invalid = await app.request('/tracker', { method: 'POST', headers: auth, body: 'bad' });
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect((await app.request('/missing', { headers: auth })).status).toBe(404);
      expect(app.bodies).toEqual(['{"v":1}', 'bad']);
    } finally {
      await app.close();
    }
  });

  test('proxies Jira edit routes to the editing handler', async () => {
    const app = await start(undefined, async (path, body) => ({
      status: 200,
      body: { ok: true, data: { path, body } },
    }));
    try {
      const meta = await app.request('/edit/meta', { method: 'POST', headers: auth, body: '{"identifier":"PROJ-1"}' });
      expect(meta.status).toBe(200);
      expect(await meta.json()).toEqual({ ok: true, data: { path: '/edit/meta', body: '{"identifier":"PROJ-1"}' } });
      const comment = await app.request('/edit/comment', { method: 'POST', headers: auth, body: '{"body":"hi"}' });
      expect(comment.status).toBe(200);
      const labels = await app.request('/edit/labels', { method: 'POST', headers: auth, body: '{"query":"back"}' });
      expect(labels.status).toBe(200);
      for (const path of ['/edit/update', '/edit/projects', '/edit/people', '/edit/me', '/edit/attachments', '/edit/attachment', '/edit/containers', '/edit/transitions', '/edit/transition', '/edit/create-meta', '/edit/create', '/edit/filters', '/edit/links', '/edit/upload', '/edit/comment-update', '/edit/comment-delete']) {
        const reply = await app.request(path, { method: 'POST', headers: auth, body: '{}' });
        expect(reply.status).toBe(200);
        expect(await reply.json()).toMatchObject({ ok: true, data: { path } });
      }
      expect((await app.request('/edit/meta', { method: 'POST', body: '{}' })).status).toBe(401);
      expect((await app.request('/edit/nope', { method: 'POST', headers: auth, body: '{}' })).status).toBe(404);
    } finally {
      await app.close();
    }
  });

  test('routes mention search and resolve without wrapping the reply body', async () => {
    const calls: Array<{ path: string; body: string }> = [];
    const mentions: MentionsHandler = async (path, body) => {
      calls.push({ path, body });
      if (path.endsWith('/resolve')) return { status: 200, body: { text: 'resolved issue' } };
      return { status: 200, body: { items: [{ id: 'jira:x:PROJ-1', title: 'PROJ-1 Test' }] } };
    };
    const app = await start(undefined, undefined, { mentions });
    try {
      const search = await app.request('/mentions/search', { method: 'POST', headers: auth, body: '{"query":"test","directory":null}' });
      expect(search.status).toBe(200);
      expect(await search.json()).toEqual({ items: [{ id: 'jira:x:PROJ-1', title: 'PROJ-1 Test' }] });
      const resolve = await app.request('/mentions/resolve', { method: 'POST', headers: auth, body: '{"id":"jira:x:PROJ-1"}' });
      expect(resolve.status).toBe(200);
      expect(await resolve.json()).toEqual({ text: 'resolved issue' });
      expect(calls).toEqual([
        { path: '/mentions/search', body: '{"query":"test","directory":null}' },
        { path: '/mentions/resolve', body: '{"id":"jira:x:PROJ-1"}' },
      ]);
      expect((await app.request('/mentions/search', { method: 'POST', body: '{}' })).status).toBe(401);
    } finally {
      await app.close();
    }
  });

  test('settles a hung mentions handler and maps malformed mention bodies', async () => {
    const app = await start(undefined, undefined, {
      mentions: async (path) => path.endsWith('/search') ? new Promise<any>(() => {}) : { status: 500, body: { error: 'failed' } },
      mentionsTimeoutMs: 20,
    });
    try {
      const timedOut = await app.request('/mentions/search', { method: 'POST', headers: auth, body: '{"query":"x"}' });
      expect(timedOut.status).toBe(504);
      expect(await timedOut.json()).toMatchObject({ error: { code: 'MENTIONS_TIMEOUT' } });
      const failed = await app.request('/mentions/resolve', { method: 'POST', headers: auth, body: '{"id":"x"}' });
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({ error: 'failed' });
    } finally {
      await app.close();
    }
  });

  test('maps edit handler failures and oversized edit bodies', async () => {
    const app = await start(undefined, async () => { throw new Error('edit boom'); });
    try {
      const failed = await app.request('/edit/update', { method: 'POST', headers: auth, body: '{}' });
      expect(failed.status).toBe(500);
      expect(await failed.json()).toMatchObject({ ok: false, error: { code: 'EDIT_FAILED' } });
      const tooBig = await app.request('/edit/comment', {
        method: 'POST',
        headers: auth,
        body: 'x'.repeat(MAX_BODY + 1),
      });
      expect(tooBig.status).toBe(413);
      expect(await tooBig.json()).toMatchObject({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE' } });
    } finally {
      await app.close();
    }
  });

  test('allows the larger edit upload body only on the upload route', async () => {
    const app = await start(undefined, async (path, body) => ({
      status: 200,
      body: { ok: true, data: { path, bytes: body.length } },
    }));
    try {
      const allowed = await app.request('/edit/upload', {
        method: 'POST', headers: auth, body: 'x'.repeat(MAX_BODY + 1),
      });
      expect(allowed.status).toBe(200);
      const tooBig = await app.request('/edit/upload', {
        method: 'POST', headers: auth, body: 'x'.repeat(MAX_UPLOAD_BODY + 1),
      });
      expect(tooBig.status).toBe(413);
      expect(await tooBig.json()).toMatchObject({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE' } });
      const otherRoute = await app.request('/edit/comment', {
        method: 'POST', headers: auth, body: 'x'.repeat(MAX_BODY + 1),
      });
      expect(otherRoute.status).toBe(413);
    } finally {
      await app.close();
    }
  });

  test('rejects oversized bodies and maps handler failures', async () => {
    const app = await start(async () => { throw new Error('boom'); });
    try {
      const tooBig = await app.request('/tracker', {
        method: 'POST',
        headers: auth,
        body: 'x'.repeat(MAX_BODY + 1),
      });
      expect(tooBig.status).toBe(413);
      const failed = await app.request('/tracker', { method: 'POST', headers: auth, body: '{}' });
      expect(failed.status).toBe(500);
      expect(await failed.json()).toMatchObject({ ok: false, error: { code: 'TRACKER_FAILED' } });
    } finally {
      await app.close();
    }
  });

  test('answer timeouts while a request body is still arriving', async () => {
    const app = await start(undefined, undefined, { bodyTimeoutMs: 30 });
    try {
      const status = await new Promise<number>((resolve, reject) => {
        const request = http.request(`${app.base}/tracker`, {
          method: 'POST',
          headers: {
            ...auth,
            'content-type': 'application/json',
            'content-length': '100',
          },
        }, (response) => {
          response.resume();
          response.on('end', () => resolve(response.statusCode ?? 0));
          response.on('error', reject);
        });
        request.on('error', reject);
        request.setTimeout(1_000, () => request.destroy(new Error('raw request timed out')));
        request.write('{');
      });
      expect(status).toBe(408);
    } finally {
      await app.close();
    }
  });

  test('settles hung tracker and editing handlers at their route deadlines', async () => {
    const trackerApp = await start(() => new Promise<any>(() => {}), undefined, { trackerTimeoutMs: 20 });
    try {
      const reply = await trackerApp.request('/tracker', { method: 'POST', headers: auth, body: '{"v":1}' });
      expect(reply.status).toBe(504);
      expect(await reply.json()).toMatchObject({ ok: false, error: { code: 'TRACKER_TIMEOUT' } });
    } finally {
      await trackerApp.close();
    }

    const editApp = await start(undefined, async () => new Promise<any>(() => {}), { editingTimeoutMs: 20 });
    try {
      const reply = await editApp.request('/edit/meta', { method: 'POST', headers: auth, body: '{}' });
      expect(reply.status).toBe(504);
      expect(await reply.json()).toMatchObject({ ok: false, error: { code: 'EDIT_TIMEOUT' } });
    } finally {
      await editApp.close();
    }
  });
});
