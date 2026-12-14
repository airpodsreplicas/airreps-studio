import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AudioBench,
  DISCRETE_TEST_FREQS,
  SAFE_MAX_GAIN,
  SWEEP_MAX_HZ,
  SWEEP_MIN_HZ,
  channelToPan,
  generateBrownNoiseSamples,
  generatePinkNoiseSamples,
  generateWhiteNoiseSamples,
  hzToSweepProgress,
  sweepProgressToHz,
  volumeToSafeGain,
} from "./audioBench";
import { createDefaultBands } from "./peq";

function makeMockParam(initial = 0): AudioParam {
  const param = {
    value: initial,
    setValueAtTime: vi.fn((v: number) => {
      param.value = v;
      return param;
    }),
    linearRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
      return param;
    }),
    exponentialRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
      return param;
    }),
    cancelScheduledValues: vi.fn(() => param),
    cancelAndHoldAtTime: vi.fn(() => param),
  };
  return param as unknown as AudioParam;
}

interface MockContextBundle {
  ctx: AudioContext;
  panners: Array<{ pan: AudioParam }>;
  gains: Array<{ gain: AudioParam }>;
  filters: Array<{ type: BiquadFilterType; frequency: AudioParam; Q: AudioParam; gain: AudioParam }>;
  close: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
}

function createMockAudioContext(): MockContextBundle {
  const panners: Array<{ pan: AudioParam }> = [];
  const gains: Array<{ gain: AudioParam }> = [];
  const filters: Array<{
    type: BiquadFilterType;
    frequency: AudioParam;
    Q: AudioParam;
    gain: AudioParam;
  }> = [];

  const connect = vi.fn();
  const disconnect = vi.fn();
  const close = vi.fn(async () => {});
  const resume = vi.fn(async () => {});

  const ctx = {
    currentTime: 0,
    sampleRate: 48000,
    state: "suspended" as AudioContextState,
    destination: { connect, disconnect },
    resume,
    close,
    createGain: vi.fn(() => {
      const node = { gain: makeMockParam(1), connect, disconnect };
      gains.push(node);
      return node;
    }),
    createDynamicsCompressor: vi.fn(() => ({
      threshold: makeMockParam(-3),
      knee: makeMockParam(6),
      ratio: makeMockParam(12),
      attack: makeMockParam(0.003),
      release: makeMockParam(0.12),
      connect,
      disconnect,
    })),
    createAnalyser: vi.fn(() => ({
      fftSize: 128,
      smoothingTimeConstant: 0.78,
      frequencyBinCount: 64,
      getByteFrequencyData: vi.fn((arr: Uint8Array) => arr.fill(64)),
      connect,
      disconnect,
    })),
    createStereoPanner: vi.fn(() => {
      const node = { pan: makeMockParam(0), connect, disconnect };
      panners.push(node);
      return node;
    }),
    createBiquadFilter: vi.fn(() => {
      const node = {
        type: "peaking" as BiquadFilterType,
        frequency: makeMockParam(1000),
        Q: makeMockParam(1.41),
        gain: makeMockParam(0),
        connect,
        disconnect,
      };
      filters.push(node);
      return node;
    }),
    createOscillator: vi.fn(() => ({
      type: "sine" as OscillatorType,
      frequency: makeMockParam(440),
      connect,
      disconnect,
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: (ch: number) => data[ch],
      };
    }),
    createBufferSource: vi.fn(() => ({
      buffer: null,
      loop: false,
      connect,
      disconnect,
      start: vi.fn(),
      stop: vi.fn(),
    })),
  };

  return {
    ctx: ctx as unknown as AudioContext,
    panners,
    gains,
    filters,
    close,
    resume,
  };
}

describe("audioBench math & DSP helpers", () => {
  it("maps logarithmic sweep progress cleanly between 20 Hz and 20 kHz", () => {
    expect(sweepProgressToHz(0)).toBeCloseTo(SWEEP_MIN_HZ, 5);
    expect(sweepProgressToHz(1)).toBeCloseTo(SWEEP_MAX_HZ, 5);
    // Logarithmic midpoint of [20, 20000] is sqrt(20 * 20000) = 632.4555... Hz
    expect(sweepProgressToHz(0.5)).toBeCloseTo(Math.sqrt(SWEEP_MIN_HZ * SWEEP_MAX_HZ), 3);

    // Out-of-bounds and non-finite inputs clamp safely
    expect(sweepProgressToHz(-0.5)).toBeCloseTo(SWEEP_MIN_HZ, 5);
    expect(sweepProgressToHz(2.5)).toBeCloseTo(SWEEP_MAX_HZ, 5);
    expect(sweepProgressToHz(Number.NaN)).toBeCloseTo(SWEEP_MIN_HZ, 5);

    // Round-trip inverse mapping for all discrete test frequencies
    for (const preset of DISCRETE_TEST_FREQS) {
      const p = hzToSweepProgress(preset.hz);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
      expect(sweepProgressToHz(p)).toBeCloseTo(preset.hz, 4);
    }

    // Monotonicity check
    let prev = sweepProgressToHz(0);
    for (let i = 1; i <= 20; i++) {
      const cur = sweepProgressToHz(i / 20);
      expect(cur).toBeGreaterThan(prev);
      prev = cur;
    }
  });

  it("clamps master volume to safe gain ceiling with smooth perceptual taper", () => {
    expect(volumeToSafeGain(0)).toBe(0);
    expect(volumeToSafeGain(-1)).toBe(0);
    expect(volumeToSafeGain(Number.NaN)).toBe(0);
    expect(volumeToSafeGain(Number.NEGATIVE_INFINITY)).toBe(0);

    expect(volumeToSafeGain(1)).toBeCloseTo(SAFE_MAX_GAIN, 6);
    expect(volumeToSafeGain(5)).toBe(SAFE_MAX_GAIN);
    expect(volumeToSafeGain(Number.POSITIVE_INFINITY)).toBe(0);

    const mid = volumeToSafeGain(0.5);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(SAFE_MAX_GAIN * 0.5); // perceptual taper keeps default quiet & safe
    expect(volumeToSafeGain(0.8)).toBeGreaterThan(mid);
    expect(volumeToSafeGain(0.8)).toBeLessThan(SAFE_MAX_GAIN);
  });

  it("generates bounded, deterministic, decorrelated white/pink/brown noise buffers", () => {
    const length = 8192;
    const whiteA = generateWhiteNoiseSamples(length, 101);
    const whiteB = generateWhiteNoiseSamples(length, 101);
    const whiteR = generateWhiteNoiseSamples(length, 102);
    const pink = generatePinkNoiseSamples(length, 201);
    const brown = generateBrownNoiseSamples(length, 301);

    // Determinism & stereo decorrelation
    expect(Array.from(whiteA)).toEqual(Array.from(whiteB));
    expect(Array.from(whiteA)).not.toEqual(Array.from(whiteR));

    for (const buf of [whiteA, pink, brown]) {
      expect(buf.length).toBe(length);
      let maxAbs = 0;
      let sum = 0;
      let sumSq = 0;
      for (let i = 0; i < buf.length; i++) {
        const s = buf[i];
        expect(Number.isFinite(s)).toBe(true);
        const a = Math.abs(s);
        if (a > maxAbs) maxAbs = a;
        sum += s;
        sumSq += s * s;
      }
      expect(maxAbs).toBeGreaterThan(0.1);
      expect(maxAbs).toBeLessThanOrEqual(0.86);
      expect(Math.abs(sum / buf.length)).toBeLessThan(0.05);
      expect(Math.sqrt(sumSq / buf.length)).toBeGreaterThan(0.05);
    }

    // Brown noise should have much smaller sample-to-sample slew than white noise
    const avgSlew = (arr: Float32Array) => {
      let total = 0;
      for (let i = 1; i < arr.length; i++) total += Math.abs(arr[i] - arr[i - 1]);
      return total / (arr.length - 1);
    };
    expect(avgSlew(brown)).toBeLessThan(avgSlew(pink));
    expect(avgSlew(pink)).toBeLessThan(avgSlew(whiteA));
  });

  it("maps stereo channels to hard Left (-1), Center (0), and hard Right (+1)", () => {
    expect(channelToPan("left")).toBe(-1);
    expect(channelToPan("center")).toBe(0);
    expect(channelToPan("right")).toBe(1);
  });
});

describe("AudioBench state transitions and lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("restores quiet output levels after muting or moving the slider to zero", () => {
    const mock = createMockAudioContext();
    const bench = new AudioBench({ createContext: () => mock.ctx, initialVolume: 0.05 });
    bench.playStereoChime("center");

    bench.toggleMute();
    expect(mock.gains[0].gain.value).toBe(0);
    bench.toggleMute();
    expect(bench.getSnapshot().volume).toBe(0.05);
    expect(mock.gains[0].gain.value).toBeCloseTo(volumeToSafeGain(0.05), 8);

    bench.setVolume(0.01);
    bench.setVolume(0);
    bench.toggleMute();
    expect(bench.getSnapshot().volume).toBe(0.01);
    bench.dispose();
  });

  it("transitions cleanly across stereo chimes, L->C->R sequence, noise, sweep, tone, and reference loop", () => {
    const mock = createMockAudioContext();
    const bench = new AudioBench({
      createContext: () => mock.ctx,
      initialVolume: 0.6,
      browserEqEnabled: true,
    });

    const events: string[] = [];
    const unsub = bench.subscribe((s) => events.push(s.mode));

    expect(bench.getSnapshot().mode).toBe("idle");
    expect(bench.getSnapshot().volume).toBeCloseTo(0.6, 5);

    // 1. Stereo chime panning
    bench.playStereoChime("left");
    expect(bench.getSnapshot().mode).toBe("chime");
    expect(bench.getSnapshot().chimeChannel).toBe("left");
    expect(mock.panners.at(-1)?.pan.value).toBe(-1);

    bench.playStereoChime("right");
    expect(bench.getSnapshot().chimeChannel).toBe("right");
    expect(mock.panners.at(-1)?.pan.value).toBe(1);

    // Auto-returns to idle after chime tail
    vi.advanceTimersByTime(900);
    expect(bench.getSnapshot().mode).toBe("idle");
    expect(bench.getSnapshot().chimeChannel).toBeNull();

    // 1b. L -> C -> R auto sequence
    bench.playStereoSequence();
    expect(bench.getSnapshot().chimeSequenceActive).toBe(true);
    expect(bench.getSnapshot().chimeChannel).toBe("left");
    vi.advanceTimersByTime(860);
    expect(bench.getSnapshot().chimeChannel).toBe("center");
    vi.advanceTimersByTime(860);
    expect(bench.getSnapshot().chimeChannel).toBe("right");
    vi.advanceTimersByTime(850);
    expect(bench.getSnapshot().mode).toBe("idle");
    expect(bench.getSnapshot().chimeSequenceActive).toBe(false);

    // 2. Noise generator toggle & profile switching
    bench.toggleNoise("cabin");
    expect(bench.getSnapshot().mode).toBe("noise");
    expect(bench.getSnapshot().noiseProfile).toBe("cabin");

    bench.toggleNoise("cafe");
    expect(bench.getSnapshot().mode).toBe("noise");
    expect(bench.getSnapshot().noiseProfile).toBe("cafe");

    bench.toggleNoise("cafe");
    expect(bench.getSnapshot().mode).toBe("idle");
    expect(bench.getSnapshot().noiseProfile).toBeNull();

    // 3. Sweep & discrete tone checks
    bench.startSweep(10, 0.25);
    expect(bench.getSnapshot().mode).toBe("sweep");
    expect(bench.getSnapshot().sweepProgress).toBeCloseTo(0.25, 4);
    expect(bench.getSnapshot().sweepHz).toBeCloseTo(sweepProgressToHz(0.25), 2);

    bench.toggleDiscreteTone(40);
    expect(bench.getSnapshot().mode).toBe("tone");
    expect(bench.getSnapshot().toneHz).toBe(40);

    bench.toggleDiscreteTone(40);
    expect(bench.getSnapshot().mode).toBe("idle");
    expect(bench.getSnapshot().toneHz).toBeNull();

    // 4. Reference loop + live 10-band browser EQ preview
    const boosted = createDefaultBands([6, 4, 0, 0, 0, 2, 0, 0, 3, 2]);
    bench.setEqBands(boosted);
    bench.toggleReferenceLoop();
    expect(bench.getSnapshot().mode).toBe("reference");
    expect(bench.getSnapshot().referencePlaying).toBe(true);
    expect(mock.filters[0].gain.value).toBe(6);

    // Disabling browser EQ bypasses all 10 filters cleanly back to 0 dB
    bench.setBrowserEqEnabled(false);
    expect(bench.getSnapshot().browserEqEnabled).toBe(false);
    expect(mock.filters[0].gain.value).toBe(0);

    // Volume clamping updates master gain safely
    bench.setVolume(2.0);
    expect(bench.getSnapshot().volume).toBe(1);
    expect(mock.gains[0].gain.value).toBeCloseTo(SAFE_MAX_GAIN, 6);

    bench.setVolume(-0.5);
    expect(bench.getSnapshot().volume).toBe(0);
    expect(mock.gains[0].gain.value).toBe(0);

    // Spectrum readout returns requested bar count
    expect(bench.readSpectrumLevels(16)).toHaveLength(16);

    // Dispose stops playback and closes the AudioContext
    unsub();
    bench.dispose();
    expect(bench.getSnapshot().mode).toBe("idle");
    expect(mock.close).toHaveBeenCalledTimes(1);
    expect(events.length).toBeGreaterThan(5);
  });
});
