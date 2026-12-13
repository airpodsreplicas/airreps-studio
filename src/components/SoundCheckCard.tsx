import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  Activity,
  AudioWaveform,
  Coffee,
  Headphones,
  Music,
  Play,
  Radio,
  Square,
  Volume2,
  VolumeX,
  Waves,
  Wind,
} from "lucide-react";
import {
  AudioBench,
  DEFAULT_SWEEP_DURATION_SEC,
  DISCRETE_TEST_FREQS,
  NOISE_PROFILES,
  SWEEP_MAX_HZ,
  SWEEP_MIN_HZ,
  hzToSweepProgress,
  type BenchSnapshot,
  type NoiseProfile,
  type StereoChannel,
} from "../lib/audioBench";
import type { EqBand } from "../lib/peq";
import { cx, formatHz } from "../util";
import { Button, Card, RangeSlider, Switch } from "./ui";

const SWEEP_TICKS = [20, 50, 100, 250, 1000, 4000, 10000, 20000] as const;
const SPECTRUM_BARS = 28;

const NOISE_ICON: Record<NoiseProfile, typeof Wind> = {
  cabin: Wind,
  cafe: Coffee,
  white: Radio,
};

function formatLiveHz(hz: number): string {
  if (hz >= 1000) {
    const khz = hz / 1000;
    return `${khz >= 10 ? khz.toFixed(1) : khz.toFixed(2)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

function modeBadgeText(snap: BenchSnapshot): string {
  switch (snap.mode) {
    case "chime":
      if (snap.chimeSequenceActive) return "Stereo L → C → R";
      return `Chime · ${snap.chimeChannel === "left" ? "Left" : snap.chimeChannel === "right" ? "Right" : "Center"}`;
    case "noise": {
      const spec = NOISE_PROFILES.find((p) => p.id === snap.noiseProfile);
      return spec ? spec.label : "Noise";
    }
    case "sweep":
      return `Sweep · ${formatLiveHz(snap.sweepHz)}`;
    case "tone":
      return snap.toneHz ? `Tone · ${formatLiveHz(snap.toneHz)}` : "Test tone";
    case "reference":
      return "Reference loop";
    default:
      return "Ready";
  }
}

export interface SoundCheckCardProps {
  /** Current 10-band EQ curve from Studio for optional browser-side preview. */
  bands?: EqBand[];
  /** Whether earbuds are connected over BLE (disables browser EQ preview by default to avoid double-EQ). */
  connected?: boolean;
}

export function SoundCheckCard({ bands, connected = false }: SoundCheckCardProps) {
  const gradId = useId();
  const benchRef = useRef<AudioBench | null>(null);
  if (!benchRef.current) {
    benchRef.current = new AudioBench({ browserEqEnabled: !connected });
  }
  const bench = benchRef.current;

  const [snap, setSnap] = useState<BenchSnapshot>(() => bench.getSnapshot());
  const muted = snap.volume === 0;
  const [spectrum, setSpectrum] = useState<number[]>(() => new Array(SPECTRUM_BARS).fill(0));
  const prevConnectedRef = useRef(connected);

  // Subscribe to bench state and dispose cleanly on unmount / tab switch.
  useEffect(() => {
    const unsub = bench.subscribe(setSnap);
    const onPageHide = () => bench.stop();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      unsub();
      bench.dispose();
    };
  }, [bench]);

  // Keep browser EQ filter chain synced with Studio's 10-band curve.
  useEffect(() => {
    if (bands) bench.setEqBands(bands);
  }, [bench, bands]);

  // Avoid double-EQ automatically when earbuds connect.
  useEffect(() => {
    if (!prevConnectedRef.current && connected) {
      bench.setBrowserEqEnabled(false);
    }
    prevConnectedRef.current = connected;
  }, [bench, connected]);

  // Animate live mini spectrum meter only while audio is actively playing.
  const active = snap.mode !== "idle";
  useEffect(() => {
    if (!active) {
      setSpectrum(new Array(SPECTRUM_BARS).fill(0));
      return;
    }
    let raf = 0;
    const loop = () => {
      setSpectrum(bench.readSpectrumLevels(SPECTRUM_BARS));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active, bench]);

  const handleSweepBarClick = (e: MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const p = Math.max(0, Math.min(0.98, (e.clientX - rect.left) / rect.width));
    bench.startSweep(DEFAULT_SWEEP_DURATION_SEC, p);
  };

  // Beat pulse indicators for the reference loop (Bass / Mids / Air)
  const bassPulse = snap.mode === "reference" && (snap.referenceStep % 8 === 0 || snap.referenceStep % 8 === 3);
  const midPulse = snap.mode === "reference" && snap.referenceStep % 8 === 0;
  const airPulse = snap.mode === "reference" && snap.referenceStep % 2 === 0;

  const sweepPct = useMemo(() => {
    if (snap.mode === "sweep") return Math.max(0, Math.min(1, snap.sweepProgress));
    if (snap.mode === "tone" && snap.toneHz) return hzToSweepProgress(snap.toneHz);
    return hzToSweepProgress(snap.sweepHz);
  }, [snap.mode, snap.sweepProgress, snap.toneHz, snap.sweepHz]);

  const displayHz =
    snap.mode === "tone" && snap.toneHz
      ? snap.toneHz
      : snap.mode === "sweep"
        ? snap.sweepHz
        : SWEEP_MIN_HZ;

  const stereoButtons: ReadonlyArray<{ id: StereoChannel; code: string; label: string }> = [
    { id: "left", code: "L", label: "Left" },
    { id: "center", code: "L+R", label: "Center" },
    { id: "right", code: "R", label: "Right" },
  ];

  return (
    <Card
      icon={AudioWaveform}
      eyebrow="Acoustic Sound Check · Web Audio Studio"
      title="Audition & Driver Lab"
      actions={
        <div className="flex items-center gap-2">
          <span className={cx("badge", active ? "badge-ok" : "")}>
            {active && <span className="dot dot-live" />}
            {modeBadgeText(snap)}
          </span>
          {active && (
            <Button size="sm" variant="danger" icon={Square} onClick={() => bench.stop()}>
              Stop
            </Button>
          )}
        </div>
      }
    >
      {!snap.supported && (
        <div className="notice notice-warn mb-4">
          <span>Web Audio API is unavailable in this browser.</span>
        </div>
      )}

      {/* Top master safety volume + live spectrum bar */}
      <div className="well mb-4 flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            className="icon-btn flex-none"
            onClick={() => bench.toggleMute()}
            aria-label={muted ? "Unmute sound check" : "Mute sound check"}
            title={muted ? "Unmute" : "Mute"}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="eyebrow">Output level · safe limiter on</span>
              <span className="font-mono text-[11.5px] tabular-nums text-ink-2">
                {Math.round(snap.volume * 100)}%
              </span>
            </div>
            <RangeSlider
              label="Sound check output volume"
              min={0}
              max={100}
              step={1}
              value={Math.round(snap.volume * 100)}
              onChange={(pct) => bench.setVolume(pct / 100)}
            />
          </div>
        </div>

        {/* Subtle real-time studio level meter */}
        <div
          className="flex h-9 w-full items-end gap-[3px] rounded-lg border border-line bg-canvas/80 px-2.5 py-1.5 sm:w-[196px] sm:flex-none"
          aria-hidden
        >
          {spectrum.map((lvl, idx) => {
            const pct = active ? Math.max(10, Math.round(lvl * 100)) : 8;
            const ratio = idx / Math.max(1, SPECTRUM_BARS - 1);
            return (
              <span
                key={idx}
                className="flex-1 rounded-full transition-[height,opacity] duration-75"
                style={{
                  height: `${pct}%`,
                  opacity: active ? 0.45 + lvl * 0.55 : 0.18,
                  backgroundColor: ratio < 0.5 ? "var(--color-teal)" : "var(--color-coral)",
                }}
              />
            );
          })}
        </div>
      </div>

      {/* Main 2x2 Acoustic Lab Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 1. Left / Center / Right Stereo & Balance Check */}
        <div className="well flex flex-col justify-between gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Headphones size={14} className="text-teal" />
              <span className="eyebrow">Stereo & Balance Check</span>
            </div>
            <Button
              size="sm"
              variant={snap.chimeSequenceActive ? "teal" : "ghost"}
              icon={Play}
              disabled={!snap.supported}
              onClick={() =>
                snap.chimeSequenceActive ? bench.stop() : bench.playStereoSequence()
              }
            >
              {snap.chimeSequenceActive ? "Playing…" : "L → C → R"}
            </Button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {stereoButtons.map((item) => {
              const isPlaying = snap.mode === "chime" && snap.chimeChannel === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!snap.supported}
                  aria-pressed={isPlaying}
                  onClick={() => bench.playStereoChime(item.id)}
                  className={cx(
                    "flex flex-col items-center justify-center gap-1.5 rounded-xl border px-3 py-3 transition-all cursor-pointer",
                    isPlaying
                      ? "border-coral/60 bg-coral/15 text-ink shadow-[0_0_0_1px_rgba(236,100,93,0.2)]"
                      : "border-line-strong bg-raised/70 text-ink-2 hover:border-white/20 hover:bg-raised hover:text-ink",
                  )}
                >
                  <span
                    className={cx(
                      "grid h-7 min-w-[34px] place-items-center rounded-lg px-2 font-mono text-[12px] font-semibold",
                      isPlaying ? "bg-coral text-white" : "bg-well text-ink-2",
                    )}
                  >
                    {isPlaying ? (
                      <span className="eq-bars" aria-hidden>
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      item.code
                    )}
                  </span>
                  <span className="text-[12.5px] font-medium">{item.label}</span>
                </button>
              );
            })}
          </div>

          <p className="text-[12px] leading-snug text-ink-3">
            Plays an identical studio chime hard-panned to verify L/R orientation, driver loudness
            match, and stereo center focus.
          </p>
        </div>

        {/* 2. Live EQ Audition Reference Loop */}
        <div className="well flex flex-col justify-between gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Music size={14} className="text-coral" />
              <span className="eyebrow">Live EQ Reference Loop</span>
            </div>
            <span
              className={cx(
                "badge",
                snap.browserEqEnabled ? "badge-teal" : connected ? "badge-ok" : "",
              )}
            >
              {snap.browserEqEnabled
                ? "Browser EQ active"
                : connected
                  ? "Earbud DSP path"
                  : "Flat reference"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant={snap.referencePlaying ? "danger" : "primary"}
              icon={snap.referencePlaying ? Square : Play}
              disabled={!snap.supported}
              onClick={() => bench.toggleReferenceLoop()}
              className="min-w-[152px] flex-1"
            >
              {snap.referencePlaying ? "Stop Loop" : "Play Reference Loop"}
            </Button>
            <div className="flex items-center gap-1.5" aria-hidden>
              <span
                className={cx(
                  "chip !h-7 !text-[11px] transition-colors",
                  bassPulse && "!border-teal/50 !text-teal",
                )}
              >
                Bass
              </span>
              <span
                className={cx(
                  "chip !h-7 !text-[11px] transition-colors",
                  midPulse && "!border-white/30 !text-ink",
                )}
              >
                Mids
              </span>
              <span
                className={cx(
                  "chip !h-7 !text-[11px] transition-colors",
                  airPulse && "!border-coral/50 !text-coral",
                )}
              >
                Air
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas/60 px-3 py-2">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-ink">
                Preview EQ curve in browser
              </div>
              <div className="text-[11.5px] text-ink-3">
                {connected
                  ? "Off by default while connected so hardware Live EQ isn't applied twice."
                  : "Applies the 10-band curve above in real time — even before connecting earbuds."}
              </div>
            </div>
            <Switch
              label="Preview EQ curve in browser"
              checked={snap.browserEqEnabled}
              onChange={(next) => bench.setBrowserEqEnabled(next)}
            />
          </div>
        </div>

        {/* 3. ANC & Seal Isolation Noise Generator */}
        <div className="well flex flex-col justify-between gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Waves size={14} className="text-teal" />
              <span className="eyebrow">ANC & Seal Isolation Noise</span>
            </div>
            {snap.mode === "noise" && (
              <span className="badge badge-teal">Smooth loop</span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {NOISE_PROFILES.map((profile) => {
              const Icon = NOISE_ICON[profile.id];
              const isPlaying = snap.mode === "noise" && snap.noiseProfile === profile.id;
              return (
                <button
                  key={profile.id}
                  type="button"
                  disabled={!snap.supported}
                  aria-pressed={isPlaying}
                  onClick={() => bench.toggleNoise(profile.id)}
                  title={profile.detail}
                  className={cx(
                    "flex flex-col items-start gap-1.5 rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer",
                    isPlaying
                      ? "border-teal/60 bg-teal/14 text-ink"
                      : "border-line-strong bg-raised/70 text-ink-2 hover:border-white/20 hover:bg-raised hover:text-ink",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span
                      className={cx(
                        "grid size-7 place-items-center rounded-lg",
                        isPlaying ? "bg-teal text-[#0e191d]" : "bg-well text-ink-2",
                      )}
                    >
                      {isPlaying ? (
                        <span className="eq-bars" aria-hidden>
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : (
                        <Icon size={14} />
                      )}
                    </span>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-ink-3">
                      {profile.tag}
                    </span>
                  </div>
                  <div className="text-[13px] font-medium leading-tight">{profile.label}</div>
                  <div className="line-clamp-2 text-[11px] leading-snug text-ink-3">
                    {profile.detail}
                  </div>
                </button>
              );
            })}
          </div>

          <p className="text-[12px] leading-snug text-ink-3">
            Play noise through room speakers or earbuds to compare ANC, Transparency, Adaptive
            mode, and ear-tip seal.
          </p>
        </div>

        {/* 4. 20 Hz -> 20 kHz Driver Sweep + Sub-Bass & Discrete Checks */}
        <div className="well flex flex-col justify-between gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity size={14} className="text-coral" />
              <span className="eyebrow">20 Hz → 20 kHz Driver Sweep</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[13px] font-semibold tabular-nums text-ink">
                {snap.mode === "sweep" || snap.mode === "tone"
                  ? formatLiveHz(displayHz)
                  : "20 Hz – 20 kHz"}
              </span>
              <Button
                size="sm"
                variant={snap.mode === "sweep" ? "danger" : "teal"}
                icon={snap.mode === "sweep" ? Square : Play}
                disabled={!snap.supported}
                onClick={() =>
                  snap.mode === "sweep"
                    ? bench.stop()
                    : bench.startSweep(DEFAULT_SWEEP_DURATION_SEC)
                }
              >
                {snap.mode === "sweep" ? "Stop" : "Sweep"}
              </Button>
            </div>
          </div>

          {/* Interactive Logarithmic SVG Frequency Progress Bar */}
          <div className="rounded-xl border border-line bg-canvas/80 px-3 pt-2.5 pb-2">
            <svg
              viewBox="0 0 400 44"
              className="block h-[44px] w-full cursor-pointer select-none"
              role="slider"
              aria-label="Logarithmic frequency sweep position"
              aria-valuemin={SWEEP_MIN_HZ}
              aria-valuemax={SWEEP_MAX_HZ}
              aria-valuenow={Math.round(displayHz)}
              onClick={handleSweepBarClick}
            >
              <defs>
                <linearGradient id={gradId} x1="0" x2="1" y1="0" y2="0">
                  <stop offset="0%" stopColor="#5ca9be" />
                  <stop offset="100%" stopColor="#ec645d" />
                </linearGradient>
              </defs>

              {/* Track */}
              <rect x={0} y={10} width={400} height={8} rx={4} fill="rgba(255,255,255,0.07)" />

              {/* Filled progress */}
              <rect
                x={0}
                y={10}
                width={Math.max(0, Math.min(400, sweepPct * 400))}
                height={8}
                rx={4}
                fill={`url(#${gradId})`}
                opacity={snap.mode === "sweep" || snap.mode === "tone" ? 1 : 0.35}
              />

              {/* Playhead marker */}
              {(snap.mode === "sweep" || snap.mode === "tone") && (
                <g transform={`translate(${Math.max(5, Math.min(395, sweepPct * 400))}, 14)`}>
                  <circle r={7} fill="#ec645d" opacity={0.25} />
                  <circle r={4} fill="#f3f2ef" stroke="#ec645d" strokeWidth={1.75} />
                </g>
              )}

              {/* Log scale ticks */}
              {SWEEP_TICKS.map((hz) => {
                const x = hzToSweepProgress(hz) * 400;
                const anchor = hz === SWEEP_MIN_HZ ? "start" : hz === SWEEP_MAX_HZ ? "end" : "middle";
                return (
                  <g key={hz}>
                    <line
                      x1={x}
                      x2={x}
                      y1={22}
                      y2={26}
                      stroke="rgba(255,255,255,0.16)"
                      strokeWidth={1}
                    />
                    <text
                      x={x}
                      y={39}
                      textAnchor={anchor}
                      className="fill-ink-3 font-mono text-[9.5px]"
                    >
                      {formatHz(hz)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Discrete quick frequency checks */}
          <div className="flex flex-wrap gap-1.5">
            {DISCRETE_TEST_FREQS.map((preset) => {
              const isPlaying = snap.mode === "tone" && snap.toneHz === preset.hz;
              return (
                <button
                  key={preset.hz}
                  type="button"
                  disabled={!snap.supported}
                  aria-pressed={isPlaying}
                  title={preset.detail}
                  onClick={() => bench.toggleDiscreteTone(preset.hz)}
                  className="chime-pill !h-[30px]"
                >
                  <span className="chime-pill-icon">
                    {isPlaying ? (
                      <span className="eq-bars" aria-hidden>
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      <Play size={10} />
                    )}
                  </span>
                  <span className="font-mono text-[11.5px]">{preset.label}</span>
                  <span className="text-[11px] text-ink-3">{preset.tag}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}
