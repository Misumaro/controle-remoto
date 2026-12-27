import { Adb, AdbDaemonTransport, type AdbSocket } from '@yume-chan/adb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import { AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';
import type { ControlMessage, StreamConfig, VideoMeta } from '../../shared/protocol';

const SCRCPY_VERSION = '5.1';
const REMOTE_SERVER_PATH = '/data/local/tmp/scrcpy-server.jar';
const AUDIO_CODEC_RAW = 0x00726177;

const PACKET_FLAG_META = 1n << 63n;
const PACKET_FLAG_CONFIG = 1n << 62n;
const PACKET_FLAG_KEY_FRAME = 1n << 61n;
const PACKET_PTS_MASK = (1n << 61n) - 1n;

const SCRCPY_CONTROL_TYPE = {
  INJECT_KEYCODE: 0,
  INJECT_TEXT: 1,
  INJECT_TOUCH_EVENT: 2,
  INJECT_SCROLL_EVENT: 3,
  BACK_OR_SCREEN_ON: 4,
  EXPAND_NOTIFICATION_PANEL: 5,
  EXPAND_SETTINGS_PANEL: 6,
  COLLAPSE_PANELS: 7,
  GET_CLIPBOARD: 8,
  SET_CLIPBOARD: 9,
  SET_DISPLAY_POWER: 10,
  ROTATE_DEVICE: 11,
} as const;

let clipboardSeq = 1n;

function floatToI16FixedPoint(value: number): number {
  const clamped = Math.max(-1, Math.min(1, value));
  return Math.max(-0x8000, Math.min(0x7fff, Math.round(clamped * 0x7fff)));
}

/**
 * Serializa ControlMessage para o pacote binário nativo do scrcpy v5.1
 * usando apenas Uint8Array/DataView (compatível 100% no navegador).
 */
export function serializeBrowserControlMessage(msg: ControlMessage): Uint8Array {
  const enc = new TextEncoder();
  switch (msg.type) {
    case 'keycode': {
      const buf = new Uint8Array(14);
      const view = new DataView(buf.buffer);
      view.setUint8(0, SCRCPY_CONTROL_TYPE.INJECT_KEYCODE);
      view.setUint8(1, msg.action === 'down' ? 0 : 1);
      view.setUint32(2, msg.keycode >>> 0, false);
      view.setUint32(6, (msg.repeat ?? 0) >>> 0, false);
      view.setUint32(10, (msg.metaState ?? 0) >>> 0, false);
      return buf;
    }
    case 'text': {
      const bytes = enc.encode(msg.text);
      const buf = new Uint8Array(5 + bytes.length);
      const view = new DataView(buf.buffer);
      view.setUint8(0, SCRCPY_CONTROL_TYPE.INJECT_TEXT);
      view.setUint32(1, bytes.length, false);
      buf.set(bytes, 5);
      return buf;
    }
    case 'touch': {
      const buf = new Uint8Array(32);
      const view = new DataView(buf.buffer);
      const action = msg.action === 'down' ? 0 : msg.action === 'up' ? 1 : 2;
      const pointerId = msg.pointerId < 0 ? 0xffffffffffffffffn : BigInt(msg.pointerId);
      const pressure = msg.action === 'up' ? 0 : 0xffff;
      view.setUint8(0, SCRCPY_CONTROL_TYPE.INJECT_TOUCH_EVENT);
      view.setUint8(1, action);
      view.setBigUint64(2, pointerId, false);
      view.setInt32(10, Math.round(msg.x), false);
      view.setInt32(14, Math.round(msg.y), false);
      view.setUint16(18, Math.max(1, Math.min(0xffff, Math.round(msg.width))), false);
      view.setUint16(20, Math.max(1, Math.min(0xffff, Math.round(msg.height))), false);
      view.setUint16(22, pressure, false);
      view.setUint32(24, msg.actionButton >>> 0, false);
      view.setUint32(28, msg.buttons >>> 0, false);
      return buf;
    }
    case 'scroll': {
      const buf = new Uint8Array(21);
      const view = new DataView(buf.buffer);
      view.setUint8(0, SCRCPY_CONTROL_TYPE.INJECT_SCROLL_EVENT);
      view.setInt32(1, Math.round(msg.x), false);
      view.setInt32(5, Math.round(msg.y), false);
      view.setUint16(9, Math.max(1, Math.min(0xffff, Math.round(msg.width))), false);
      view.setUint16(11, Math.max(1, Math.min(0xffff, Math.round(msg.height))), false);
      view.setInt16(13, floatToI16FixedPoint(msg.hScroll), false);
      view.setInt16(15, floatToI16FixedPoint(msg.vScroll), false);
      view.setUint32(17, msg.buttons >>> 0, false);
      return buf;
    }
    case 'backOrScreenOn':
      return new Uint8Array([SCRCPY_CONTROL_TYPE.BACK_OR_SCREEN_ON, msg.action === 'down' ? 0 : 1]);
    case 'expandNotifications':
      return new Uint8Array([SCRCPY_CONTROL_TYPE.EXPAND_NOTIFICATION_PANEL]);
    case 'expandSettings':
      return new Uint8Array([SCRCPY_CONTROL_TYPE.EXPAND_SETTINGS_PANEL]);
    case 'collapsePanels':
      return new Uint8Array([SCRCPY_CONTROL_TYPE.COLLAPSE_PANELS]);
    case 'getClipboard':
      return new Uint8Array([SCRCPY_CONTROL_TYPE.GET_CLIPBOARD, msg.copyKey ?? 0]);
    case 'setClipboard': {
      const bytes = enc.encode(msg.text);
      const buf = new Uint8Array(14 + bytes.length);
      const view = new DataView(buf.buffer);
      view.setUint8(0, SCRCPY_CONTROL_TYPE.SET_CLIPBOARD);
      view.setBigUint64(1, clipboardSeq++, false);
      view.setUint8(9, msg.paste ? 1 : 0);
      view.setUint32(10, bytes.length, false);
      buf.set(bytes, 14);
      return buf;
    }
    case 'setDisplayPower':
      return new Uint8Array([SCRCPY_CONTROL_TYPE.SET_DISPLAY_POWER, msg.on ? 1 : 0]);
    case 'rotateDevice':
      return new Uint8Array([SCRCPY_CONTROL_TYPE.ROTATE_DEVICE]);
  }
}

interface ByteStreamReader {
  read(): Promise<{ value?: Uint8Array; done: boolean }>;
  cancel(): Promise<void>;
}

interface ByteReadableStream {
  getReader(): ByteStreamReader;
}

class ExactStreamReader {
  private reader: ByteStreamReader;
  private chunks: Uint8Array[] = [];
  private available = 0;

  constructor(stream: ByteReadableStream) {
    this.reader = stream.getReader();
  }

  async readExact(size: number): Promise<Uint8Array> {
    while (this.available < size) {
      const { value, done } = await this.reader.read();
      if (done || !value) {
        throw new Error('Stream WebUSB encerrada');
      }
      this.chunks.push(value);
      this.available += value.byteLength;
    }

    if (this.chunks.length === 1 && this.chunks[0].byteLength === size) {
      this.available = 0;
      return this.chunks.pop()!;
    }

    const out = new Uint8Array(size);
    let offset = 0;
    while (offset < size) {
      const head = this.chunks[0];
      const need = size - offset;
      if (head.byteLength <= need) {
        out.set(head, offset);
        offset += head.byteLength;
        this.chunks.shift();
      } else {
        out.set(head.subarray(0, need), offset);
        this.chunks[0] = head.subarray(need);
        offset += need;
      }
    }
    this.available -= size;
    return out;
  }

  cancel(): void {
    void this.reader.cancel().catch(() => {});
  }
}

export interface WebUsbCallbacks {
  onStatus: (msg: string, isError?: boolean) => void;
  onVideoMeta: (meta: VideoMeta) => void;
  onVideoFrame: (data: Uint8Array, ptsUs: number, isConfig: boolean, isKeyFrame: boolean) => void;
  onAudioPcm: (pcm: Uint8Array) => void;
  onClipboard: (text: string) => void;
  onClosed: () => void;
}

export interface WebUsbDeviceSummary {
  serial: string;
  model: string;
  androidVersion?: string;
}

export class WebUsbScrcpyClient {
  private adb: Adb | null = null;
  private deviceSummary: WebUsbDeviceSummary | null = null;
  private videoSocket: AdbSocket | null = null;
  private audioSocket: AdbSocket | null = null;
  private controlSocket: AdbSocket | null = null;
  private controlWriter: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private shellSocket: AdbSocket | null = null;
  private stopped = false;

  static isSupported(): boolean {
    return Boolean(AdbDaemonWebUsbDeviceManager.BROWSER);
  }

  getDevice(): WebUsbDeviceSummary | null {
    return this.deviceSummary;
  }

  async connectDevice(onStatus?: (msg: string) => void): Promise<WebUsbDeviceSummary> {
    const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
    if (!manager) {
      throw new Error('Seu navegador não suporta WebUSB. Use Chrome ou Edge.');
    }

    onStatus?.('Selecione o aparelho Android na janela do navegador...');
    const device = await manager.requestDevice();
    if (!device) {
      throw new Error('Nenhum aparelho selecionado.');
    }

    onStatus?.('Conectando via USB (aceite "Permitir depuração USB" na tela do celular)...');
    const connection = await device.connect();
    const credentialStore = new AdbWebCredentialStore('Controle remoto');
    const transport = await AdbDaemonTransport.authenticate({
      serial: device.serial,
      connection,
      credentialStore,
    });

    const adb = new Adb(transport);
    this.adb = adb;

    const [modelRaw, verRaw] = await Promise.all([
      adb.getProp('ro.product.model').catch(() => ''),
      adb.getProp('ro.build.version.release').catch(() => ''),
    ]);

    this.deviceSummary = {
      serial: device.serial,
      model: modelRaw.trim() || device.name || device.serial,
      androidVersion: verRaw.trim() || undefined,
    };

    return this.deviceSummary;
  }

  async startStream(config: StreamConfig, callbacks: WebUsbCallbacks): Promise<void> {
    if (!this.adb) {
      throw new Error('Nenhum aparelho WebUSB conectado.');
    }
    this.stopStream();
    this.stopped = false;

    callbacks.onStatus('Enviando servidor de espelhamento via WebUSB...');
    const resp = await fetch('/scrcpy-server.bin');
    if (!resp.ok || !resp.body) {
      throw new Error('Binário scrcpy-server.bin não encontrado.');
    }

    const sync = await this.adb.sync();
    try {
      await sync.write({
        filename: REMOTE_SERVER_PATH,
        file: resp.body as never,
      });
    } finally {
      await sync.dispose();
    }

    const scidBytes = new Uint32Array(1);
    crypto.getRandomValues(scidBytes);
    const scidHex = (scidBytes[0] & 0x7fffffff).toString(16).padStart(8, '0');
    const socketAddr = `localabstract:scrcpy_${scidHex}`;

    const safeMaxSize = Math.max(0, Math.min(2400, Math.trunc(Number(config.maxSize) || 1080)));
    const safeMaxFps = Math.max(15, Math.min(120, Math.trunc(Number(config.maxFps) || 60)));
    const safeBitRate = Math.max(1_000_000, Math.min(24_000_000, Math.trunc(Number(config.bitRate) || 8_000_000)));

    const args = [
      `CLASSPATH=${REMOTE_SERVER_PATH}`,
      'app_process',
      '/',
      'com.genymobile.scrcpy.Server',
      SCRCPY_VERSION,
      `scid=${scidHex}`,
      'log_level=info',
      'video_codec=h264',
      `audio=${config.audio ? 'true' : 'false'}`,
      ...(config.audio ? ['audio_codec=raw', ...(config.audioDup ? ['audio_dup=true'] : [])] : []),
      'control=true',
      'tunnel_forward=true',
      'send_device_meta=true',
      'send_frame_meta=true',
      'send_dummy_byte=true',
      'cleanup=false',
      `max_size=${safeMaxSize}`,
      `max_fps=${safeMaxFps}`,
      `video_bit_rate=${safeBitRate}`,
      `stay_awake=${config.stayAwake ? 'true' : 'false'}`,
    ];

    callbacks.onStatus('Iniciando captura H.264 e áudio via USB...');
    const shellSocket = await this.adb.createSocket(`shell:${args.join(' ')}`);
    this.shellSocket = shellSocket;

    // Aguarda o scrcpy-server imprimir "Device:" ou 1.2s
    await new Promise<void>((resolve) => {
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      };
      const timer = window.setTimeout(done, 1500);
      const reader = shellSocket.readable.getReader();
      const dec = new TextDecoder();
      void (async () => {
        try {
          while (!this.stopped) {
            const { value, done: ended } = await reader.read();
            if (ended) break;
            if (value && dec.decode(value).includes('Device:')) {
              clearTimeout(timer);
              done();
            }
          }
        } catch {
          // Ignora encerramento
        } finally {
          clearTimeout(timer);
          done();
        }
      })();
    });

    // Conecta os sockets na ordem do scrcpy v5.1: video -> audio (se ativo) -> control
    const videoSocket = await this.connectSocketRetry(socketAddr);
    let audioSocket: AdbSocket | null = null;
    if (config.audio) {
      await new Promise((r) => setTimeout(r, 60));
      audioSocket = await this.connectSocketRetry(socketAddr);
    }
    await new Promise((r) => setTimeout(r, 60));
    const controlSocket = await this.connectSocketRetry(socketAddr);

    this.videoSocket = videoSocket;
    this.audioSocket = audioSocket;
    this.controlSocket = controlSocket;
    this.controlWriter = controlSocket.writable.getWriter() as WritableStreamDefaultWriter<Uint8Array>;

    if (config.turnScreenOff) {
      this.sendControl({ type: 'setDisplayPower', on: false });
    }

    void this.readControlLoop(controlSocket, callbacks);
    if (audioSocket) {
      void this.readAudioLoop(audioSocket, callbacks);
    }
    void this.readVideoLoop(videoSocket, callbacks);
  }

  private async connectSocketRetry(service: string): Promise<AdbSocket> {
    let lastErr: unknown;
    for (let i = 0; i < 20; i++) {
      if (this.stopped || !this.adb) throw new Error('Sessão cancelada');
      try {
        return await this.adb.createSocket(service);
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 120));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Não foi possível abrir socket scrcpy via WebUSB.');
  }

  private async readVideoLoop(socket: AdbSocket, callbacks: WebUsbCallbacks): Promise<void> {
    const reader = new ExactStreamReader(socket.readable);
    const dec = new TextDecoder();
    try {
      await reader.readExact(1); // dummy byte
      const nameBytes = await reader.readExact(64);
      const nullIdx = nameBytes.indexOf(0);
      const deviceName = dec.decode(nameBytes.subarray(0, nullIdx === -1 ? 64 : nullIdx)).trim();

      const codecBytes = await reader.readExact(4);
      const codec = dec.decode(codecBytes);

      while (!this.stopped) {
        const hdr = await reader.readExact(12);
        const view = new DataView(hdr.buffer, hdr.byteOffset, 12);
        const ptsAndFlags = view.getBigUint64(0, false);

        if ((ptsAndFlags & PACKET_FLAG_META) !== 0n) {
          const width = view.getUint32(4, false);
          const height = view.getUint32(8, false);
          callbacks.onVideoMeta({ deviceName, width, height, codec });
          continue;
        }

        const isConfig = (ptsAndFlags & PACKET_FLAG_CONFIG) !== 0n;
        const isKeyFrame = (ptsAndFlags & PACKET_FLAG_KEY_FRAME) !== 0n;
        const pts = Number(ptsAndFlags & PACKET_PTS_MASK);
        const size = view.getUint32(8, false);
        if (size === 0 || size > 32 * 1024 * 1024) {
          throw new Error(`Tamanho de frame inválido: ${size}`);
        }
        const data = await reader.readExact(size);
        callbacks.onVideoFrame(data, pts, isConfig, isKeyFrame);
      }
    } catch (err) {
      if (!this.stopped) {
        callbacks.onStatus(err instanceof Error ? err.message : 'Conexão WebUSB encerrada.', true);
        this.stopStream();
        callbacks.onClosed();
      }
    } finally {
      reader.cancel();
    }
  }

  private async readAudioLoop(socket: AdbSocket, callbacks: WebUsbCallbacks): Promise<void> {
    const reader = new ExactStreamReader(socket.readable);
    try {
      const codecBuf = await reader.readExact(4);
      const codecId = new DataView(codecBuf.buffer, codecBuf.byteOffset, 4).getUint32(0, false);
      if (codecId !== AUDIO_CODEC_RAW) return;

      while (!this.stopped) {
        const hdr = await reader.readExact(12);
        const view = new DataView(hdr.buffer, hdr.byteOffset, 12);
        const ptsAndFlags = view.getBigUint64(0, false);
        if ((ptsAndFlags & PACKET_FLAG_META) !== 0n) continue;
        const size = view.getUint32(8, false);
        if (size === 0 || size > 1024 * 1024) continue;
        const pcm = await reader.readExact(size);
        if ((ptsAndFlags & PACKET_FLAG_CONFIG) !== 0n) continue;
        callbacks.onAudioPcm(pcm);
      }
    } catch {
      // Encerra silenciosamente
    } finally {
      reader.cancel();
    }
  }

  private async readControlLoop(socket: AdbSocket, callbacks: WebUsbCallbacks): Promise<void> {
    const reader = new ExactStreamReader(socket.readable);
    const dec = new TextDecoder();
    try {
      while (!this.stopped) {
        const typeBuf = await reader.readExact(1);
        const msgType = typeBuf[0];
        if (msgType === 0) {
          const lenBuf = await reader.readExact(4);
          const len = new DataView(lenBuf.buffer, lenBuf.byteOffset, 4).getUint32(0, false);
          if (len > 0 && len < 4 * 1024 * 1024) {
            const textBuf = await reader.readExact(len);
            callbacks.onClipboard(dec.decode(textBuf));
          }
        } else if (msgType === 1) {
          await reader.readExact(8);
        } else if (msgType === 2) {
          const hdr = await reader.readExact(4);
          const size = new DataView(hdr.buffer, hdr.byteOffset, 4).getUint16(2, false);
          if (size > 0) await reader.readExact(size);
        }
      }
    } catch {
      // Encerra silenciosamente
    } finally {
      reader.cancel();
    }
  }

  sendControl(msg: ControlMessage): void {
    if (this.stopped || !this.controlWriter) return;
    const bytes = serializeBrowserControlMessage(msg);
    void this.controlWriter.write(bytes).catch(() => {});
  }

  async pushFileToDownloads(file: File): Promise<string> {
    if (!this.adb) throw new Error('Nenhum aparelho WebUSB conectado.');
    const safeName = file.name.replace(/[^A-Za-z0-9._ -]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'arquivo.bin';
    const remotePath = `/sdcard/Download/${safeName}`;
    const sync = await this.adb.sync();
    try {
      await sync.write({
        filename: remotePath,
        file: file.stream() as never,
      });
    } finally {
      await sync.dispose();
    }
    return remotePath;
  }

  stopStream(): void {
    this.stopped = true;
    try {
      this.controlWriter?.releaseLock();
    } catch {
      // Ignora
    }
    this.controlWriter = null;
    void this.videoSocket?.close();
    void this.audioSocket?.close();
    void this.controlSocket?.close();
    void this.shellSocket?.close();
    this.videoSocket = null;
    this.audioSocket = null;
    this.controlSocket = null;
    this.shellSocket = null;
  }

  async disconnect(): Promise<void> {
    this.stopStream();
    if (this.adb) {
      await this.adb.close().catch(() => {});
      this.adb = null;
    }
    this.deviceSummary = null;
  }
}
