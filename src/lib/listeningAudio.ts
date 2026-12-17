/**
 * Web Audio glue for the Personal Tuning test (panned pure tones) and Find My Sound
 * (an A/B player with two browser-side 10-band EQ chains). The maths lives in
 * personalTuning.ts and findMySound.ts; this file only builds node graphs.
 */

import type { EqBand } from "./peq";
import { audioFileFitsBudget } from "./findMySound";

type Ctor = new () => AudioContext;

export function audioSupported(): boolean {
  const g = globalThis as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor };
  return Boolean(g.AudioContext ?? g.webkitAudioContext);
}

export function createAudioContext(): AudioContext {
  const g = globalThis as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor };
  const C = g.AudioContext ?? g.webkitAudioContext;
  if (!C) throw new Error("Web Audio API is not supported.");
  return new C();
}

const dbToGain = (db: number) => 10 ** (db / 20);

/**
 * Plays short pulsed pure tones in one ear. Three 300 ms pulses are easier to notice near
 * threshold than one steady tone; 20 ms ramps avoid clicks.
 */
export class TonePlayer {
  private ctx: AudioContext | null = null;
  private current: { stop: () => void } | null = null;

  private ensure(): AudioContext {
    if (!this.ctx) this.ctx = createAudioContext();
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /** Returns the duration in seconds. */
  play(freq: number, levelDb: number, pan: -1 | 0 | 1, pulses = 3): number {
    this.stop();
    const ctx = this.ensure();
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = freq;
    const env = ctx.createGain();
    env.gain.value = 0;
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    osc.connect(env).connect(panner).connect(ctx.destination);

    const amp = dbToGain(levelDb);
    const on = 0.3;
    const gap = 0.2;
    const ramp = 0.02;
    const t0 = ctx.currentTime + 0.05;
    for (let i = 0; i < pulses; i++) {
      const s = t0 + i * (on + gap);
      env.gain.setValueAtTime(0, s);
      env.gain.linearRampToValueAtTime(amp, s + ramp);
      env.gain.setValueAtTime(amp, s + on - ramp);
      env.gain.linearRampToValueAtTime(0, s + on);
    }
    const total = pulses * (on + gap);
    osc.start(t0);
    osc.stop(t0 + total);
    const stop = () => {
      try {
        env.gain.cancelScheduledValues(ctx.currentTime);
        env.gain.setValueAtTime(0, ctx.currentTime);
        osc.stop();
      } catch {
        // already stopped
      }
      osc.disconnect();
      panner.disconnect();
    };
    osc.onended = () => {
      if (this.current?.stop === stop) this.current = null;
    };
    this.current = { stop };
    return total + 0.05;
  }

  stop(): void {
    this.current?.stop();
    this.current = null;
  }

  dispose(): void {
    this.stop();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}

export type AbSide = "a" | "b";

interface Chain {
  input: GainNode;
  filters: BiquadFilterNode[];
  trim: GainNode;
  out: GainNode;
}

/**
 * Loops one AudioBuffer through two parallel EQ chains and crossfades between them, so
 * switching A/B is instant and gapless. A fixed −6 dB headroom plus a limiter keep boosts
 * from clipping.
 */
export class AbPlayer {
  private ctx: AudioContext | null = null;
  private chains: Record<AbSide, Chain> | null = null;
  private source: AudioBufferSourceNode | null = null;
  private buffer: AudioBuffer | null = null;
  private side: AbSide = "a";

  get context(): AudioContext {
    return this.ensure();
  }

  get playing(): boolean {
    return this.source !== null;
  }

  private ensure(): AudioContext {
    if (!this.ctx) {
      const ctx = createAudioContext();
      const master = ctx.createGain();
      master.gain.value = dbToGain(-6);
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -2;
      limiter.knee.value = 4;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.1;
      master.connect(limiter).connect(ctx.destination);
      const mk = (on: boolean): Chain => {
        const input = ctx.createGain();
        const filters: BiquadFilterNode[] = [];
        let prev: AudioNode = input;
        for (let i = 0; i < 10; i++) {
          const f = ctx.createBiquadFilter();
          f.type = "peaking";
          f.gain.value = 0;
          prev.connect(f);
          prev = f;
          filters.push(f);
        }
        const trim = ctx.createGain();
        const out = ctx.createGain();
        out.gain.value = on ? 1 : 0;
        prev.connect(trim).connect(out).connect(master);
        return { input, filters, trim, out };
      };
      this.ctx = ctx;
      this.chains = { a: mk(true), b: mk(false) };
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  setBuffer(buffer: AudioBuffer | null): void {
    const wasPlaying = this.playing;
    this.stop();
    this.buffer = buffer;
    if (wasPlaying && buffer) this.play();
  }

  /** Set one side's EQ curve and loudness-match trim (dB). */
  setVariant(side: AbSide, bands: EqBand[], trimDb: number): void {
    const ctx = this.ensure();
    const chain = this.chains![side];
    const now = ctx.currentTime;
    chain.filters.forEach((f, i) => {
      const b = bands[i];
      const on = b && b.enabled;
      f.type = on ? b.type : "peaking";
      f.frequency.setTargetAtTime(on ? b.freq : 1000, now, 0.01);
      f.Q.setTargetAtTime(on ? b.q : 1, now, 0.01);
      f.gain.setTargetAtTime(on ? Math.max(-12, Math.min(12, b.gain)) : 0, now, 0.01);
    });
    chain.trim.gain.setTargetAtTime(dbToGain(trimDb), now, 0.01);
  }

  select(side: AbSide): void {
    const ctx = this.ensure();
    this.side = side;
    const now = ctx.currentTime;
    for (const s of ["a", "b"] as const) {
      this.chains![s].out.gain.setTargetAtTime(s === side ? 1 : 0, now, 0.015);
    }
  }

  get selected(): AbSide {
    return this.side;
  }

  play(): void {
    if (!this.buffer) return;
    const ctx = this.ensure();
    this.stop();
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = true;
    src.connect(this.chains!.a.input);
    src.connect(this.chains!.b.input);
    src.start();
    this.source = src;
  }

  stop(): void {
    if (!this.source) return;
    try {
      this.source.stop();
    } catch {
      // already stopped
    }
    this.source.disconnect();
    this.source = null;
  }

  /**
   * Decode a user-picked audio file, keeping at most `maxSec` from about a third of the
   * way in. Throws AudioFileTooLongError before decoding when the file would expand into
   * too much PCM (see audioFileFitsBudget).
   */
  async decodeFile(file: File, maxSec = 20): Promise<AudioBuffer> {
    const ctx = this.ensure();
    const header = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    if (!audioFileFitsBudget(file.size, header)) throw new AudioFileTooLongError();
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    if (decoded.duration <= maxSec) return decoded;
    const len = Math.floor(maxSec * decoded.sampleRate);
    const start = Math.floor((decoded.length - len) / 3);
    const out = ctx.createBuffer(decoded.numberOfChannels, len, decoded.sampleRate);
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      out.copyToChannel(decoded.getChannelData(c).subarray(start, start + len), c);
    }
    return out;
  }

  dispose(): void {
    this.stop();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.chains = null;
  }
}

export class AudioFileTooLongError extends Error {
  constructor() {
    super("Audio file is too long to decode in the browser.");
    this.name = "AudioFileTooLongError";
  }
}

type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

function offlineCtor(): OfflineCtor | null {
  const g = globalThis as unknown as { OfflineAudioContext?: OfflineCtor };
  return g.OfflineAudioContext ?? null;
}

/**
 * K-weighted loudness (dB, mean square over all channels) of up to `seconds` from the
 * middle of `buffer` (the whole cropped clip by default), played through `bands`. Rendered offline, so it reflects the
 * actual clip rather than an assumed spectrum. Null without OfflineAudioContext.
 */
export async function measureLoudnessDb(
  buffer: AudioBuffer,
  bands: EqBand[],
  seconds = 20,
): Promise<number | null> {
  const Ctor = offlineCtor();
  if (!Ctor) return null;
  const sr = buffer.sampleRate;
  const len = Math.min(buffer.length, Math.floor(seconds * sr));
  const start = Math.floor((buffer.length - len) / 2);
  const ch = buffer.numberOfChannels;
  const ctx = new Ctor(ch, len, sr);
  const excerpt = ctx.createBuffer(ch, len, sr);
  for (let c = 0; c < ch; c++) {
    excerpt.copyToChannel(buffer.getChannelData(c).subarray(start, start + len), c);
  }
  const src = ctx.createBufferSource();
  src.buffer = excerpt;
  let prev: AudioNode = src;
  for (const b of bands) {
    if (!b.enabled) continue;
    const f = ctx.createBiquadFilter();
    f.type = b.type;
    f.frequency.value = b.freq;
    f.Q.value = b.q;
    f.gain.value = Math.max(-12, Math.min(12, b.gain));
    prev.connect(f);
    prev = f;
  }
  // K-weighting approximation: ~+4 dB high shelf and a 38 Hz high-pass.
  const shelf = ctx.createBiquadFilter();
  shelf.type = "highshelf";
  shelf.frequency.value = 1500;
  shelf.gain.value = 4;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 38;
  hp.Q.value = 0.5;
  prev.connect(shelf).connect(hp).connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  let sum = 0;
  let n = 0;
  for (let c = 0; c < out.numberOfChannels; c++) {
    const d = out.getChannelData(c);
    for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    n += d.length;
  }
  const ms = n > 0 ? sum / n : 0;
  // Essentially silent (below about -80 dBFS): not a usable loudness reference.
  if (!(ms > 1e-8)) return null;
  return 10 * Math.log10(ms);
}
