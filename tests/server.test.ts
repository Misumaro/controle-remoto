import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../src/server/index';

describe('HTTP API & QR pairing endpoints', () => {
  const { server, cleanup } = createAppServer();
  let baseUrl = '';
  let cookieHeader = '';
  let csrfToken = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Obtém sessão HttpOnly + token CSRF (loopback)
    const authRes = await fetch(`${baseUrl}/api/auth/session`);
    const setCookie = authRes.headers.get('set-cookie') ?? '';
    cookieHeader = setCookie.split(';')[0];
    const authData = (await authRes.json()) as { csrfToken: string };
    csrfToken = authData.csrfToken;
  });

  afterAll(async () => {
    cleanup();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /api/health reports ADB, scrcpy-server, and security hardening readiness', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      scrcpyVersion: string;
      adbReady: boolean;
      serverReady: boolean;
      securityHardened: boolean;
    };
    expect(body.ok).toBe(true);
    expect(body.scrcpyVersion).toBe('5.1');
    expect(body.adbReady).toBe(true);
    expect(body.serverReady).toBe(true);
    expect(body.securityHardened).toBe(true);
  });

  it('POST /api/qr/start creates a valid QR pairing session and DELETE cancels it', async () => {
    const res = await fetch(`${baseUrl}/api/qr/start`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'X-CSRF-Token': csrfToken },
    });
    expect(res.status).toBe(200);
    const { session } = (await res.json()) as {
      session: { id: string; qrPayload: string; qrDataUrl: string; status: string };
    };
    expect(session.id).toBeTruthy();
    expect(session.qrPayload).toMatch(/^WIFI:T:ADB;S:studio-[a-f0-9]+;P:[A-Za-z0-9]+;;$/);
    expect(session.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(session.status).toBe('waiting');

    const pollRes = await fetch(`${baseUrl}/api/qr/${session.id}`, {
      headers: { Cookie: cookieHeader },
    });
    expect(pollRes.status).toBe(200);

    const delRes = await fetch(`${baseUrl}/api/qr/${session.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader, 'X-CSRF-Token': csrfToken },
    });
    expect(delRes.status).toBe(200);

    const afterDel = await fetch(`${baseUrl}/api/qr/${session.id}`, {
      headers: { Cookie: cookieHeader },
    });
    expect(afterDel.status).toBe(404);
  });

  it('POST /api/pair validates missing or malformed fields', async () => {
    const res = await fetch(`${baseUrl}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ hostPort: 'invalid', code: 'abc' }),
    });
    expect(res.status).toBe(400);
  });
});
