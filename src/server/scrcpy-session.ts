import { ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import { WebSocket } from 'ws';
import { ControlMessage, StreamConfig, VideoMeta, WS_PACKET_TYPE } from '../shared/protocol.js';
import { resolveToolPaths, runAdb, SCRCPY_VERSION } from './adb.js';
import {
  encodeWsAudioFrame,
  encodeWsClipboard,
  encodeWsJson,
  encodeWsVideoFrame,
  parseScrcpyFrameHeader,
  serializeControlMessage,
} from './scrcpy-protocol.js';

const REMOTE_SERVER_PATH = '/data/local/tmp/scrcpy-server.jar';
const AUDIO_CODEC_RAW = 0x00726177; // "\0raw" PCM 16-bit LE 48kHz stereo

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        const { port } = addr;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error('Não foi possível alocar porta TCP livre')));
      }
    });
  });
}

function connectSocketWithRetry(port: number, maxRetries = 40, delayMs = 100): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    let attempts = 0;

    const tryConnect = () => {
      attempts++;
      const socket = net.createConnection({ host: '127.0.0.1', port });
      socket.setNoDelay(true);

      const onError = (err: Error) => {
        socket.destroy();
        if (attempts >= maxRetries) {
          reject(new Error(`Falha ao conectar socket scrcpy na porta ${port}: ${err.message}`));
        } else {
          setTimeout(tryConnect, delayMs);
        }
      };

      socket.once('error', onError);
      socket.once('connect', () => {
        socket.removeListener('error', onError);
        resolve(socket);
      });
    };

    tryConnect();
  });
}

class BufferReader {
  private chunks: Buffer[] = [];
  private totalLength = 0;
  private waiters: Array<{ size: number; resolve: (buf: Buffer) => void; reject: (err: Error) => void }> = [];
  private closed = false;
  private closeError: Error | null = null;

  constructor(socket: net.Socket) {
    socket.on('data', (chunk: Buffer) => {
      this.chunks.push(chunk);
      this.totalLength += chunk.length;
      this.flush();
    });

    socket.on('error', (err) => {
      this.failAll(err);
    });

    socket.on('close', () => {
      this.failAll(new Error('Socket de vídeo encerrado'));
    });
  }

  readExact(size: number): Promise<Buffer> {
    if (this.totalLength >= size) {
      return Promise.resolve(this.consume(size));
    }
    if (this.closed) {
      return Promise.reject(this.closeError ?? new Error('Stream encerrada'));
    }
    return new Promise((resolve, reject) => {
      this.waiters.push({ size, resolve, reject });
    });
  }

  private flush(): void {
    while (this.waiters.length > 0 && this.totalLength >= this.waiters[0].size) {
      const waiter = this.waiters.shift()!;
      waiter.resolve(this.consume(waiter.size));
    }
  }

  private consume(size: number): Buffer {
    if (this.chunks.length === 1 && this.chunks[0].length === size) {
      const out = this.chunks.pop()!;
      this.totalLength = 0;
      return out;
    }

    const out = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const head = this.chunks[0];
      const need = size - offset;
      if (head.length <= need) {
        head.copy(out, offset);
        offset += head.length;
        this.chunks.shift();
      } else {
        head.copy(out, offset, 0, need);
        this.chunks[0] = head.subarray(need);
        offset += need;
      }
    }
    this.totalLength -= size;
    return out;
  }

  private failAll(err: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.closeError = err;
    while (this.waiters.length > 0) {
      this.waiters.shift()!.reject(err);
    }
  }
}

export class ScrcpySession {
  private serverProc: ChildProcess | null = null;
  private videoSocket: net.Socket | null = null;
  private audioSocket: net.Socket | null = null;
  private controlSocket: net.Socket | null = null;
  private localPort: number | null = null;
  private stopped = false;

  constructor(
    private readonly serial: string,
    private readonly config: StreamConfig,
    private readonly ws: WebSocket
  ) {}

  async start(): Promise<void> {
    const { adbPath, scrcpyServerPath, serverExists } = resolveToolPaths();
    if (!serverExists) {
      throw new Error('scrcpy-server não encontrado. Execute "npm run setup" para baixar as ferramentas.');
    }

    this.sendStatus('Preparando servidor de espelhamento no celular...');
    await runAdb(['-s', this.serial, 'push', scrcpyServerPath, REMOTE_SERVER_PATH], 20_000);

    const scid = crypto.randomBytes(4).readUInt32BE(0) & 0x7fffffff;
    const scidHex = scid.toString(16).padStart(8, '0');
    const socketName = `localabstract:scrcpy_${scidHex}`;

    this.localPort = await getFreePort();
    await runAdb(['-s', this.serial, 'forward', `tcp:${this.localPort}`, socketName], 10_000);

    const serverArgs = [
      '-s',
      this.serial,
      'shell',
      `CLASSPATH=${REMOTE_SERVER_PATH}`,
      'app_process',
      '/',
      'com.genymobile.scrcpy.Server',
      SCRCPY_VERSION,
      `scid=${scidHex}`,
      'log_level=info',
      'video_codec=h264',
      `audio=${this.config.audio ? 'true' : 'false'}`,
      ...(this.config.audio
        ? ['audio_codec=raw', ...(this.config.audioDup ? ['audio_dup=true'] : [])]
        : []),
      'control=true',
      'tunnel_forward=true',
      'send_device_meta=true',
      'send_frame_meta=true',
      'send_dummy_byte=true',
      'cleanup=false',
      `max_size=${this.config.maxSize}`,
      `max_fps=${this.config.maxFps}`,
      `video_bit_rate=${this.config.bitRate}`,
      `stay_awake=${this.config.stayAwake ? 'true' : 'false'}`,
    ];

    this.sendStatus('Iniciando vídeo H.264 e áudio do aparelho...');
    this.serverProc = spawn(adbPath, serverArgs, { windowsHide: true });

    let stderrLog = '';
    let resolveServerReady: (() => void) | null = null;
    const serverReady = new Promise<void>((resolve) => {
      resolveServerReady = resolve;
      setTimeout(resolve, 2000);
    });

    this.serverProc.stdout?.on('data', (chunk: Buffer) => {
      const txt = chunk.toString('utf8').trim();
      console.log(`[scrcpy ${this.serial}]`, txt);
      if (txt.includes('Device:')) {
        resolveServerReady?.();
        resolveServerReady = null;
      }
    });
    this.serverProc.stderr?.on('data', (chunk: Buffer) => {
      const txt = chunk.toString('utf8');
      stderrLog += txt;
      console.error(`[scrcpy ${this.serial} ERR]`, txt.trim());
    });
    this.serverProc.on('exit', (code) => {
      resolveServerReady?.();
      resolveServerReady = null;
      if (!this.stopped) {
        this.sendStatus(`Servidor scrcpy encerrado (código ${code ?? 'desconhecido'}). ${stderrLog.trim()}`, true);
        void this.stop();
      }
    });

    await serverReady;

    // Com tunnel_forward=true: ordem dos sockets é video -> audio (se ativo) -> control
    const { videoSocket, audioSocket, controlSocket } = await this.connectSocketsWithHandshake(
      this.localPort,
      this.config.audio
    );
    this.videoSocket = videoSocket;
    this.audioSocket = audioSocket;
    this.controlSocket = controlSocket;

    if (this.config.turnScreenOff) {
      this.sendControl({ type: 'setDisplayPower', on: false });
    }

    // Inicia leitura do canal de controle (clipboard vindo do celular)
    void this.readControlLoop(this.controlSocket);

    // Inicia leitura do stream de áudio PCM 48kHz estéreo (se habilitado)
    if (this.audioSocket) {
      void this.readAudioLoop(this.audioSocket);
    }

    // Inicia leitura do stream de vídeo H.264
    void this.readVideoLoop(this.videoSocket);
  }

  private async connectSocketsWithHandshake(
    port: number,
    withAudio: boolean
  ): Promise<{ videoSocket: net.Socket; audioSocket: net.Socket | null; controlSocket: net.Socket }> {
    let lastErr: Error | null = null;
    await new Promise((r) => setTimeout(r, 350));

    for (let attempt = 0; attempt < 25; attempt++) {
      if (this.stopped) throw new Error('Sessão cancelada');
      let vSock: net.Socket | null = null;
      let aSock: net.Socket | null = null;
      let cSock: net.Socket | null = null;

      try {
        vSock = await connectSocketWithRetry(port, 3, 60);
        if (withAudio) {
          await new Promise((r) => setTimeout(r, 70));
          aSock = await connectSocketWithRetry(port, 3, 60);
        }
        await new Promise((r) => setTimeout(r, 70));
        cSock = await connectSocketWithRetry(port, 3, 60);

        const dummy = await new Promise<Buffer>((resolve, reject) => {
          const onData = (d: Buffer) => {
            cleanup();
            resolve(d);
          };
          const onClose = () => {
            cleanup();
            reject(new Error('Socket fechou antes do dummy byte'));
          };
          const onErr = (e: Error) => {
            cleanup();
            reject(e);
          };
          const timer = setTimeout(() => {
            cleanup();
            reject(new Error('Timeout aguardando dummy byte'));
          }, 2500);

          const cleanup = () => {
            clearTimeout(timer);
            vSock?.removeListener('data', onData);
            vSock?.removeListener('close', onClose);
            vSock?.removeListener('error', onErr);
          };

          vSock!.once('data', onData);
          vSock!.once('close', onClose);
          vSock!.once('error', onErr);
        });

        if (dummy.length > 1) {
          vSock.unshift(dummy.subarray(1));
        }
        return { videoSocket: vSock, audioSocket: aSock, controlSocket: cSock };
      } catch (err) {
        vSock?.destroy();
        aSock?.destroy();
        cSock?.destroy();
        lastErr = err instanceof Error ? err : new Error(String(err));
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    throw lastErr ?? new Error('Não foi possível conectar ao scrcpy-server no dispositivo.');
  }

  private async readVideoLoop(socket: net.Socket): Promise<void> {
    const reader = new BufferReader(socket);
    try {
      const deviceNameBuf = await reader.readExact(64);
      const nullIdx = deviceNameBuf.indexOf(0);
      const deviceName = deviceNameBuf.subarray(0, nullIdx === -1 ? 64 : nullIdx).toString('utf8').trim();

      const codecBuf = await reader.readExact(4);
      const codec = codecBuf.toString('ascii');

      while (!this.stopped) {
        const header = await reader.readExact(12);
        const parsed = parseScrcpyFrameHeader(header);

        if (parsed.isMeta) {
          const meta: VideoMeta = {
            deviceName,
            width: parsed.width,
            height: parsed.height,
            codec,
          };
          this.sendWsBinary(encodeWsJson(WS_PACKET_TYPE.VIDEO_META, meta));
          continue;
        }

        const { isConfig, isKeyFrame, pts, size } = parsed;
        if (size === 0 || size > 32 * 1024 * 1024) {
          throw new Error(`Tamanho de frame inválido: ${size}`);
        }
        const data = await reader.readExact(size);

        // Controle de backpressure: descarta delta-frames se o WebSocket acumular fila
        if (!isConfig && !isKeyFrame && this.ws.bufferedAmount > 2 * 1024 * 1024) {
          continue;
        }

        this.sendWsBinary(encodeWsVideoFrame({ isConfig, isKeyFrame, pts, data }));
      }
    } catch (err) {
      if (!this.stopped) {
        this.sendStatus(err instanceof Error ? err.message : 'Stream de vídeo encerrada', true);
        void this.stop();
      }
    }
  }

  private async readAudioLoop(socket: net.Socket): Promise<void> {
    const reader = new BufferReader(socket);
    try {
      const codecBuf = await reader.readExact(4);
      const codecId = codecBuf.readUInt32BE(0);
      if (codecId !== AUDIO_CODEC_RAW) {
        console.warn(`[scrcpy ${this.serial}] Áudio indisponível no dispositivo (codec=0x${codecId.toString(16)})`);
        return;
      }

      while (!this.stopped) {
        const header = await reader.readExact(12);
        const parsed = parseScrcpyFrameHeader(header);
        if (parsed.isMeta) continue;
        if (parsed.size === 0 || parsed.size > 1024 * 1024) continue;

        const pcm = await reader.readExact(parsed.size);
        if (parsed.isConfig) continue;

        // Evita acumular atraso no áudio se o buffer do WebSocket estiver cheio
        if (this.ws.bufferedAmount > 512 * 1024) continue;
        this.sendWsBinary(encodeWsAudioFrame(pcm));
      }
    } catch {
      // Encerra silenciosamente ao fechar socket de áudio
    }
  }

  private async readControlLoop(socket: net.Socket): Promise<void> {
    const reader = new BufferReader(socket);
    try {
      while (!this.stopped) {
        const typeBuf = await reader.readExact(1);
        const msgType = typeBuf.readUInt8(0);
        if (msgType === 0) {
          // DEVICE_MSG_TYPE_CLIPBOARD
          const lenBuf = await reader.readExact(4);
          const len = lenBuf.readUInt32BE(0);
          if (len > 0 && len < 4 * 1024 * 1024) {
            const textBuf = await reader.readExact(len);
            this.sendWsBinary(encodeWsClipboard(textBuf.toString('utf8')));
          }
        } else if (msgType === 1) {
          // DEVICE_MSG_TYPE_ACK_CLIPBOARD (8 bytes sequence)
          await reader.readExact(8);
        } else if (msgType === 2) {
          // DEVICE_MSG_TYPE_UHID_OUTPUT (2B id + 2B size + data)
          const hdr = await reader.readExact(4);
          const size = hdr.readUInt16BE(2);
          if (size > 0) await reader.readExact(size);
        }
      }
    } catch {
      // Encerra silenciosamente ao fechar socket
    }
  }

  sendControl(msg: ControlMessage): void {
    if (this.stopped || !this.controlSocket || this.controlSocket.destroyed) return;
    try {
      const buf = serializeControlMessage(msg);
      this.controlSocket.write(buf);
    } catch {
      // Ignora erro de escrita durante teardown
    }
  }

  private sendStatus(message: string, isError = false): void {
    this.sendWsBinary(encodeWsJson(WS_PACKET_TYPE.STATUS, { message, isError }));
  }

  private sendWsBinary(buf: Buffer): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(buf, { binary: true });
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;

    try {
      this.videoSocket?.destroy();
      this.audioSocket?.destroy();
      this.controlSocket?.destroy();
      this.serverProc?.kill();
    } catch {
      // Ignora
    }

    if (this.localPort !== null) {
      const port = this.localPort;
      this.localPort = null;
      try {
        await runAdb(['-s', this.serial, 'forward', '--remove', `tcp:${port}`], 3000);
      } catch {
        // Ignora se o dispositivo já desconectou
      }
    }

    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
  }
}
