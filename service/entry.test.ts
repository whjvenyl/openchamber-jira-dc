import { describe, expect, test } from 'bun:test';
import { createServer } from 'node:http';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');

describe('Jira tracker service entrypoint', () => {
  test('rejects a missing service port or token', async () => {
    const child = Bun.spawn([process.execPath, resolve(import.meta.dir, 'main.ts')], {
      cwd: root,
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(await child.exited).toBe(1);
    expect(await new Response(child.stderr).text()).toContain('OPENCHAMBER_SERVICE_PORT');
  });

  test('starts and serves health when the host callback is configured', async () => {
    const probe = createServer();
    await new Promise<void>((resolveListen) => probe.listen(0, '127.0.0.1', resolveListen));
    const probeAddress = probe.address();
    if (!probeAddress || typeof probeAddress === 'string') throw new Error('port probe did not bind');
    const servicePort = probeAddress.port;
    await new Promise<void>((resolveClose, rejectClose) => probe.close((error) => error ? rejectClose(error) : resolveClose()));

    const child = Bun.spawn([process.execPath, resolve(import.meta.dir, 'main.ts')], {
      cwd: root,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        OPENCHAMBER_SERVICE_PORT: String(servicePort),
        OPENCHAMBER_SERVICE_TOKEN: 'svc-tok',
        OPENCHAMBER_HOST_CALLBACK_URL: 'http://127.0.0.1:9',
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    try {
      let health: Response | null = null;
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        health = await fetch(`http://127.0.0.1:${servicePort}/health`, { headers: { authorization: 'Bearer svc-tok' } }).catch(() => null);
        if (health) break;
        await new Promise((resolveWait) => setTimeout(resolveWait, 10));
      }
      expect(health?.status).toBe(200);
      expect(await health?.json()).toEqual({ ok: true });
      expect(child.exitCode).toBeNull();
    } finally {
      child.kill();
      await child.exited;
    }
  });
});
