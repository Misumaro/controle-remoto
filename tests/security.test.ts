import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { sanitizeUploadFileName } from '../src/server/adb';
import { createAppServer } from '../src/server/index';
import {
  isValidControlMessage,
  isValidHostPort,
  isValidPairCode,
  isValidSerial,
  sanitizePublicError,
} from '../src/server/security';

describe('Security Hardening', () => {
  const { server, cleanup, lanPin } = createAppServer();
  let baseUrl = '';
  let wsPort = 0;
  let cookieHeader = '';
  let csrfToken = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    wsPort = addr.port;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const authRes = await fetch(`${baseUrl}/api/auth/session`);
    cookieHeader = (authRes.headers.get('set-cookie') ?? '').split(';')[0];
    csrfToken = ((await authRes.json()) as { csrfToken: string }).csrfToken;
  });

  afterAll(async () => {
    cleanup();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('sets strict security headers (CSP without unsafe-inline, X-Frame-Options, nosniff, no X-Powered-By)', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('rejects unauthenticated requests to protected APIs with 401', async () => {
    const res = await fetch(`${baseUrl}/api/devices`);
    expect(res.status).toBe(401);
  });

  it('enforces CSRF token on state-changing POST requests (403 without token)', async () => {
    const res = await fetch(`${baseUrl}/api/qr/start`, {
      method: 'POST',
      headers: { Cookie: cookieHeader },
    });
    expect(res.status).toBe(403);
  });

  it('unlocks LAN session with valid PIN and rejects wrong PIN', async () => {
    const bad = await fetch(`${baseUrl}/api/auth/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '000000' }),
    });
    expect(bad.status).toBe(401);

    const good = await fetch(`${baseUrl}/api/auth/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: lanPin }),
    });
    expect(good.status).toBe(200);
    expect(good.headers.get('set-cookie')).toContain('HttpOnly');
    expect(good.headers.get('set-cookie')).toContain('SameSite=Strict');
  });

  it('blocks Cross-Site WebSocket Hijacking (CSWSH) from foreign Origin', async () => {
    const statusCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${wsPort}/ws/stream?serial=TEST_DEVICE`, {
        headers: { Origin: 'https://evil.example' },
      });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('error', () => {});
    });
    expect(statusCode).toBe(403);
  });

  it('validates serials, IP:Port, pairing codes, and control messages strictly', () => {
    expect(isValidSerial('192.168.0.10:38799')).toBe(true);
    expect(isValidSerial('adb-EXAMPLE00001-abc123._adb-tls-connect._tcp')).toBe(true);
    expect(isValidSerial('--help')).toBe(false);
    expect(isValidSerial('abc; rm -rf /')).toBe(false);

    expect(isValidHostPort('192.168.0.10:38799')).toBe(true);
    expect(isValidHostPort('999.1.1.1:80')).toBe(false);
    expect(isValidHostPort('192.168.1.1:99999')).toBe(false);

    expect(isValidPairCode('123456')).toBe(true);
    expect(isValidPairCode('12345')).toBe(false);
    expect(isValidPairCode('12345a')).toBe(false);

    expect(isValidControlMessage({ type: 'rotateDevice' })).toBe(true);
    expect(isValidControlMessage({ type: 'text', text: 'a'.repeat(5000) })).toBe(false);
    expect(isValidControlMessage({ type: 'unknown' })).toBe(false);

    const safeErr = sanitizePublicError(new Error('Command failed: /usr/local/bin/adb not found'));
    expect(safeErr).not.toContain('/usr/local');
    expect(safeErr).not.toContain('adb');

    expect(sanitizeUploadFileName('../../secret/foto final (1).jpg')).toBe('foto_final__1_.jpg');
    expect(sanitizeUploadFileName('...hidden.txt')).toBe('hidden.txt');
  });

  it('enforces strict brute-force lockout on LAN PIN unlock (429 after 5 attempts)', async () => {
    let lockedOut = false;
    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${baseUrl}/api/auth/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '999999' }),
      });
      if (res.status === 429) {
        lockedOut = true;
        break;
      }
    }
    expect(lockedOut).toBe(true);
  });

  it('enforces rate limiting on sensitive endpoints (429 after burst)', async () => {
    let hit429 = false;
    for (let i = 0; i < 18; i++) {
      const res = await fetch(`${baseUrl}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ hostPort: 'invalid', code: '000000' }),
      });
      if (res.status === 429) {
        hit429 = true;
        expect(res.headers.get('retry-after')).toBeTruthy();
        break;
      }
    }
    expect(hit429).toBe(true);
  });
});
