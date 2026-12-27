import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DeviceInfo } from '../shared/protocol.js';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function findProjectRoot(startDir = __dirname): string {
  let dir = startDir;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(startDir, '../..');
}

const ROOT_DIR = findProjectRoot(__dirname);

export const SCRCPY_VERSION = '5.1';

export interface ToolPaths {
  adbPath: string;
  scrcpyServerPath: string;
  adbExists: boolean;
  serverExists: boolean;
}

export function resolveToolPaths(): ToolPaths {
  const bundledDir = path.join(ROOT_DIR, 'bin', `scrcpy-win64-v${SCRCPY_VERSION}`);
  const adbBinary = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const bundledAdb = path.join(bundledDir, adbBinary);
  const bundledServer = path.join(bundledDir, 'scrcpy-server');

  const adbPath = fs.existsSync(bundledAdb) ? bundledAdb : adbBinary;
  const scrcpyServerPath = bundledServer;

  return {
    adbPath,
    scrcpyServerPath,
    adbExists: fs.existsSync(bundledAdb),
    serverExists: fs.existsSync(bundledServer),
  };
}

export async function runAdb(args: string[], timeoutMs = 15_000): Promise<{ stdout: string; stderr: string }> {
  const { adbPath } = resolveToolPaths();
  const result = await execFileAsync(adbPath, args, {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
  });
  return {
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

export async function runAdbBinary(args: string[], timeoutMs = 15_000): Promise<Buffer> {
  const { adbPath } = resolveToolPaths();
  return new Promise((resolve, reject) => {
    const child = spawn(adbPath, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Timeout ao executar comando ADB'));
    }, timeoutMs);

    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.stderr.on('data', (d: Buffer) => errChunks.push(d));
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(new Error(Buffer.concat(errChunks).toString('utf8') || `ADB saiu com código ${code}`));
      }
    });
  });
}

export function parseAdbDevicesOutput(output: string): DeviceInfo[] {
  const lines = output.split(/\r?\n/);
  const devices: DeviceInfo[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('List of devices') || line.startsWith('*')) continue;

    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;

    const serial = parts[0];
    const state = parts[1];
    const props = new Map<string, string>();
    for (let i = 2; i < parts.length; i++) {
      const [k, v] = parts[i].split(':');
      if (k && v) props.set(k, v);
    }

    const isWifi = serial.includes(':') || serial.includes('_adb-tls-connect');
    const rawModel = props.get('model') ?? serial;
    devices.push({
      serial,
      state,
      model: rawModel.replace(/_/g, ' '),
      product: props.get('product'),
      transport: isWifi ? 'wifi' : 'usb',
    });
  }

  return devices;
}

export async function listDevices(): Promise<DeviceInfo[]> {
  const { stdout } = await runAdb(['devices', '-l']);
  const devices = parseAdbDevicesOutput(stdout);

  await Promise.all(
    devices.map(async (dev) => {
      if (dev.state !== 'device') return;
      try {
        const [verRes, batRes] = await Promise.all([
          runAdb(['-s', dev.serial, 'shell', 'getprop', 'ro.build.version.release'], 3000),
          runAdb(['-s', dev.serial, 'shell', 'dumpsys', 'battery'], 3000),
        ]);
        const ver = verRes.stdout.trim();
        if (ver) dev.androidVersion = ver;

        const levelMatch = batRes.stdout.match(/level:\s*(\d+)/i);
        if (levelMatch) dev.battery = Number(levelMatch[1]);
      } catch {
        // Ignora falhas de metadados opcionais
      }
    })
  );

  return devices;
}

export async function pairDevice(hostPort: string, code: string): Promise<string> {
  const { stdout, stderr } = await runAdb(['pair', hostPort.trim(), code.trim()], 20_000);
  const combined = `${stdout}\n${stderr}`.trim();
  if (/failed|error|unable/i.test(combined) && !/successfully paired/i.test(combined)) {
    throw new Error(combined || 'Falha ao parear dispositivo');
  }
  return combined;
}

export async function connectDevice(hostPort: string): Promise<string> {
  const { stdout, stderr } = await runAdb(['connect', hostPort.trim()], 15_000);
  const combined = `${stdout}\n${stderr}`.trim();
  if (/failed|cannot|unable|refused/i.test(combined) && !/connected to|already connected/i.test(combined)) {
    throw new Error(combined || 'Falha ao conectar no dispositivo');
  }
  return combined;
}

export async function disconnectDevice(serial: string, revokeKeys = false): Promise<string> {
  const cleanSerial = serial.trim();
  // Remove binário temporário do scrcpy no aparelho antes de desconectar
  try {
    await runAdb(['-s', cleanSerial, 'shell', 'rm', '-f', '/data/local/tmp/scrcpy-server.jar'], 4000);
  } catch {
    // Ignora se já estiver desconectado
  }

  let combined = '';
  try {
    const { stdout, stderr } = await runAdb(['disconnect', cleanSerial], 8_000);
    combined = `${stdout}\n${stderr}`.trim();
  } catch {
    // Dispositivos mDNS (_adb-tls-connect._tcp) podem precisar desconectar todas as sessões TCP
  }

  // Garante que nenhuma sessão Wi-Fi residual fique conectada
  if (cleanSerial.includes('_adb-tls-connect')) {
    try {
      await runAdb(['disconnect'], 8_000);
    } catch {
      // Ignora
    }
  }

  if (revokeKeys) {
    try {
      await runAdb(['kill-server'], 5_000);
    } catch {
      // Ignora
    }
    const androidDir = path.join(os.homedir(), '.android');
    for (const file of ['adbkey', 'adbkey.pub']) {
      const full = path.join(androidDir, file);
      if (fs.existsSync(full)) {
        fs.rmSync(full, { force: true });
      }
    }
    combined = `${combined}\nChaves ADB deste PC revogadas. Novo pareamento será exigido.`.trim();
  }

  return combined || 'Dispositivo desconectado.';
}

export async function enableWirelessTcpIp(serial: string, port = 5555): Promise<{ ip: string; address: string }> {
  await runAdb(['-s', serial, 'tcpip', String(port)], 10_000);
  const { stdout } = await runAdb(['-s', serial, 'shell', 'ip', 'route'], 5000);
  const match = stdout.match(/src\s+(\d+\.\d+\.\d+\.\d+)/);
  if (!match) {
    throw new Error('Modo TCP/IP ativado, mas não foi possível detectar o IP Wi-Fi do celular.');
  }
  const ip = match[1];
  const address = `${ip}:${port}`;
  await new Promise((r) => setTimeout(r, 1200));
  await connectDevice(address);
  return { ip, address };
}

export async function takeScreenshot(serial: string): Promise<Buffer> {
  return runAdbBinary(['-s', serial, 'exec-out', 'screencap', '-p'], 10_000);
}

export function sanitizeUploadFileName(rawName: string): string {
  // Remove qualquer caractere especial e espaços para evitar word-splitting no shell remoto do Android
  const base = path.basename(rawName).replace(/[^A-Za-z0-9._-]/g, '_').trim();
  const clean = base.replace(/^\.+/, '');
  return clean.slice(0, 120) || `arquivo-${Date.now()}.bin`;
}

export async function pushFileToDownloads(serial: string, fileName: string, data: Buffer): Promise<string> {
  const safeName = sanitizeUploadFileName(fileName);
  const tmpFile = path.join(os.tmpdir(), `cr-upload-${Date.now()}-${safeName}`);
  const remotePath = `/sdcard/Download/${safeName}`;
  try {
    fs.writeFileSync(tmpFile, data);
    await runAdb(['-s', serial, 'push', tmpFile, remotePath], 60_000);
    // Notifica a Galeria/MediaStore do Android para o arquivo aparecer imediatamente
    try {
      await runAdb(
        [
          '-s',
          serial,
          'shell',
          'am',
          'broadcast',
          '-a',
          'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
          '-d',
          `file://${remotePath}`,
        ],
        5_000
      );
    } catch {
      // Ignora se o broadcast não for suportado
    }
    return remotePath;
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

export const ALLOWED_PHONE_DIRS = {
  Download: '/sdcard/Download',
  Camera: '/sdcard/DCIM/Camera',
} as const;

export type AllowedPhoneDir = keyof typeof ALLOWED_PHONE_DIRS;

export interface PhoneFileEntry {
  name: string;
  size: number;
  dir: AllowedPhoneDir;
}

export async function listPhoneFiles(serial: string, dir: AllowedPhoneDir): Promise<PhoneFileEntry[]> {
  const remoteDir = ALLOWED_PHONE_DIRS[dir];
  const { stdout } = await runAdb(['-s', serial, 'shell', 'ls', '-lt', remoteDir], 8_000);
  const entries: PhoneFileEntry[] = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    // Formato ls -l Android: -rw-rw---- 1 u0_a123 media_rw 123456 2026-12-26 21:30 nome do arquivo.jpg
    if (!line.startsWith('-')) continue;
    const match = line.match(/^-\S+\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+(.+)$/);
    if (!match) continue;
    const size = Number.parseInt(match[1], 10);
    const name = match[2].trim();
    if (!name || name.includes('/') || name.includes('..') || name.startsWith('.')) continue;
    entries.push({ name, size: Number.isNaN(size) ? 0 : size, dir });
    if (entries.length >= 25) break;
  }

  return entries;
}

export async function pullPhoneFile(serial: string, dir: AllowedPhoneDir, fileName: string): Promise<Buffer> {
  if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..') || fileName.startsWith('-')) {
    throw new Error('Nome de arquivo inválido.');
  }
  const remotePath = `${ALLOWED_PHONE_DIRS[dir]}/${fileName}`;
  const tmpFile = path.join(os.tmpdir(), `cr-pull-${Date.now()}-${sanitizeUploadFileName(fileName)}`);
  try {
    await runAdb(['-s', serial, 'pull', remotePath, tmpFile], 60_000);
    return fs.readFileSync(tmpFile);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

export interface MdnsServiceInfo {
  name: string;
  type: string;
  hostPort: string;
  ip: string;
  port: number;
}

export function parseAdbMdnsOutput(output: string): MdnsServiceInfo[] {
  const services: MdnsServiceInfo[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('List of')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 3) continue;
    const [name, type, hostPort] = parts;
    const lastColon = hostPort.lastIndexOf(':');
    if (lastColon === -1) continue;
    const ip = hostPort.slice(0, lastColon);
    const port = Number.parseInt(hostPort.slice(lastColon + 1), 10);
    if (!Number.isNaN(port)) {
      services.push({ name, type, hostPort, ip, port });
    }
  }
  return services;
}

export async function listMdnsServices(): Promise<MdnsServiceInfo[]> {
  try {
    const { stdout } = await runAdb(['mdns', 'services'], 5000);
    return parseAdbMdnsOutput(stdout);
  } catch {
    return [];
  }
}

export function getLocalLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}
