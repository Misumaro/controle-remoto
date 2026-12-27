import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { DEFAULT_STREAM_CONFIG, StreamConfig, WS_PACKET_TYPE } from '../shared/protocol.js';
import {
  ALLOWED_PHONE_DIRS,
  AllowedPhoneDir,
  connectDevice,
  disconnectDevice,
  enableWirelessTcpIp,
  findProjectRoot,
  getLocalLanAddresses,
  listDevices,
  listMdnsServices,
  listPhoneFiles,
  pairDevice,
  pullPhoneFile,
  pushFileToDownloads,
  resolveToolPaths,
  SCRCPY_VERSION,
  takeScreenshot,
} from './adb.js';
import { QrPairingManager } from './qr-pairing.js';
import { encodeWsJson } from './scrcpy-protocol.js';
import { ScrcpySession } from './scrcpy-session.js';
import {
  createRateLimiter,
  isLoopbackAddress,
  isValidControlMessage,
  isValidHostPort,
  isValidPairCode,
  isValidSerial,
  sanitizePublicError,
  securityHeadersMiddleware,
  SessionGuard,
  timingSafeEqualStr,
} from './security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = findProjectRoot(__dirname);
const DIST_CLIENT_DIR = path.join(ROOT_DIR, 'dist', 'client');

export function createAppServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: '32kb' }));

  const guard = new SessionGuard();
  const qrManager = new QrPairingManager();

  const generalApiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 600,
    message: 'Limite de requisições excedido. Aguarde um instante.',
  });

  const sensitiveLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 15,
    message: 'Muitas tentativas de pareamento. Aguarde 1 minuto.',
  });

  const pinUnlockLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    max: 5,
    message: 'Muitas tentativas de PIN incorreto. Aguarde 5 minutos.',
  });

  const screenshotLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 15,
    message: 'Muitas capturas de tela em sequência. Aguarde alguns segundos.',
  });

  const uploadLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 10,
    message: 'Muitos envios de arquivo em sequência. Aguarde um instante.',
  });

  app.use('/api/', generalApiLimiter);

  app.get('/api/health', (_req, res) => {
    const tools = resolveToolPaths();
    res.json({
      ok: true,
      scrcpyVersion: SCRCPY_VERSION,
      adbReady: tools.adbExists,
      serverReady: tools.serverExists,
      lanIps: getLocalLanAddresses(),
      securityHardened: true,
    });
  });

  app.get('/api/auth/session', (req, res) => {
    const existing = guard.getSessionFromRequest(req);
    if (existing) {
      res.json({
        authenticated: true,
        csrfToken: existing.csrfToken,
        isLocal: isLoopbackAddress(req.socket.remoteAddress),
      });
      return;
    }

    if (isLoopbackAddress(req.socket.remoteAddress)) {
      const isHttps = req.secure || req.header('x-forwarded-proto') === 'https';
      const { csrfToken } = guard.issueSession(res, isHttps);
      res.json({ authenticated: true, csrfToken, isLocal: true });
      return;
    }

    res.json({ authenticated: false, requiresPin: true, isLocal: false });
  });

  app.post('/api/auth/unlock', pinUnlockLimiter, (req, res) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!pin || !timingSafeEqualStr(pin, guard.lanPin)) {
      res.status(401).json({ error: 'PIN de acesso incorreto.' });
      return;
    }
    const isHttps = req.secure || req.header('x-forwarded-proto') === 'https';
    const { csrfToken } = guard.issueSession(res, isHttps);
    res.json({ authenticated: true, csrfToken });
  });

  // Todas as rotas de controle abaixo exigem sessão autenticada + proteção CSRF em mutações
  app.use('/api/devices', guard.verifyAuth);
  app.use('/api/qr', guard.verifyAuth, guard.verifyCsrf);
  app.use('/api/pair', guard.verifyAuth, guard.verifyCsrf, sensitiveLimiter);
  app.use('/api/pair-and-connect', guard.verifyAuth, guard.verifyCsrf, sensitiveLimiter);
  app.use('/api/connect', guard.verifyAuth, guard.verifyCsrf, sensitiveLimiter);
  app.use('/api/disconnect', guard.verifyAuth, guard.verifyCsrf);
  app.use('/api/tcpip', guard.verifyAuth, guard.verifyCsrf, sensitiveLimiter);
  app.use('/api/screenshot', guard.verifyAuth, screenshotLimiter);
  app.use('/api/upload', guard.verifyAuth, guard.verifyCsrf, uploadLimiter);
  app.use('/api/files', guard.verifyAuth);
  app.use('/api/download', guard.verifyAuth, uploadLimiter);

  app.get('/api/devices', async (_req, res) => {
    try {
      const [devices, mdns] = await Promise.all([listDevices(), listMdnsServices()]);
      const connectedSerials = new Set(devices.map((d) => d.serial));
      const discovered = mdns
        .filter((s) => s.type.includes('adb-tls-connect') && !connectedSerials.has(s.hostPort))
        .map((s) => ({ name: s.name, hostPort: s.hostPort, ip: s.ip, port: s.port }));
      const pairingServices = mdns
        .filter((s) => s.type.includes('adb-tls-pairing'))
        .map((s) => ({ name: s.name, hostPort: s.hostPort, ip: s.ip, port: s.port }));
      res.json({ devices, discovered, pairingServices });
    } catch (err) {
      console.error('[api/devices]', err);
      res.status(500).json({ error: sanitizePublicError(err, 'Erro ao listar dispositivos.') });
    }
  });

  app.post('/api/qr/start', sensitiveLimiter, async (_req, res) => {
    try {
      const session = await qrManager.createSession();
      res.json({ session });
    } catch (err) {
      console.error('[api/qr/start]', err);
      res.status(500).json({ error: sanitizePublicError(err, 'Erro ao gerar QR Code.') });
    }
  });

  app.get('/api/qr/:id', (req, res) => {
    if (!/^[a-f0-9]{12}$/.test(req.params.id)) {
      res.status(400).json({ error: 'ID de sessão QR inválido.' });
      return;
    }
    const session = qrManager.getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Sessão QR não encontrada' });
      return;
    }
    res.json({ session });
  });

  app.delete('/api/qr/:id', (req, res) => {
    if (!/^[a-f0-9]{12}$/.test(req.params.id)) {
      res.status(400).json({ error: 'ID de sessão QR inválido.' });
      return;
    }
    qrManager.cancelSession(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/pair', async (req, res) => {
    const { hostPort, code } = req.body ?? {};
    if (!isValidHostPort(hostPort)) {
      res.status(400).json({ error: 'Endereço inválido. Use o formato IP:Porta (ex: 192.168.0.10:37451).' });
      return;
    }
    if (!isValidPairCode(code)) {
      res.status(400).json({ error: 'Código de pareamento inválido. Informe exatamente 6 dígitos numéricos.' });
      return;
    }
    try {
      const output = await pairDevice(hostPort, code);
      res.json({ ok: true, output });
    } catch (err) {
      console.error('[api/pair]', err);
      res.status(400).json({ error: sanitizePublicError(err, 'Falha ao parear dispositivo.') });
    }
  });

  app.post('/api/pair-and-connect', async (req, res) => {
    const { hostPort, code } = req.body ?? {};
    if (!isValidHostPort(hostPort)) {
      res.status(400).json({ error: 'Endereço de pareamento inválido.' });
      return;
    }
    if (!isValidPairCode(code)) {
      res.status(400).json({ error: 'Informe o código numérico de 6 dígitos.' });
      return;
    }
    try {
      await pairDevice(hostPort, code);
      const targetIp = hostPort.split(':')[0];

      let serial: string | null = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        const mdns = await listMdnsServices();
        const conn = mdns.find((s) => s.type.includes('adb-tls-connect') && s.ip === targetIp);
        if (conn) {
          await connectDevice(conn.hostPort);
          serial = conn.hostPort;
          break;
        }
        const devs = await listDevices();
        const found = devs.find((d) => d.state === 'device' && d.transport === 'wifi' && d.serial.startsWith(targetIp));
        if (found) {
          serial = found.serial;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }

      res.json({ ok: true, serial });
    } catch (err) {
      console.error('[api/pair-and-connect]', err);
      res.status(400).json({ error: sanitizePublicError(err, 'Falha no pareamento automático.') });
    }
  });

  app.post('/api/connect', async (req, res) => {
    const { hostPort } = req.body ?? {};
    if (!isValidHostPort(hostPort)) {
      res.status(400).json({ error: 'Endereço inválido. Use IP:Porta (ex: 192.168.0.10:41235).' });
      return;
    }
    try {
      const output = await connectDevice(hostPort);
      res.json({ ok: true, output });
    } catch (err) {
      console.error('[api/connect]', err);
      res.status(400).json({ error: sanitizePublicError(err, 'Não foi possível conectar ao dispositivo.') });
    }
  });

  app.post('/api/disconnect', async (req, res) => {
    const { serial, revokeKeys } = req.body ?? {};
    if (!isValidSerial(serial)) {
      res.status(400).json({ error: 'Serial de dispositivo inválido.' });
      return;
    }
    try {
      const output = await disconnectDevice(serial, Boolean(revokeKeys));
      res.json({ ok: true, output });
    } catch (err) {
      console.error('[api/disconnect]', err);
      res.status(400).json({ error: sanitizePublicError(err, 'Erro ao desconectar dispositivo.') });
    }
  });

  app.post('/api/tcpip', async (req, res) => {
    const { serial, port } = req.body ?? {};
    if (!isValidSerial(serial)) {
      res.status(400).json({ error: 'Serial USB inválido.' });
      return;
    }
    const targetPort = port ? Number(port) : 5555;
    if (!Number.isInteger(targetPort) || targetPort < 1024 || targetPort > 65535) {
      res.status(400).json({ error: 'Porta TCP/IP inválida (use entre 1024 e 65535).' });
      return;
    }
    try {
      const result = await enableWirelessTcpIp(serial, targetPort);
      res.json({ ok: true, ...result });
    } catch (err) {
      console.error('[api/tcpip]', err);
      res.status(400).json({ error: sanitizePublicError(err, 'Erro ao ativar modo Wi-Fi TCP/IP.') });
    }
  });

  app.post(
    '/api/upload/:serial',
    express.raw({ type: 'application/octet-stream', limit: '50mb' }),
    async (req, res) => {
      const serial = decodeURIComponent(req.params.serial);
      if (!isValidSerial(serial)) {
        res.status(400).json({ error: 'Serial de dispositivo inválido.' });
        return;
      }
      const rawName = req.header('X-File-Name') ?? 'arquivo.bin';
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Arquivo vazio ou formato inválido.' });
        return;
      }
      try {
        const remotePath = await pushFileToDownloads(serial, decodeURIComponent(rawName), req.body);
        res.json({ ok: true, remotePath });
      } catch (err) {
        console.error('[api/upload]', err);
        res.status(500).json({ error: sanitizePublicError(err, 'Não foi possível enviar o arquivo ao celular.') });
      }
    }
  );

  app.get('/api/files/:serial', async (req, res) => {
    const serial = decodeURIComponent(req.params.serial);
    if (!isValidSerial(serial)) {
      res.status(400).json({ error: 'Serial de dispositivo inválido.' });
      return;
    }
    const rawDir = String(req.query.dir ?? 'Download');
    if (!(rawDir in ALLOWED_PHONE_DIRS)) {
      res.status(400).json({ error: 'Pasta não permitida.' });
      return;
    }
    try {
      const files = await listPhoneFiles(serial, rawDir as AllowedPhoneDir);
      res.json({ files });
    } catch (err) {
      console.error('[api/files]', err);
      res.status(500).json({ error: sanitizePublicError(err, 'Não foi possível listar arquivos do celular.') });
    }
  });

  app.get('/api/download/:serial', async (req, res) => {
    const serial = decodeURIComponent(req.params.serial);
    if (!isValidSerial(serial)) {
      res.status(400).json({ error: 'Serial de dispositivo inválido.' });
      return;
    }
    const rawDir = String(req.query.dir ?? 'Download');
    const fileName = String(req.query.name ?? '');
    if (!(rawDir in ALLOWED_PHONE_DIRS) || !fileName) {
      res.status(400).json({ error: 'Parâmetros de download inválidos.' });
      return;
    }
    try {
      const data = await pullPhoneFile(serial, rawDir as AllowedPhoneDir, fileName);
      const safeHeaderName = fileName.replace(/["\\\r\n]/g, '_');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeHeaderName}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(data);
    } catch (err) {
      console.error('[api/download]', err);
      res.status(400).json({ error: sanitizePublicError(err, 'Não foi possível baixar o arquivo do celular.') });
    }
  });

  app.get('/api/screenshot/:serial', async (req, res) => {
    const serial = decodeURIComponent(req.params.serial);
    if (!isValidSerial(serial)) {
      res.status(400).json({ error: 'Serial de dispositivo inválido.' });
      return;
    }
    try {
      const png = await takeScreenshot(serial);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `attachment; filename="captura-${Date.now()}.png"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(png);
    } catch (err) {
      console.error('[api/screenshot]', err);
      res.status(500).json({ error: sanitizePublicError(err, 'Não foi possível capturar a tela.') });
    }
  });

  if (fs.existsSync(DIST_CLIENT_DIR)) {
    app.use(express.static(DIST_CLIENT_DIR));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(DIST_CLIENT_DIR, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/ws/stream') {
      socket.destroy();
      return;
    }

    const authCheck = guard.verifyWebSocketOriginAndAuth(request);
    if (!authCheck.ok) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      const serial = url.searchParams.get('serial');
      if (!isValidSerial(serial)) {
        ws.send(encodeWsJson(WS_PACKET_TYPE.STATUS, { message: 'Serial do dispositivo inválido.', isError: true }));
        ws.close();
        return;
      }

      const config: StreamConfig = {
        maxSize: clampInt(url.searchParams.get('maxSize'), DEFAULT_STREAM_CONFIG.maxSize, 0, 2400),
        maxFps: clampInt(url.searchParams.get('maxFps'), DEFAULT_STREAM_CONFIG.maxFps, 15, 120),
        bitRate: clampInt(url.searchParams.get('bitRate'), DEFAULT_STREAM_CONFIG.bitRate, 1_000_000, 24_000_000),
        stayAwake: url.searchParams.get('stayAwake') !== 'false',
        turnScreenOff: url.searchParams.get('turnScreenOff') === 'true',
        audio: url.searchParams.get('audio') !== 'false',
        audioDup: url.searchParams.get('audioDup') !== 'false',
      };

      const session = new ScrcpySession(serial, config, ws);

      ws.on('message', (raw, isBinary) => {
        if (isBinary) return;
        try {
          const parsed: unknown = JSON.parse(raw.toString('utf8'));
          if (!isValidControlMessage(parsed)) return;
          session.sendControl(parsed);
        } catch {
          // Ignora mensagens malformadas
        }
      });

      ws.on('close', () => {
        void session.stop();
      });

      ws.on('error', () => {
        void session.stop();
      });

      session.start().catch((err) => {
        console.error('[ws/stream]', err);
        ws.send(
          encodeWsJson(WS_PACKET_TYPE.STATUS, {
            message: sanitizePublicError(err, 'Erro ao iniciar espelhamento.'),
            isError: true,
          })
        );
        void session.stop();
      });
    });
  });

  const cleanup = () => {
    qrManager.destroyAll();
    wss.close();
  };

  return { app, server, cleanup, lanPin: guard.lanPin };
}

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const PORT = Number(process.env.PORT) || 3000;
  const { server, cleanup, lanPin } = createAppServer();

  server.listen(PORT, '0.0.0.0', () => {
    const ips = getLocalLanAddresses();
    console.log('');
    console.log('======================================================');
    console.log('  Controle remoto — Espelhamento Android no Navegador');
    console.log('======================================================');
    console.log(`  Local: http://localhost:${PORT} (acesso direto)`);
    for (const ip of ips) {
      console.log(`  Rede:  http://${ip}:${PORT} (PIN de acesso: ${lanPin})`);
    }
    console.log('======================================================');
    console.log('');
  });

  process.on('SIGINT', () => {
    cleanup();
    server.close(() => process.exit(0));
  });
}
