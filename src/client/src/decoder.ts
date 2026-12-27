/**
 * Decodificador H.264 Annex-B via WebCodecs (aceleração por GPU do navegador)
 * para latência ultra-baixa sem buffering.
 */
export class H264WebCodecsPlayer {
  private decoder: VideoDecoder | null = null;
  private ctx: CanvasRenderingContext2D;
  private configBuffer: Uint8Array | null = null;
  private configured = false;
  private awaitingKeyFrame = true;
  private width = 0;
  private height = 0;
  private framesInWindow = 0;
  private lastFpsTick = performance.now();
  private currentFps = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onResize: (width: number, height: number) => void,
    private readonly onStats: (fps: number) => void,
    private readonly onError: (message: string) => void
  ) {
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) {
      throw new Error('Canvas 2D não disponível neste navegador.');
    }
    this.ctx = ctx;
  }

  static isSupported(): boolean {
    return typeof window !== 'undefined' && 'VideoDecoder' in window && 'EncodedVideoChunk' in window;
  }

  setDimensions(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    if (this.width !== width || this.height !== height) {
      this.width = width;
      this.height = height;
      this.canvas.width = width;
      this.canvas.height = height;
      this.onResize(width, height);
    }
  }

  feedPacket(data: Uint8Array, ptsUs: number, isConfig: boolean, isKeyFrame: boolean): void {
    if (!H264WebCodecsPlayer.isSupported()) {
      this.onError('Seu navegador não suporta WebCodecs. Use Chrome, Edge ou Brave atualizados.');
      return;
    }

    if (isConfig) {
      this.configBuffer = data;
      const codec = extractAvcCodecString(data) ?? 'avc1.640028';
      this.reconfigure(codec);
      return;
    }

    if (!this.configured || !this.decoder || this.decoder.state !== 'configured') {
      if (this.configBuffer) {
        const codec = extractAvcCodecString(this.configBuffer) ?? 'avc1.640028';
        this.reconfigure(codec);
      } else {
        return;
      }
    }

    if (this.awaitingKeyFrame) {
      if (!isKeyFrame) return;
      this.awaitingKeyFrame = false;
    }

    // Em frames-chave (IDR), anexa SPS/PPS antes do payload para garantir decodificação limpa
    let payload = data;
    if (isKeyFrame && this.configBuffer) {
      payload = concatBytes(this.configBuffer, data);
    }

    try {
      const chunk = new EncodedVideoChunk({
        type: isKeyFrame ? 'key' : 'delta',
        timestamp: ptsUs,
        data: payload,
      });
      this.decoder!.decode(chunk);
    } catch (err) {
      this.awaitingKeyFrame = true;
      this.onError(`Erro ao decodificar frame H.264: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private reconfigure(codec: string): void {
    this.destroyDecoder();

    this.decoder = new VideoDecoder({
      output: (frame) => {
        try {
          const w = frame.displayWidth || frame.codedWidth;
          const h = frame.displayHeight || frame.codedHeight;
          this.setDimensions(w, h);
          this.ctx.drawImage(frame, 0, 0, this.canvas.width, this.canvas.height);

          this.framesInWindow++;
          const now = performance.now();
          if (now - this.lastFpsTick >= 1000) {
            this.currentFps = Math.round((this.framesInWindow * 1000) / (now - this.lastFpsTick));
            this.framesInWindow = 0;
            this.lastFpsTick = now;
            this.onStats(this.currentFps);
          }
        } finally {
          frame.close();
        }
      },
      error: (err) => {
        this.configured = false;
        this.awaitingKeyFrame = true;
        this.onError(`Decoder reiniciado: ${err.message}`);
      },
    });

    this.decoder.configure({
      codec,
      optimizeForLatency: true,
      hardwareAcceleration: 'prefer-hardware',
    });

    this.configured = true;
    this.awaitingKeyFrame = true;
  }

  private destroyDecoder(): void {
    if (this.decoder) {
      try {
        if (this.decoder.state !== 'closed') {
          this.decoder.close();
        }
      } catch {
        // Ignora
      }
      this.decoder = null;
    }
    this.configured = false;
  }

  dispose(): void {
    this.destroyDecoder();
    this.configBuffer = null;
    this.currentFps = 0;
  }
}

/**
 * Extrai o perfil AVC (avc1.PPCCLL) a partir da NAL unit SPS (tipo 7) em Annex-B.
 */
export function extractAvcCodecString(annexB: Uint8Array): string | null {
  for (let i = 0; i < annexB.length - 6; i++) {
    const isStart4 = annexB[i] === 0 && annexB[i + 1] === 0 && annexB[i + 2] === 0 && annexB[i + 3] === 1;
    const isStart3 = annexB[i] === 0 && annexB[i + 1] === 0 && annexB[i + 2] === 1;
    if (!isStart4 && !isStart3) continue;

    const nalIdx = i + (isStart4 ? 4 : 3);
    if (nalIdx + 3 >= annexB.length) break;

    const nalType = annexB[nalIdx] & 0x1f;
    if (nalType === 7) {
      const profile = annexB[nalIdx + 1].toString(16).padStart(2, '0');
      const compat = annexB[nalIdx + 2].toString(16).padStart(2, '0');
      const level = annexB[nalIdx + 3].toString(16).padStart(2, '0');
      return `avc1.${profile}${compat}${level}`;
    }
  }
  return null;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
