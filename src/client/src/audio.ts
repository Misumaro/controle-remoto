/**
 * Player Web Audio API de latência ultra-baixa para PCM 16-bit Signed Little-Endian,
 * 48.000 Hz, 2 canais (estéreo) enviado pelo scrcpy-server (audio_codec=raw).
 * Usa a taxa de amostragem nativa do Windows/dispositivo de saída e faz resampling
 * automático via createBuffer(2, frameCount, 48000) para compatibilidade universal.
 */
export class PcmAudioPlayer {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private nextPlayTime = 0;
  private muted = false;
  private volume = 1;
  private readonly sourceSampleRate = 48000;
  private readonly channels = 2;

  constructor(private readonly onStateChange?: (state: AudioContextState) => void) {}

  start(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().then(() => this.onStateChange?.(this.ctx?.state ?? 'running'));
      }
      return;
    }

    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    this.ctx.onstatechange = () => {
      if (this.ctx) this.onStateChange?.(this.ctx.state);
    };

    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = this.muted ? 0 : this.volume;
    this.gainNode.connect(this.ctx.destination);
    this.nextPlayTime = this.ctx.currentTime + 0.04;

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => this.onStateChange?.(this.ctx?.state ?? 'running'));
    } else {
      this.onStateChange?.(this.ctx.state);
    }
  }

  getState(): AudioContextState | 'closed' {
    return this.ctx?.state ?? 'closed';
  }

  feedPcmS16Le(bytes: Uint8Array): void {
    if (!this.ctx || !this.gainNode) return;
    if (this.ctx.state === 'suspended') return;

    const totalSamples = Math.floor(bytes.byteLength / 2);
    const frameCount = Math.floor(totalSamples / this.channels);
    if (frameCount <= 0) return;

    const buffer = this.ctx.createBuffer(this.channels, frameCount, this.sourceSampleRate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < frameCount; i++) {
      const offset = i * 4;
      left[i] = view.getInt16(offset, true) / 32768;
      right[i] = view.getInt16(offset + 2, true) / 32768;
    }

    const now = this.ctx.currentTime;
    if (this.nextPlayTime < now || this.nextPlayTime - now > 0.18) {
      this.nextPlayTime = now + 0.035;
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gainNode);
    source.start(this.nextPlayTime);
    this.nextPlayTime += buffer.duration;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.01);
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.gainNode && this.ctx && !this.muted) {
      this.gainNode.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.01);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  dispose(): void {
    if (this.ctx) {
      this.ctx.onstatechange = null;
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.gainNode = null;
    }
    this.nextPlayTime = 0;
  }
}
