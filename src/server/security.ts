import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { IncomingMessage } from 'node:http';
import type { ControlMessage } from '../shared/protocol.js';

const SERIAL_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;
const IPV4_PORT_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})$/;
const PAIR_CODE_REGEX = /^\d{6}$/;

export function isValidSerial(serial: unknown): serial is string {
  if (typeof serial !== 'string') return false;
  const trimmed = serial.trim();
  if (!trimmed || trimmed.startsWith('-')) return false;
  return SERIAL_REGEX.test(trimmed);
}

export function isValidHostPort(hostPort: unknown): hostPort is string {
  if (typeof hostPort !== 'string') return false;
  const match = IPV4_PORT_REGEX.exec(hostPort.trim());
  if (!match) return false;
  for (let i = 1; i <= 4; i++) {
    const octet = Number(match[i]);
    if (octet < 0 || octet > 255) return false;
  }
  const port = Number(match[5]);
  return port >= 1 && port <= 65535;
}

export function isValidPairCode(code: unknown): code is string {
  return typeof code === 'string' && PAIR_CODE_REGEX.test(code.trim());
}

export function isValidControlMessage(msg: unknown): msg is ControlMessage {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as Record<string, unknown>;
  switch (m.type) {
    case 'touch':
      return (
        (m.action === 'down' || m.action === 'up' || m.action === 'move') &&
        typeof m.pointerId === 'number' &&
        Number.isFinite(m.x) &&
        Number.isFinite(m.y) &&
        typeof m.width === 'number' &&
        m.width > 0 &&
        m.width <= 10000 &&
        typeof m.height === 'number' &&
        m.height > 0 &&
        m.height <= 10000 &&
        typeof m.buttons === 'number' &&
        typeof m.actionButton === 'number'
      );
    case 'scroll':
      return (
        Number.isFinite(m.x) &&
        Number.isFinite(m.y) &&
        typeof m.width === 'number' &&
        m.width > 0 &&
        typeof m.height === 'number' &&
        m.height > 0 &&
        Number.isFinite(m.hScroll) &&
        Number.isFinite(m.vScroll) &&
        typeof m.buttons === 'number'
      );
    case 'keycode':
      return (
        (m.action === 'down' || m.action === 'up') &&
        typeof m.keycode === 'number' &&
        Number.isInteger(m.keycode) &&
        m.keycode >= 0 &&
        m.keycode <= 1024
      );
    case 'text':
      return typeof m.text === 'string' && m.text.length > 0 && m.text.length <= 4096;
    case 'backOrScreenOn':
      return m.action === 'down' || m.action === 'up';
    case 'expandNotifications':
    case 'expandSettings':
    case 'collapsePanels':
    case 'rotateDevice':
      return true;
    case 'getClipboard':
      return m.copyKey === undefined || m.copyKey === 0 || m.copyKey === 1 || m.copyKey === 2;
    case 'setClipboard':
      return typeof m.text === 'string' && m.text.length <= 16384 && typeof m.paste === 'boolean';
    case 'setDisplayPower':
      return typeof m.on === 'boolean';
    default:
      return false;
  }
}

export function sanitizePublicError(err: unknown, fallback = 'Operação não pôde ser concluída.'): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (!raw) return fallback;
  // Remove caminhos locais de executáveis/diretórios e stack traces
  if (/[A-Za-z]:\\|\/usr\/|node_modules|at\s+\w+\s+\(/i.test(raw)) {
    if (/not found/i.test(raw)) return 'Dispositivo não encontrado ou desconectado.';
    if (/refused|unable to connect|failed to connect/i.test(raw)) return 'Não foi possível conectar ao dispositivo na rede.';
    if (/failed|wrong|incorrect/i.test(raw)) return 'Falha no pareamento. Verifique o código de 6 dígitos.';
    return fallback;
  }
  return raw.slice(0, 220);
}

/**
 * Headers de segurança estritos (OWASP / CSP sem 'unsafe-inline' ou 'unsafe-eval').
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self' ws: wss:",
      "form-action 'self'",
    ].join('; ')
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(self)');
  next();
}

/**
 * Rate limiter em memória por IP (sliding window).
 */
export function createRateLimiter(options: { windowMs: number; max: number; message?: string }) {
  const hits = new Map<string, number[]>();
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) hits.delete(key);
      else hits.set(key, fresh);
    }
  }, Math.max(30_000, options.windowMs));
  cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const prev = (hits.get(ip) ?? []).filter((t) => t > cutoff);

    if (prev.length >= options.max) {
      const retrySec = Math.max(1, Math.ceil((prev[0] + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: options.message ?? 'Muitas requisições. Aguarde alguns segundos antes de tentar novamente.',
      });
      return;
    }

    prev.push(now);
    hits.set(ip, prev);
    next();
  };
}

export function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Gerenciador de sessão HttpOnly + proteção CSRF (double-submit / token de sessão)
 * + verificação de Origin em WebSockets (anti-CSWSH).
 */
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

export class SessionGuard {
  public readonly lanPin: string;
  private readonly sessionTokens = new Map<string, { csrfToken: string; createdAt: number }>();

  constructor() {
    this.lanPin = process.env.ACCESS_PIN?.trim() || String(crypto.randomInt(100000, 999999));
  }

  issueSession(res: Response, isHttps = false): { csrfToken: string } {
    const sid = crypto.randomBytes(24).toString('base64url');
    const csrfToken = crypto.randomBytes(24).toString('base64url');
    this.sessionTokens.set(sid, { csrfToken, createdAt: Date.now() });

    // Limita total de sessões ativas em memória
    if (this.sessionTokens.size > 64) {
      const oldest = this.sessionTokens.keys().next().value;
      if (oldest) this.sessionTokens.delete(oldest);
    }

    const secureFlag = isHttps ? '; Secure' : '';
    res.setHeader(
      'Set-Cookie',
      `cr_sid=${encodeURIComponent(sid)}; HttpOnly; SameSite=Strict${secureFlag}; Path=/; Max-Age=43200`
    );
    return { csrfToken };
  }

  getSessionFromRequest(req: IncomingMessage): { sid: string; csrfToken: string } | null {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies.cr_sid;
    if (!sid) return null;
    const entry = this.sessionTokens.get(sid);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > SESSION_TTL_MS) {
      this.sessionTokens.delete(sid);
      return null;
    }
    return { sid, csrfToken: entry.csrfToken };
  }

  verifyAuth = (req: Request, res: Response, next: NextFunction): void => {
    const session = this.getSessionFromRequest(req);
    if (!session) {
      res.status(401).json({ error: 'Sessão não autorizada. Recarregue a página ou informe o PIN de acesso.' });
      return;
    }
    next();
  };

  verifyCsrf = (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const session = this.getSessionFromRequest(req);
    const headerToken = req.header('X-CSRF-Token');
    if (!session || !headerToken || !timingSafeEqualStr(session.csrfToken, headerToken)) {
      res.status(403).json({ error: 'Token CSRF inválido ou ausente.' });
      return;
    }
    next();
  };

  verifyWebSocketOriginAndAuth(req: IncomingMessage): { ok: boolean; reason?: string } {
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (origin && host) {
      try {
        const originUrl = new URL(origin);
        if (originUrl.host !== host) {
          return { ok: false, reason: 'Origem WebSocket não autorizada (CSWSH bloqueado).' };
        }
      } catch {
        return { ok: false, reason: 'Cabeçalho Origin inválido.' };
      }
    }

    const session = this.getSessionFromRequest(req);
    if (!session && !isLoopbackAddress(req.socket.remoteAddress)) {
      return { ok: false, reason: 'Sessão WebSocket não autenticada.' };
    }
    return { ok: true };
  }
}
