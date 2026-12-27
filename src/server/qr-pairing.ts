import crypto from 'node:crypto';
import { Bonjour, Browser, Service } from 'bonjour-service';
import QRCode from 'qrcode';
import { QrPairingSession } from '../shared/protocol.js';
import { connectDevice, listDevices, listMdnsServices, pairDevice } from './adb.js';

/**
 * Formato oficial de QR Code de Depuração por Wi-Fi do Android 11+:
 * WIFI:T:ADB;S:<service_name>;P:<password>;;
 */
export function buildAdbQrPayload(serviceName: string, password: string): string {
  return `WIFI:T:ADB;S:${serviceName};P:${password};;`;
}

interface ActiveSession {
  session: QrPairingSession;
  bonjour: Bonjour;
  pairingBrowser: Browser;
  connectBrowser: Browser;
  mdnsPoller: NodeJS.Timeout;
  timeout: NodeJS.Timeout;
  pairedHost?: string;
  handlingPair: boolean;
}

function randomAlphanumeric(length: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export class QrPairingManager {
  private sessions = new Map<string, ActiveSession>();

  async createSession(): Promise<QrPairingSession> {
    const id = crypto.randomBytes(6).toString('hex');
    const serviceName = `studio-${crypto.randomBytes(4).toString('hex')}`;
    const password = randomAlphanumeric(8);
    const qrPayload = buildAdbQrPayload(serviceName, password);

    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      width: 280,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });

    const session: QrPairingSession = {
      id,
      serviceName,
      password,
      qrPayload,
      qrDataUrl,
      status: 'waiting',
      message: 'Escaneie o QR Code no celular em: Depuração por Wi-Fi → Parear dispositivo com código QR.',
      createdAt: Date.now(),
    };

    const bonjour = new Bonjour();
    const pairingBrowser = bonjour.find({ type: 'adb-tls-pairing', protocol: 'tcp' });
    const connectBrowser = bonjour.find({ type: 'adb-tls-connect', protocol: 'tcp' });

    const timeout = setTimeout(() => {
      const active = this.sessions.get(id);
      if (active && active.session.status === 'waiting') {
        active.session.status = 'error';
        active.session.message = 'QR Code expirou. Gere um novo QR Code para tentar novamente.';
        this.cleanupMdns(id);
      }
    }, 3 * 60 * 1000);

    const mdnsPoller = setInterval(() => {
      void this.pollAdbMdns(id);
    }, 650);

    const active: ActiveSession = {
      session,
      bonjour,
      pairingBrowser,
      connectBrowser,
      mdnsPoller,
      timeout,
      handlingPair: false,
    };

    this.sessions.set(id, active);

    pairingBrowser.on('up', (service: Service) => {
      const ip = this.pickIpv4(service);
      if (ip && service.port) {
        void this.handlePairingTarget(id, service.name, ip, service.port);
      }
    });

    connectBrowser.on('up', (service: Service) => {
      const ip = this.pickIpv4(service);
      if (ip && service.port) {
        void this.handleConnectTarget(id, ip, service.port);
      }
    });

    return session;
  }

  getSession(id: string): QrPairingSession | undefined {
    return this.sessions.get(id)?.session;
  }

  cancelSession(id: string): void {
    this.cleanupMdns(id);
    this.sessions.delete(id);
  }

  destroyAll(): void {
    for (const id of this.sessions.keys()) {
      this.cleanupMdns(id);
    }
    this.sessions.clear();
  }

  private pickIpv4(service: Service): string | undefined {
    const candidates = service.addresses ?? [];
    const ipv4 = candidates.find((addr) => /^\d+\.\d+\.\d+\.\d+$/.test(addr));
    return ipv4 ?? service.referer?.address;
  }

  private async pollAdbMdns(id: string): Promise<void> {
    const active = this.sessions.get(id);
    if (!active || active.session.status === 'connected') return;

    const services = await listMdnsServices();
    if (active.session.status === 'waiting' && !active.handlingPair) {
      const targetLower = active.session.serviceName.toLowerCase();
      const pairSvc = services.find(
        (s) => s.type.includes('adb-tls-pairing') && s.name.toLowerCase() === targetLower
      );
      if (pairSvc) {
        console.log(`[qr-pairing] mDNS pairing service encontrado via adb: ${pairSvc.name} @ ${pairSvc.hostPort}`);
        await this.handlePairingTarget(id, pairSvc.name, pairSvc.ip, pairSvc.port);
      }
    } else if (active.session.status === 'connecting') {
      const connectSvc = services.find(
        (s) => s.type.includes('adb-tls-connect') && (!active.pairedHost || s.ip === active.pairedHost)
      );
      if (connectSvc) {
        await this.handleConnectTarget(id, connectSvc.ip, connectSvc.port);
      }
    }
  }

  private async handlePairingTarget(id: string, name: string, ip: string, port: number): Promise<void> {
    const active = this.sessions.get(id);
    if (!active || active.handlingPair || active.session.status === 'connected') return;

    // Comparação case-insensitive pois mDNS pode converter nomes para minúsculas
    if (name.toLowerCase() !== active.session.serviceName.toLowerCase()) return;

    console.log(`[qr-pairing] Iniciando adb pair ${ip}:${port} (sessão ${id})`);

    active.handlingPair = true;
    active.pairedHost = ip;
    active.session.status = 'pairing';
    active.session.message = `Aparelho detectado em ${ip}:${port}. Pareando...`;

    try {
      await pairDevice(`${ip}:${port}`, active.session.password);
      active.session.status = 'connecting';
      active.session.message = 'Pareado com sucesso! Conectando na porta de Depuração por Wi-Fi...';

      await this.tryAutoConnect(id, ip);
    } catch (err) {
      active.handlingPair = false;
      active.session.status = 'error';
      active.session.message = `Erro no pareamento: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private async handleConnectTarget(id: string, ip: string, port: number): Promise<void> {
    const active = this.sessions.get(id);
    if (!active || active.session.status !== 'connecting') return;
    if (active.pairedHost && ip !== active.pairedHost) return;

    try {
      const target = `${ip}:${port}`;
      await connectDevice(target);
      active.session.status = 'connected';
      active.session.serial = target;
      active.session.message = `Conectado ao celular (${target})! Abrindo tela...`;
      this.cleanupMdns(id);
    } catch (err) {
      active.session.message = `Tentando conectar em ${ip}:${port}... (${err instanceof Error ? err.message : ''})`;
    }
  }

  private async tryAutoConnect(id: string, expectedIp: string): Promise<void> {
    const active = this.sessions.get(id);
    if (!active) return;

    // 1. Verifica serviços _adb-tls-connect descobertos pelo próprio ADB mDNS
    const mdnsServices = await listMdnsServices();
    const adbSvc = mdnsServices.find((s) => s.type.includes('adb-tls-connect') && s.ip === expectedIp);
    if (adbSvc) {
      await this.handleConnectTarget(id, adbSvc.ip, adbSvc.port);
      return;
    }

    // 2. Verifica serviços já descobertos pelo bonjour-service
    const known = active.connectBrowser.services ?? [];
    for (const svc of known) {
      const ip = this.pickIpv4(svc);
      if (ip === expectedIp && svc.port) {
        await this.handleConnectTarget(id, ip, svc.port);
        return;
      }
    }

    // 3. Fallback: ADB 37 às vezes auto-conecta via mDNS interno logo após `adb pair`
    for (let attempt = 0; attempt < 6; attempt++) {
      await new Promise((r) => setTimeout(r, 700));
      const current = this.sessions.get(id);
      if (!current || current.session.status === 'connected') return;

      const devices = await listDevices();
      const onlineWifi = devices.find(
        (d) => d.state === 'device' && d.transport === 'wifi' && (d.serial.startsWith(expectedIp) || d.serial.includes('_adb-tls-connect'))
      );
      if (onlineWifi) {
        current.session.status = 'connected';
        current.session.serial = onlineWifi.serial;
        current.session.message = `Conectado automaticamente (${onlineWifi.model})!`;
        this.cleanupMdns(id);
        return;
      }
    }
  }

  private cleanupMdns(id: string): void {
    const active = this.sessions.get(id);
    if (!active) return;
    clearInterval(active.mdnsPoller);
    clearTimeout(active.timeout);
    try {
      active.pairingBrowser.stop();
      active.connectBrowser.stop();
      active.bonjour.destroy();
    } catch {
      // Ignora erros ao encerrar sockets mDNS
    }
  }
}
