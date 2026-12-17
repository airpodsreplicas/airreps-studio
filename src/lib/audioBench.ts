/**
 * Browser-native Web Audio acoustic sound check & EQ audition engine.
 *
 * Zero external audio assets — all chimes, stereo noise profiles, logarithmic
 * frequency sweeps, discrete driver tones, and the multi-band studio reference
 * loop are synthesized deterministically in real time with smooth gain ramping
 * and a hard safety ceiling + soft limiter.
 */

import type { EqBand } from "./peq";

export type StereoChannel = "left" | "center" | "right";
export type NoiseProfile = "cabin" | "cafe" | "white";
export type BenchMode =
  | "idle"
  | "chime"
  | "noise"
  | "sweep"
  | "tone"
  | "reference";

export interface DiscreteFreqPreset {
  hz: number;
  label: string;
  tag: string;
  detail: string;
}

export interface NoiseProfileSpec {
  id: NoiseProfile;
  label: string;
  tag: string;
  detail: string;
}

export interface BenchSnapshot {
  mode: BenchMode;
  volume: number; // 0..1 UI slider value
  chimeChannel: StereoChannel | null;
  chimeSequenceActive: boolean;
  noiseProfile: NoiseProfile | null;
  sweepHz: number;
  sweepProgress: number; // 0..1
  sweepDurationSec: number;
  toneHz: number | null;
  referencePlaying: boolean;
  referenceStep: number; // 0..31 active step for subtle UI pulse
  browserEqEnabled: boolean;
  supported: boolean;
}

/** Hard ceiling on linear master gain (~ -9 dBFS) so output is never loud or harsh. */
export const SAFE_MAX_GAIN = 0.35;
export const DEFAULT_VOLUME = 0.5;
export const SWEEP_MIN_HZ = 20;
export const SWEEP_MAX_HZ = 20000;
export const DEFAULT_SWEEP_DURATION_SEC = 12;

export const DISCRETE_TEST_FREQS: readonly DiscreteFreqPreset[] = [
  { hz: 40, label: "40 Hz", tag: "Sub-bass", detail: "Deep rumble & seal check" },
  { hz: 100, label: "100 Hz", tag: "Punch", detail: "Kick impact & warmth" },
  { hz: 1000, label: "1 kHz", tag: "Vocal", detail: "Core mids & L/R match" },
  { hz: 4000, label: "4 kHz", tag: "Presence", detail: "Clarity & sibilance" },
  { hz: 10000, label: "10 kHz", tag: "Air", detail: "Upper sparkle & roll-off" },
] as const;

export const NOISE_PROFILES: readonly NoiseProfileSpec[] = [
  {
    id: "cabin",
    label: "Cabin Rumble",
    tag: "ANC test",
    detail: "Low-pass brown noise with gentle 95 Hz cabin hum",
  },
  {
    id: "cafe",
    label: "Cafe & Street",
    tag: "Transparency",
    detail: "Warm pink noise shaped around ambient speech bands",
  },
  {
    id: "white",
    label: "White Noise",
    tag: "Seal & hiss",
    detail: "Full-band noise for ear-tip seal and driver balance",
  },
] as const;

/** Clamp UI volume (0..1) and apply a smooth perceptual taper capped at SAFE_MAX_GAIN. */
export function volumeToSafeGain(volume: number): number {
  if (!Number.isFinite(volume) || volume <= 0) return 0;
  const clamped = Math.min(1, Math.max(0, volume));
  return Math.min(SAFE_MAX_GAIN, Math.pow(clamped, 1.8) * SAFE_MAX_GAIN);
}

/** Map normalized logarithmic sweep progress [0..1] to Hz [minHz..maxHz]. */
export function sweepProgressToHz(
  progress: number,
  minHz = SWEEP_MIN_HZ,
  maxHz = SWEEP_MAX_HZ,
): number {
  const safeMin = Math.max(1, minHz);
  const safeMax = Math.max(safeMin, maxHz);
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return safeMin * Math.pow(safeMax / safeMin, p);
}

/** Inverse map from Hz [minHz..maxHz] to normalized logarithmic progress [0..1]. */
export function hzToSweepProgress(
  hz: number,
  minHz = SWEEP_MIN_HZ,
  maxHz = SWEEP_MAX_HZ,
): number {
  const safeMin = Math.max(1, minHz);
  const safeMax = Math.max(safeMin, maxHz);
  if (safeMax === safeMin || !Number.isFinite(hz)) return 0;
  const clamped = Math.min(safeMax, Math.max(safeMin, hz));
  return Math.log(clamped / safeMin) / Math.log(safeMax / safeMin);
}

/** Deterministic PRNG (Mulberry32) so synthesized noise buffers are reproducible. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Peak-normalize buffer to maxPeak and crossfade the tail into the start for seamless looping. */
function finalizeNoiseBuffer(samples: Float32Array, maxPeak = 0.85): Float32Array {
  const len = samples.length;
  if (len === 0) return samples;

  // Remove DC offset.
  let sum = 0;
  for (let i = 0; i < len; i++) sum += samples[i];
  const mean = sum / len;

  let peak = 0;
  for (let i = 0; i < len; i++) {
    const v = samples[i] - mean;
    samples[i] = v;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
  }

  const scale = peak > 1e-6 ? maxPeak / peak : 0;
  for (let i = 0; i < len; i++) {
    samples[i] *= scale;
  }

  // Smooth equal-power loop seam crossfade across the final ~2% of samples.
  const fadeLen = Math.min(2048, Math.floor(len * 0.02));
  if (fadeLen > 16) {
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen;
      const tailIdx = len - fadeLen + i;
      samples[tailIdx] = samples[tailIdx] * (1 - t) + samples[i] * t;
    }
  }

  return samples;
}

/** Generate deterministic white noise samples strictly bounded within [-0.85, 0.85]. */
export function generateWhiteNoiseSamples(length: number, seed = 0x51a7c0de): Float32Array {
  const n = Math.max(0, Math.floor(length));
  const out = new Float32Array(n);
  const rand = createRng(seed);
  for (let i = 0; i < n; i++) {
    out[i] = rand() * 2 - 1;
  }
  return finalizeNoiseBuffer(out, 0.85);
}

/** Generate deterministic -3 dB/oct pink noise (Paul Kellet's 7-stage filter), bounded within [-0.85, 0.85]. */
export function generatePinkNoiseSamples(length: number, seed = 0x9e3779b9): Float32Array {
  const n = Math.max(0, Math.floor(length));
  const out = new Float32Array(n);
  const rand = createRng(seed);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < n; i++) {
    const white = rand() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
  }
  return finalizeNoiseBuffer(out, 0.85);
}

/** Generate deterministic -6 dB/oct leaky-integrator brown noise, bounded within [-0.85, 0.85]. */
export function generateBrownNoiseSamples(length: number, seed = 0x243f6a88): Float32Array {
  const n = Math.max(0, Math.floor(length));
  const out = new Float32Array(n);
  const rand = createRng(seed);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const white = rand() * 2 - 1;
    last = (last + 0.025 * white) / 1.025;
    out[i] = last;
  }
  return finalizeNoiseBuffer(out, 0.85);
}

/** Map StereoChannel to Web Audio StereoPanner pan value. */
export function channelToPan(channel: StereoChannel): number {
  if (channel === "left") return -1;
  if (channel === "right") return 1;
  return 0;
}

/** Minimal Web Audio subset used by AudioBench (enables deterministic unit testing). */
export interface AudioBenchOptions {
  createContext?: () => AudioContext;
  initialVolume?: number;
  browserEqEnabled?: boolean;
}

function getDefaultAudioContextCtor(): (new () => AudioContext) | null {
  const g = globalThis as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function rampParam(param: AudioParam, value: number, now: number, duration = 0.03): void {
  try {
    if (typeof param.cancelAndHoldAtTime === "function") {
      param.cancelAndHoldAtTime(now);
    } else {
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
    }
    param.linearRampToValueAtTime(value, now + Math.max(0.004, duration));
  } catch {
    param.value = value;
  }
}

/** Musical reference loop: 2-bar, 32-step (16th-note) warm neo-soul / studio groove at 104 BPM. */
const REF_BPM = 104;
const REF_STEP_SEC = 60 / REF_BPM / 4; // 16th-note duration (~0.1442 s)
const REF_STEPS = 32;

// Bass frequencies (Hz) across 32 steps: C2 -> Ab1 -> F1 -> G1 progression (excites 32–125 Hz).
const REF_BASS_HZ: ReadonlyArray<number | null> = [
  65.41, null, null, 65.41, null, null, 77.78, null,
  51.91, null, null, 51.91, null, null, 58.27, null,
  43.65, null, null, 43.65, null, null, 51.91, null,
  49.0, null, null, 49.0, null, 58.27, 65.41, null,
];

// Lush midrange electric-piano chords (excites 250 Hz – 2.5 kHz).
const REF_CHORDS: Record<number, readonly number[]> = {
  0: [261.63, 311.13, 392.0, 466.16, 587.33], // Cm9
  8: [207.65, 261.63, 311.13, 392.0, 466.16], // Abmaj9
  16: [174.61, 207.65, 261.63, 311.13, 392.0], // Fm9
  24: [196.0, 261.63, 293.66, 349.23, 440.0], // G9sus4
};

// Airy upper-mid bell accents (excites 1.5 kHz – 5 kHz).
const REF_PLUCK_HZ: ReadonlyArray<number | null> = [
  null, null, 1174.66, null, null, 1046.5, null, null,
  null, null, 932.33, null, null, 783.99, null, null,
  null, null, 1046.5, null, null, 932.33, null, null,
  null, null, 880.0, null, 1046.5, null, 1174.66, null,
];

/** Schedule one 16th-note step of the reference loop onto `bus` (works on live and offline contexts). */
function scheduleReferenceStep(
  ctx: BaseAudioContext,
  loopBus: AudioNode,
  stepIndex: number,
  time: number,
  hatNoiseBuffer: AudioBuffer | null,
): void {
    // --- 1) Sub & Warm Bass Pulse (32–125 Hz) ---
    const bassHz = REF_BASS_HZ[stepIndex];
    if (bassHz !== null) {
      const subOsc = ctx.createOscillator();
      const overtoneOsc = ctx.createOscillator();
      const bassEnv = ctx.createGain();
      const dur = REF_STEP_SEC * 2.6;

      subOsc.type = "sine";
      subOsc.frequency.setValueAtTime(bassHz, time);

      overtoneOsc.type = "triangle";
      overtoneOsc.frequency.setValueAtTime(bassHz * 2, time);

      const overtoneGain = ctx.createGain();
      overtoneGain.gain.value = 0.22;

      bassEnv.gain.setValueAtTime(0.0001, time);
      bassEnv.gain.linearRampToValueAtTime(0.36, time + 0.015);
      bassEnv.gain.exponentialRampToValueAtTime(0.001, time + dur);

      subOsc.connect(bassEnv);
      overtoneOsc.connect(overtoneGain);
      overtoneGain.connect(bassEnv);
      bassEnv.connect(loopBus);

      subOsc.start(time);
      overtoneOsc.start(time);
      subOsc.stop(time + dur + 0.03);
      overtoneOsc.stop(time + dur + 0.03);
    }

    // Soft kick pulse on beats 1 and 3 (steps 0, 8, 16, 24) + subtle syncopation (14, 30)
    if (stepIndex % 8 === 0 || stepIndex === 14 || stepIndex === 30) {
      const kick = ctx.createOscillator();
      const kickEnv = ctx.createGain();
      const accent = stepIndex % 8 === 0 ? 0.42 : 0.24;
      kick.type = "sine";
      kick.frequency.setValueAtTime(118, time);
      kick.frequency.exponentialRampToValueAtTime(42, time + 0.09);

      kickEnv.gain.setValueAtTime(0.0001, time);
      kickEnv.gain.linearRampToValueAtTime(accent, time + 0.006);
      kickEnv.gain.exponentialRampToValueAtTime(0.0008, time + 0.19);

      kick.connect(kickEnv);
      kickEnv.connect(loopBus);
      kick.start(time);
      kick.stop(time + 0.21);
    }

    // --- 2) Lush Midrange Electric-Piano Chords (200 Hz – 2.5 kHz) ---
    const chord = REF_CHORDS[stepIndex];
    if (chord) {
      const chordDur = REF_STEP_SEC * 7.6;
      chord.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const env = ctx.createGain();
        const pan = createPannerNode(ctx, (idx - 2) * 0.24, loopBus);

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, time);
        osc2.type = "triangle";
        osc2.frequency.setValueAtTime(freq * 2, time);

        const hGain = ctx.createGain();
        hGain.gain.value = 0.09;

        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(0.085, time + 0.025);
        env.gain.exponentialRampToValueAtTime(0.022, time + chordDur * 0.6);
        env.gain.exponentialRampToValueAtTime(0.0006, time + chordDur);

        osc.connect(env);
        osc2.connect(hGain);
        hGain.connect(env);
        env.connect(pan);

        osc.start(time);
        osc2.start(time);
        osc.stop(time + chordDur + 0.04);
        osc2.stop(time + chordDur + 0.04);
      });
    }

    // --- 3) Crisp Upper-Mid Bell Accent (1 kHz – 5 kHz) ---
    const pluckHz = REF_PLUCK_HZ[stepIndex];
    if (pluckHz !== null) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      const pan = createPannerNode(ctx, stepIndex % 4 === 2 ? 0.35 : -0.35, loopBus);
      osc.type = "sine";
      osc.frequency.setValueAtTime(pluckHz, time);

      env.gain.setValueAtTime(0.0001, time);
      env.gain.linearRampToValueAtTime(0.075, time + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0006, time + 0.28);

      osc.connect(env);
      env.connect(pan);
      osc.start(time);
      osc.stop(time + 0.3);
    }

    // --- 4) Crisp Hi-Hat Shimmer (6 kHz – 16 kHz) ---
    const isOpenHat = stepIndex % 8 === 6;
    const isClosedHat = stepIndex % 2 === 0;
    if ((isClosedHat || isOpenHat) && hatNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = hatNoiseBuffer;

      const hatEnv = ctx.createGain();
      const hatDur = isOpenHat ? 0.11 : 0.036;
      const level = isOpenHat ? 0.14 : stepIndex % 4 === 2 ? 0.11 : 0.06;

      hatEnv.gain.setValueAtTime(0.0001, time);
      hatEnv.gain.linearRampToValueAtTime(level, time + 0.003);
      hatEnv.gain.exponentialRampToValueAtTime(0.0006, time + hatDur);

      const pan = createPannerNode(ctx, isOpenHat ? -0.22 : 0.22, loopBus);
      if (typeof ctx.createBiquadFilter === "function") {
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = isOpenHat ? 7200 : 8800;
        hp.Q.value = 0.8;
        noise.connect(hp);
        hp.connect(hatEnv);
      } else {
        noise.connect(hatEnv);
      }
      hatEnv.connect(pan);
      noise.start(time);
      noise.stop(time + hatDur + 0.02);
    }

    // Soft snappy rimshot on beats 2 and 4 (steps 4, 12, 20, 28)
    if (stepIndex % 8 === 4 && hatNoiseBuffer) {
      const snap = ctx.createBufferSource();
      snap.buffer = hatNoiseBuffer;
      const snapEnv = ctx.createGain();
      snapEnv.gain.setValueAtTime(0.0001, time);
      snapEnv.gain.linearRampToValueAtTime(0.11, time + 0.003);
      snapEnv.gain.exponentialRampToValueAtTime(0.0008, time + 0.055);
      if (typeof ctx.createBiquadFilter === "function") {
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 2100;
        bp.Q.value = 1.6;
        snap.connect(bp);
        bp.connect(snapEnv);
      } else {
        snap.connect(snapEnv);
      }
      snapEnv.connect(loopBus);
      snap.start(time);
      snap.stop(time + 0.07);
    }
}

function createPannerNode(ctx: BaseAudioContext, pan: number, dest: AudioNode): AudioNode {
  if (typeof ctx.createStereoPanner === "function") {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(dest);
    return panner;
  }
  return dest;
}

/** Length in seconds of one pass of the reference loop. */
export const REFERENCE_LOOP_SEC = REF_STEPS * REF_STEP_SEC;

/**
 * Render the reference loop into an AudioBuffer (stereo) so it can be replayed through
 * other Web Audio graphs, e.g. the Find My Sound A/B comparison. Returns null without
 * OfflineAudioContext support.
 */
export async function renderReferenceLoop(passes = 2, sampleRate = 44100): Promise<AudioBuffer | null> {
  const g = globalThis as unknown as {
    OfflineAudioContext?: new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;
  };
  if (!g.OfflineAudioContext) return null;
  const length = Math.round(REFERENCE_LOOP_SEC * passes * sampleRate);
  const ctx = new g.OfflineAudioContext(2, length, sampleRate);
  const bus = ctx.createGain();
  bus.gain.value = 0.95;
  bus.connect(ctx.destination);
  const hatLen = Math.max(512, Math.floor(sampleRate * 0.14));
  const hat = ctx.createBuffer(1, hatLen, sampleRate);
  hat.getChannelData(0).set(generateWhiteNoiseSamples(hatLen, 0x7a75e1d));
  for (let i = 0; i < REF_STEPS * passes; i++) {
    scheduleReferenceStep(ctx, bus, i % REF_STEPS, i * REF_STEP_SEC, hat);
  }
  return ctx.startRendering();
}

export class AudioBench {
  private readonly createContextFn: (() => AudioContext) | null;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;

  // Browser EQ preview chain (10 biquad filters + anti-clipping headroom gain)
  private eqInput: GainNode | null = null;
  private eqHeadroom: GainNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private eqBands: EqBand[] = [];

  // Active source handles for clean teardown
  private activeCleanup: (() => void) | null = null;
  private activeTimers = new Set<ReturnType<typeof setTimeout>>();
  private activeIntervals = new Set<ReturnType<typeof setInterval>>();
  private rafId: number | null = null;

  // Cached stereo noise buffers per profile
  private noiseBuffers = new Map<NoiseProfile, AudioBuffer>();
  private hatNoiseBuffer: AudioBuffer | null = null;

  private listeners = new Set<(snap: BenchSnapshot) => void>();
  private disposed = false;

  private state: BenchSnapshot;
  private lastAudibleVolume: number;

  constructor(options: AudioBenchOptions = {}) {
    this.createContextFn = options.createContext ?? (() => {
      const Ctor = getDefaultAudioContextCtor();
      if (!Ctor) {
        throw new Error("Web Audio API is not available in this browser.");
      }
      return new Ctor();
    });

    const supported = Boolean(options.createContext || getDefaultAudioContextCtor());
    const initialVol = options.initialVolume ?? DEFAULT_VOLUME;
    this.state = {
      mode: "idle",
      volume: Math.min(1, Math.max(0, Number.isFinite(initialVol) ? initialVol : DEFAULT_VOLUME)),
      chimeChannel: null,
      chimeSequenceActive: false,
      noiseProfile: null,
      sweepHz: SWEEP_MIN_HZ,
      sweepProgress: 0,
      sweepDurationSec: DEFAULT_SWEEP_DURATION_SEC,
      toneHz: null,
      referencePlaying: false,
      referenceStep: 0,
      browserEqEnabled: options.browserEqEnabled ?? false,
      supported,
    };
    this.lastAudibleVolume = this.state.volume || DEFAULT_VOLUME;
  }

  getSnapshot(): BenchSnapshot {
    return { ...this.state };
  }

  subscribe(listener: (snap: BenchSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private setState(patch: Partial<BenchSnapshot>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private scheduleTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
    const id = setTimeout(() => {
      this.activeTimers.delete(id);
      if (!this.disposed) fn();
    }, ms);
    this.activeTimers.add(id);
    return id;
  }

  private clearTimers(): void {
    for (const id of this.activeTimers) clearTimeout(id);
    this.activeTimers.clear();
    for (const id of this.activeIntervals) clearInterval(id);
    this.activeIntervals.clear();
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  /** Lazily initialize and resume the AudioContext on user gesture. */
  private ensureContext(): AudioContext {
    if (this.disposed) {
      throw new Error("AudioBench has been disposed.");
    }
    if (!this.ctx) {
      if (!this.createContextFn) {
        throw new Error("Web Audio API is not supported.");
      }
      const ctx = this.createContextFn();
      const masterGain = ctx.createGain();
      masterGain.gain.value = volumeToSafeGain(this.state.volume);

      // Soft safety limiter so combined harmonics / EQ boosts never clip.
      let outputTail: AudioNode = masterGain;
      if (typeof ctx.createDynamicsCompressor === "function") {
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -3;
        limiter.knee.value = 6;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.12;
        masterGain.connect(limiter);
        outputTail = limiter;
      }

      if (typeof ctx.createAnalyser === "function") {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.78;
        outputTail.connect(analyser);
        analyser.connect(ctx.destination);
        this.analyser = analyser;
      } else {
        outputTail.connect(ctx.destination);
      }

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.buildEqChain(ctx, masterGain);
      this.applyEqNodes();
    }

    if (this.ctx.state === "suspended" && typeof this.ctx.resume === "function") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private buildEqChain(ctx: AudioContext, destination: AudioNode): void {
    if (typeof ctx.createBiquadFilter !== "function") return;
    const input = ctx.createGain();
    const headroom = ctx.createGain();
    const filters: BiquadFilterNode[] = [];

    let prev: AudioNode = input;
    for (let i = 0; i < 10; i++) {
      const f = ctx.createBiquadFilter();
      f.type = "peaking";
      f.frequency.value = 1000;
      f.Q.value = 1.41;
      f.gain.value = 0;
      prev.connect(f);
      prev = f;
      filters.push(f);
    }
    prev.connect(headroom);
    headroom.connect(destination);

    this.eqInput = input;
    this.eqHeadroom = headroom;
    this.eqFilters = filters;
  }

  private createPanner(ctx: AudioContext, pan: number, dest: AudioNode): AudioNode {
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      panner.connect(dest);
      return panner;
    }
    return dest;
  }

  /** Set UI master volume (0..1) with smooth anti-pop ramp and safe gain cap. */
  setVolume(volume: number): void {
    const clamped = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0;
    if (clamped > 0) this.lastAudibleVolume = clamped;
    this.setState({ volume: clamped });
    if (this.ctx && this.masterGain) {
      rampParam(this.masterGain.gain, volumeToSafeGain(clamped), this.ctx.currentTime, 0.035);
    }
  }

  toggleMute(): void {
    this.setVolume(this.state.volume === 0 ? this.lastAudibleVolume : 0);
  }

  /** Update 10-band EQ curve used when browserEqEnabled is active on the Reference Loop. */
  setEqBands(bands: EqBand[]): void {
    this.eqBands = bands.map((b) => ({ ...b }));
    this.applyEqNodes();
  }

  /** Toggle browser-side Web Audio EQ preview on the Reference Loop. */
  setBrowserEqEnabled(enabled: boolean): void {
    if (this.state.browserEqEnabled === enabled) return;
    this.setState({ browserEqEnabled: enabled });
    this.applyEqNodes();
  }

  private applyEqNodes(): void {
    if (!this.ctx || !this.eqHeadroom || this.eqFilters.length === 0) return;
    const now = this.ctx.currentTime;
    const active = this.state.browserEqEnabled && this.eqBands.length > 0;

    let maxBoost = 0;
    for (let i = 0; i < this.eqFilters.length; i++) {
      const node = this.eqFilters[i];
      const band = this.eqBands[i];
      if (active && band && band.enabled) {
        node.type = band.type;
        const safeFreq = Math.max(20, Math.min(20000, band.freq));
        const safeQ = Math.max(0.3, Math.min(10, band.q));
        const safeGain = Math.max(-12, Math.min(12, band.gain));
        if (safeGain > maxBoost) maxBoost = safeGain;
        rampParam(node.frequency, safeFreq, now, 0.025);
        rampParam(node.Q, safeQ, now, 0.025);
        rampParam(node.gain, safeGain, now, 0.025);
      } else {
        rampParam(node.gain, 0, now, 0.03);
      }
    }

    // Automatic headroom attenuation matching peq.ts so +12 dB boosts never clip.
    const headroomLinear = active && maxBoost > 0 ? Math.pow(10, -Math.min(maxBoost, 12) / 20) : 1;
    rampParam(this.eqHeadroom.gain, headroomLinear, now, 0.03);
  }

  /** Stop any active audio source cleanly with a click-free fade-out. */
  stop(): void {
    this.clearTimers();
    if (this.activeCleanup) {
      const cleanup = this.activeCleanup;
      this.activeCleanup = null;
      cleanup();
    }
    this.setState({
      mode: "idle",
      chimeChannel: null,
      chimeSequenceActive: false,
      noiseProfile: null,
      toneHz: null,
      referencePlaying: false,
      referenceStep: 0,
    });
  }

  /**
   * 1. Play a warm studio stereo chime panned hard Left (-1), Center (0), or hard Right (+1).
   * Uses identical pitch & harmonic envelope across L/C/R for accurate driver balance comparison.
   */
  playStereoChime(channel: StereoChannel, fromSequence = false): void {
    this.stop();
    const ctx = this.ensureContext();
    const master = this.masterGain!;
    const now = ctx.currentTime;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(1, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0008, now + 0.78);

    const panNode = this.createPanner(ctx, channelToPan(channel), master);
    env.connect(panNode);

    const oscs: OscillatorNode[] = [];
    // Two-note studio chime (A4 -> E5 + octave shimmer) with warm 110 Hz body cue
    const partials: Array<{ freq: number; gain: number; delay: number; dur: number; type: OscillatorType }> = [
      { freq: 110, gain: 0.22, delay: 0, dur: 0.26, type: "sine" },
      { freq: 440, gain: 0.42, delay: 0, dur: 0.55, type: "sine" },
      { freq: 880, gain: 0.14, delay: 0, dur: 0.42, type: "triangle" },
      { freq: 659.25, gain: 0.36, delay: 0.14, dur: 0.62, type: "sine" },
      { freq: 1318.5, gain: 0.1, delay: 0.14, dur: 0.46, type: "sine" },
    ];

    for (const p of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.freq, now + p.delay);
      g.gain.setValueAtTime(0.0001, now + p.delay);
      g.gain.linearRampToValueAtTime(p.gain, now + p.delay + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0005, now + p.delay + p.dur);
      osc.connect(g);
      g.connect(env);
      osc.start(now + p.delay);
      osc.stop(now + p.delay + p.dur + 0.04);
      oscs.push(osc);
    }

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      const t = ctx.currentTime;
      rampParam(env.gain, 0.0001, t, 0.02);
      for (const osc of oscs) {
        try {
          osc.stop(t + 0.03);
        } catch {
          // already stopped
        }
      }
      setTimeout(() => {
        try {
          env.disconnect();
          if (panNode !== master) panNode.disconnect();
        } catch {
          // ignore
        }
      }, 60);
    };

    this.activeCleanup = cleanup;
    this.setState({
      mode: "chime",
      chimeChannel: channel,
      chimeSequenceActive: fromSequence,
    });

    if (!fromSequence) {
      this.scheduleTimeout(() => {
        if (this.activeCleanup === cleanup) {
          this.activeCleanup = null;
          this.setState({ mode: "idle", chimeChannel: null, chimeSequenceActive: false });
        }
      }, 820);
    }
  }

  /** Play an automatic Left -> Center -> Right balance sequence. */
  playStereoSequence(): void {
    this.stop();
    const order: StereoChannel[] = ["left", "center", "right"];
    const triggerStep = (idx: number) => {
      const ch = order[idx];
      this.playStereoChime(ch, true);
      if (idx + 1 < order.length) {
        this.scheduleTimeout(() => triggerStep(idx + 1), 860);
      } else {
        this.scheduleTimeout(() => {
          this.stop();
        }, 820);
      }
    };
    triggerStep(0);
  }

  /** Build or fetch a cached stereo-decorrelated noise AudioBuffer for the given profile. */
  private getNoiseBuffer(ctx: AudioContext, profile: NoiseProfile): AudioBuffer {
    const cached = this.noiseBuffers.get(profile);
    if (cached && cached.sampleRate === ctx.sampleRate) {
      return cached;
    }

    const durationSec = 4;
    const length = Math.max(1024, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    const gen =
      profile === "cabin"
        ? generateBrownNoiseSamples
        : profile === "cafe"
          ? generatePinkNoiseSamples
          : generateWhiteNoiseSamples;

    const left = gen(length, profile === "cabin" ? 0x101 : profile === "cafe" ? 0x201 : 0x301);
    const right = gen(length, profile === "cabin" ? 0x102 : profile === "cafe" ? 0x202 : 0x302);
    buffer.getChannelData(0).set(left);
    buffer.getChannelData(1).set(right);

    this.noiseBuffers.set(profile, buffer);
    return buffer;
  }

  /**
   * 2. Start ANC / Transparency / Seal isolation noise generator with smooth fade-in.
   * Calling again with the active profile toggles it off.
   */
  toggleNoise(profile: NoiseProfile): void {
    if (this.state.mode === "noise" && this.state.noiseProfile === profile) {
      this.stop();
      return;
    }
    this.startNoise(profile);
  }

  startNoise(profile: NoiseProfile): void {
    this.stop();
    const ctx = this.ensureContext();
    const master = this.masterGain!;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx, profile);
    src.loop = true;

    const env = ctx.createGain();
    const targetLevel = profile === "cabin" ? 0.92 : profile === "cafe" ? 0.65 : 0.42;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(targetLevel, now + 0.18);

    const nodes: AudioNode[] = [src];
    let chain: AudioNode = src;

    if (typeof ctx.createBiquadFilter === "function") {
      if (profile === "cabin") {
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 34;
        hp.Q.value = 0.7;

        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 260;
        lp.Q.value = 0.75;

        const hum = ctx.createBiquadFilter();
        hum.type = "peaking";
        hum.frequency.value = 95;
        hum.Q.value = 1.8;
        hum.gain.value = 4.5;

        chain.connect(hp);
        hp.connect(lp);
        lp.connect(hum);
        chain = hum;
        nodes.push(hp, lp, hum);
      } else if (profile === "cafe") {
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 140;

        const body = ctx.createBiquadFilter();
        body.type = "peaking";
        body.frequency.value = 850;
        body.Q.value = 0.9;
        body.gain.value = 3.0;

        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 5500;
        lp.Q.value = 0.7;

        chain.connect(hp);
        hp.connect(body);
        body.connect(lp);
        chain = lp;
        nodes.push(hp, body, lp);
      } else {
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 16500;
        lp.Q.value = 0.7;
        chain.connect(lp);
        chain = lp;
        nodes.push(lp);
      }
    }

    chain.connect(env);
    env.connect(master);
    src.start(now);

    let cleaned = false;
    this.activeCleanup = () => {
      if (cleaned) return;
      cleaned = true;
      const t = ctx.currentTime;
      rampParam(env.gain, 0.0001, t, 0.12);
      try {
        src.stop(t + 0.14);
      } catch {
        // ignore
      }
      setTimeout(() => {
        for (const n of nodes) {
          try {
            n.disconnect();
          } catch {
            // ignore
          }
        }
        try {
          env.disconnect();
        } catch {
          // ignore
        }
      }, 170);
    };

    this.setState({
      mode: "noise",
      noiseProfile: profile,
    });
  }

  /**
   * 3a. Logarithmic 20 Hz -> 20 kHz frequency sweep with live Hz tracking.
   */
  startSweep(durationSec = DEFAULT_SWEEP_DURATION_SEC, startProgress = 0): void {
    this.stop();
    const ctx = this.ensureContext();
    const master = this.masterGain!;
    const now = ctx.currentTime;

    const dur = Math.max(2, Math.min(30, durationSec));
    const initialProgress = Math.min(0.98, Math.max(0, startProgress));
    const remainingDur = Math.max(0.25, dur * (1 - initialProgress));
    const startHz = sweepProgressToHz(initialProgress);

    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(SWEEP_MAX_HZ, now + remainingDur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.55, now + 0.03);
    env.gain.setValueAtTime(0.55, Math.max(now + 0.04, now + remainingDur - 0.05));
    env.gain.linearRampToValueAtTime(0.0001, now + remainingDur);

    osc.connect(env);
    env.connect(master);
    osc.start(now);
    osc.stop(now + remainingDur + 0.02);

    const startWall = now;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      const t = ctx.currentTime;
      rampParam(env.gain, 0.0001, t, 0.025);
      try {
        osc.stop(t + 0.035);
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          osc.disconnect();
          env.disconnect();
        } catch {
          // ignore
        }
      }, 60);
    };

    this.activeCleanup = cleanup;
    this.setState({
      mode: "sweep",
      sweepHz: startHz,
      sweepProgress: initialProgress,
      sweepDurationSec: dur,
    });

    const tick = () => {
      if (cleaned || this.activeCleanup !== cleanup) return;
      const elapsed = Math.max(0, ctx.currentTime - startWall);
      const frac = Math.min(1, initialProgress + elapsed / dur);
      const hz = sweepProgressToHz(frac);
      this.setState({ sweepProgress: frac, sweepHz: hz });
      if (frac >= 1) {
        this.activeCleanup = null;
        this.setState({
          mode: "idle",
          sweepProgress: 1,
          sweepHz: SWEEP_MAX_HZ,
        });
        return;
      }
      if (typeof requestAnimationFrame === "function") {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    if (typeof requestAnimationFrame === "function") {
      this.rafId = requestAnimationFrame(tick);
    } else {
      const iv = setInterval(() => {
        if (cleaned || this.activeCleanup !== cleanup) {
          clearInterval(iv);
          this.activeIntervals.delete(iv);
          return;
        }
        tick();
      }, 50);
      this.activeIntervals.add(iv);
    }

    this.scheduleTimeout(() => {
      if (this.activeCleanup === cleanup) {
        this.stop();
        this.setState({ sweepProgress: 0, sweepHz: SWEEP_MIN_HZ });
      }
    }, Math.ceil(remainingDur * 1000) + 120);
  }

  /**
   * 3b. Play or toggle a steady pure sine test tone at a specific frequency (e.g. 40 Hz sub-bass).
   */
  toggleDiscreteTone(hz: number): void {
    const safeHz = Math.round(Math.max(SWEEP_MIN_HZ, Math.min(SWEEP_MAX_HZ, hz)));
    if (this.state.mode === "tone" && this.state.toneHz === safeHz) {
      this.stop();
      return;
    }
    this.startDiscreteTone(safeHz);
  }

  startDiscreteTone(hz: number): void {
    this.stop();
    const ctx = this.ensureContext();
    const master = this.masterGain!;
    const now = ctx.currentTime;
    const safeHz = Math.max(SWEEP_MIN_HZ, Math.min(SWEEP_MAX_HZ, hz));

    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(safeHz, now);

    // Subtle equal-loudness trim so 4 kHz isn't piercingly louder than 40 Hz sub-bass.
    const trim = safeHz >= 2000 && safeHz <= 6000 ? 0.36 : safeHz >= 8000 ? 0.42 : 0.58;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(trim, now + 0.04);

    osc.connect(env);
    env.connect(master);
    osc.start(now);

    let cleaned = false;
    this.activeCleanup = () => {
      if (cleaned) return;
      cleaned = true;
      const t = ctx.currentTime;
      rampParam(env.gain, 0.0001, t, 0.03);
      try {
        osc.stop(t + 0.04);
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          osc.disconnect();
          env.disconnect();
        } catch {
          // ignore
        }
      }, 60);
    };

    this.setState({
      mode: "tone",
      toneHz: safeHz,
      sweepHz: safeHz,
      sweepProgress: hzToSweepProgress(safeHz),
    });
  }

  /**
   * 4. Studio-grade synthesized multi-band musical reference loop for live EQ auditioning.
   * Combines warm sub/bass pulse, lush midrange chords, crisp hi-hat shimmer, and airy bell accents.
   */
  toggleReferenceLoop(): void {
    if (this.state.mode === "reference") {
      this.stop();
      return;
    }
    this.startReferenceLoop();
  }

  startReferenceLoop(): void {
    this.stop();
    const ctx = this.ensureContext();
    const master = this.masterGain!;
    const busTarget = this.eqInput ?? master;
    const now = ctx.currentTime;

    const loopBus = ctx.createGain();
    loopBus.gain.setValueAtTime(0.0001, now);
    loopBus.gain.linearRampToValueAtTime(0.95, now + 0.08);
    loopBus.connect(busTarget);

    if (!this.hatNoiseBuffer || this.hatNoiseBuffer.sampleRate !== ctx.sampleRate) {
      const len = Math.max(512, Math.floor(ctx.sampleRate * 0.14));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      buf.getChannelData(0).set(generateWhiteNoiseSamples(len, 0x7a75e1d));
      this.hatNoiseBuffer = buf;
    }

    let step = 0;
    let nextNoteTime = now + 0.03;
    let cleaned = false;

    const scheduleStep = (stepIndex: number, time: number) =>
      scheduleReferenceStep(ctx, loopBus, stepIndex, time, this.hatNoiseBuffer);

    const scheduler = () => {
      if (cleaned) return;
      const horizon = ctx.currentTime + 0.14;
      while (nextNoteTime < horizon) {
        const currentStep = step;
        scheduleStep(currentStep, nextNoteTime);
        const delayMs = Math.max(0, (nextNoteTime - ctx.currentTime) * 1000);
        this.scheduleTimeout(() => {
          if (!cleaned && this.state.mode === "reference") {
            this.setState({ referenceStep: currentStep });
          }
        }, delayMs);
        nextNoteTime += REF_STEP_SEC;
        step = (step + 1) % REF_STEPS;
      }
    };

    scheduler();
    const intervalId = setInterval(scheduler, 35);
    this.activeIntervals.add(intervalId);

    this.activeCleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(intervalId);
      this.activeIntervals.delete(intervalId);
      const t = ctx.currentTime;
      rampParam(loopBus.gain, 0.0001, t, 0.06);
      setTimeout(() => {
        try {
          loopBus.disconnect();
        } catch {
          // ignore
        }
      }, 90);
    };

    this.setState({
      mode: "reference",
      referencePlaying: true,
      referenceStep: 0,
    });
  }

  /** Sample normalized 0..1 spectrum bars from the live AnalyserNode for visual meters. */
  readSpectrumLevels(barCount = 24): number[] {
    const count = Math.max(4, barCount);
    const out = new Array<number>(count).fill(0);
    if (!this.analyser || this.state.mode === "idle") return out;

    const bins = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(bins);
    if (bins.length === 0) return out;

    for (let i = 0; i < count; i++) {
      // Logarithmic bin grouping so bass & treble both look balanced.
      const start = Math.floor(Math.pow(bins.length, i / count)) - 1;
      const end = Math.max(start + 1, Math.floor(Math.pow(bins.length, (i + 1) / count)));
      let peak = 0;
      for (let b = Math.max(0, start); b < Math.min(bins.length, end); b++) {
        if (bins[b] > peak) peak = bins[b];
      }
      out[i] = peak / 255;
    }
    return out;
  }

  /** Stop playback, release all nodes, and close the underlying AudioContext. */
  dispose(): void {
    this.stop();
    this.disposed = true;
    this.listeners.clear();
    this.noiseBuffers.clear();
    this.hatNoiseBuffer = null;

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      this.masterGain = null;
      this.analyser = null;
      this.eqInput = null;
      this.eqHeadroom = null;
      this.eqFilters = [];
      if (typeof ctx.close === "function") {
        void ctx.close().catch(() => {});
      }
    }
  }
}
