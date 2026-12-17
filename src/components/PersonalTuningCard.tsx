import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ear, Play, RotateCcw, TriangleAlert, X } from "lucide-react";
import { Button, Card, ProgressBar, RangeSlider, Switch } from "./ui";
import { MiniCurve } from "./EqGraph";
import { createDefaultBands } from "../lib/peq";
import {
  MAX_BOOST_DB,
  createStaircase,
  emptyThresholds,
  hasUsableMeasurements,
  parseStoredTuning,
  recordThreshold,
  stepStaircase,
  thresholdsToCurve,
  tuningStorageKey,
  tuningTracks,
  type Staircase,
  type StoredTuning,
  type TuningThresholds,
} from "../lib/personalTuning";
import { TonePlayer, audioSupported } from "../lib/listeningAudio";
import { cx, formatDb, formatHz, readStore, writeStore } from "../util";
import { useI18n } from "../i18n";

/**
 * The Personal Tuning result for the connected earbuds. With a stable device id it is
 * persisted in localStorage; without one (`deviceId` null) it lives for `scope` only.
 */
/**
 * Session-only result for a pair without a stable id. Lives above the EQ tab's
 * lifecycle so a tab change keeps it; replaced as soon as the connection changes.
 */
let sessionTuning: { scope: string; value: StoredTuning } | null = null;

export function usePersonalTuning(deviceId: string | null, scope: string) {
  const key = deviceId ? tuningStorageKey(deviceId) : null;
  const id = key ?? `session:${scope}`;
  const load = useCallback(
    () =>
      key
        ? parseStoredTuning(readStore(key))
        : sessionTuning?.scope === scope
          ? sessionTuning.value
          : null,
    [key, scope],
  );
  const [state, setState] = useState(() => ({ id, value: load() }));
  const value = state.id === id ? state.value : load();
  useEffect(() => {
    setState((s) => (s.id === id ? s : { id, value: load() }));
  }, [id, load]);
  const update = useCallback(
    (next: StoredTuning) => {
      setState({ id, value: next });
      if (key) writeStore(key, JSON.stringify(next));
      else sessionTuning = { scope, value: next };
    },
    [id, key, scope],
  );
  return [value, update, key !== null] as const;
}

const TRACKS = tuningTracks();
const SAMPLE_LEVEL_DB = -25;
/** The answer buttons unlock once the first pulse of a tone has played. */
const ANSWER_UNLOCK_MS = 400;

type Phase = "idle" | "volume" | "test";

export function PersonalTuningCard({
  tuning,
  onChange,
  canTest,
  persisted,
  scope,
}: {
  tuning: StoredTuning | null;
  onChange: (next: StoredTuning) => void;
  /** Earbuds are connected. */
  canTest: boolean;
  /** The result is saved for this pair (false: session only). */
  persisted: boolean;
  /** Changes when the device session changes; a running test is cancelled then. */
  scope: string;
}) {
  const { t } = useI18n();
  const supported = useMemo(() => audioSupported(), []);
  const player = useRef<TonePlayer | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [trackIndex, setTrackIndex] = useState(0);
  const [stair, setStair] = useState<Staircase>(() => createStaircase());
  const [thr, setThr] = useState<TuningThresholds>(emptyThresholds);
  const [toneOn, setToneOn] = useState(false);
  /** The current presentation has actually played, so an answer refers to a real tone. */
  const [presented, setPresented] = useState(false);
  const [noResult, setNoResult] = useState(false);
  const timers = useRef(new Set<number>());

  const getPlayer = () => (player.current ??= new TonePlayer());

  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, ms);
    timers.current.add(id);
  };
  const clearTimers = () => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current.clear();
  };

  /** Stop sound and timers and invalidate the current presentation. */
  const halt = () => {
    clearTimers();
    player.current?.stop();
    setToneOn(false);
    setPresented(false);
  };

  useEffect(
    () => () => {
      timers.current.forEach((id) => window.clearTimeout(id));
      player.current?.dispose();
    },
    [],
  );

  const cancel = () => {
    halt();
    setPhase("idle");
  };

  // A different (or no) device mid-test: abandon the test.
  const scopeRef = useRef(scope);
  useEffect(() => {
    if (scopeRef.current === scope && canTest) return;
    scopeRef.current = scope;
    if (phase !== "idle") cancel();
  }, [scope, canTest]);

  const track = TRACKS[trackIndex];

  const playTrial = () => {
    if (!track) return;
    halt();
    const secs = getPlayer().play(track.freq, stair.level, track.ear === "left" ? -1 : 1);
    setToneOn(true);
    later(() => setPresented(true), ANSWER_UNLOCK_MS);
    later(() => setToneOn(false), secs * 1000);
  };

  // Each new presentation plays automatically after a short, slightly random pause so
  // the timing does not give the answer away.
  useEffect(() => {
    if (phase !== "test") return;
    halt();
    later(playTrial, 450 + Math.random() * 500);
  }, [phase, trackIndex, stair.trials]);

  const finish = (final: TuningThresholds) => {
    halt();
    setPhase("idle");
    // Nothing heard at all: keep any earlier result rather than saving a flat guess.
    if (!hasUsableMeasurements(final)) {
      setNoResult(true);
      return;
    }
    onChange({
      v: 1,
      measuredAt: Date.now(),
      thresholds: final,
      curve: thresholdsToCurve(final),
      enabled: true,
      amount: tuning?.amount ?? 1,
    });
  };

  const answer = (heard: boolean) => {
    if (!track || !presented) return;
    halt();
    const next = stepStaircase(stair, heard);
    if (!next.done) {
      setStair(next);
      return;
    }
    const nextThr = recordThreshold(thr, track, next.threshold);
    setThr(nextThr);
    if (trackIndex + 1 >= TRACKS.length) {
      finish(nextThr);
      return;
    }
    setTrackIndex(trackIndex + 1);
    setStair(createStaircase());
  };

  const begin = () => {
    halt();
    setNoResult(false);
    setThr(emptyThresholds());
    setTrackIndex(0);
    setStair(createStaircase());
    setPhase("test");
  };

  const amount = tuning?.amount ?? 1;
  const scaledBands = useMemo(
    () => createDefaultBands((tuning?.curve ?? []).map((g) => g * amount)),
    [tuning, amount],
  );
  const peak = tuning ? Math.max(0, ...tuning.curve) * amount : 0;


  return (
    <Card
      icon={Ear}
      eyebrow={t("tuning.eyebrow")}
      title={t("tuning.title")}
      actions={
        tuning && phase === "idle" ? (
          <span className={cx("badge", tuning.enabled ? "badge-ok" : "")}>
            {tuning.enabled ? t("tuning.layerOn") : t("tuning.layerOff")}
          </span>
        ) : undefined
      }
    >
      {!supported && (
        <div className="notice notice-warn mb-4">
          <span>{t("tuning.noAudio")}</span>
        </div>
      )}
      {phase === "idle" && noResult && (
        <div className="notice notice-warn mb-4" role="status">
          <span>{t("tuning.noResult")}</span>
        </div>
      )}
      {canTest && !persisted && (
        <div className="notice notice-info mb-4" role="status">
          <span>{t("tuning.sessionOnly")}</span>
        </div>
      )}

      {phase === "idle" && !tuning && (
        <>
          <p className="text-[13.5px] leading-relaxed text-ink-2">{t("tuning.intro")}</p>
          {!canTest && <p className="mt-2 text-[12.5px] text-ink-3">{t("tuning.connectFirst")}</p>}
          <Button
            variant="primary"
            icon={Play}
            className="btn-wrap mt-4 w-full"
            disabled={!supported || !canTest}
            onClick={() => setPhase("volume")}
          >
            {t("tuning.start")}
          </Button>
        </>
      )}

      {phase === "idle" && tuning && (
        <>
          <div className="well flex items-center gap-4 px-4 py-3">
            <MiniCurve bands={scaledBands} width={150} height={44} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">
                {t("tuning.summary", { val: formatDb(peak) })}
              </div>
              <div className="mt-0.5 font-mono text-[11.5px] text-ink-3">
                {tuning.curve.map((g) => formatDb(g * amount)).join(" ")}
              </div>
              <div className="mt-0.5 text-[11.5px] text-ink-3">
                {t("tuning.measured", { date: new Date(tuning.measuredAt).toLocaleDateString() })}
              </div>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-3.5">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium">{t("tuning.applyLayer")}</div>
              <div className="text-[12.5px] text-ink-3">{t("tuning.applyLayerDesc")}</div>
            </div>
            <Switch
              label={t("tuning.applyLayer")}
              checked={tuning.enabled}
              onChange={(enabled) => onChange({ ...tuning, enabled })}
            />
          </div>
          <div className="mt-4 flex items-center gap-3">
            <span className="w-16 flex-none text-[12.5px] text-ink-3">{t("tuning.amount")}</span>
            <RangeSlider
              label={t("tuning.amount")}
              min={0}
              max={100}
              step={5}
              value={Math.round(amount * 100)}
              disabled={!tuning.enabled}
              onChange={(v) => onChange({ ...tuning, amount: v / 100 })}
            />
            <span className="w-11 text-right font-mono text-[12.5px] tabular-nums">
              {Math.round(amount * 100)}%
            </span>
          </div>
          <Button
            icon={RotateCcw}
            className="btn-wrap mt-4 w-full"
            disabled={!supported || !canTest}
            onClick={() => setPhase("volume")}
          >
            {t("tuning.retake")}
          </Button>
        </>
      )}

      {phase === "volume" && (
        <>
          <div className="notice notice-warn" role="status">
            <TriangleAlert size={17} className="mt-0.5 flex-none" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{t("tuning.volumeTitle")}</div>
              <p className="mt-0.5 text-[12.5px]">{t("tuning.volumeBody")}</p>
            </div>
          </div>
          <p className="mt-3 text-[12.5px] text-ink-3">{t("tuning.howItWorks")}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              icon={Play}
              onClick={() => getPlayer().play(1000, SAMPLE_LEVEL_DB, 0)}
            >
              {t("tuning.sampleTone")}
            </Button>
            <Button variant="primary" className="flex-1" onClick={begin}>
              {t("tuning.volumeReady")}
            </Button>
            <Button variant="ghost" icon={X} onClick={cancel}>
              {t("common.cancel")}
            </Button>
          </div>
        </>
      )}

      {phase === "test" && track && (
        <>
          <div className="mb-2 flex items-center justify-between gap-2 text-[12.5px] text-ink-3">
            <span>{t("tuning.progress", { n: trackIndex + 1, total: TRACKS.length })}</span>
            <span className={cx("badge", toneOn ? "badge-ok" : "")}>
              {toneOn && <span className="dot dot-live" />}
              {toneOn ? t("tuning.playing") : t("tuning.listening")}
            </span>
          </div>
          <ProgressBar percent={(trackIndex / TRACKS.length) * 100} />
          <div className="well mt-4 flex flex-col items-center gap-1 px-4 py-5 text-center">
            <div className="eyebrow">
              {track.ear === "left" ? t("tuning.leftEar") : t("tuning.rightEar")}
            </div>
            <div className="font-mono text-[22px] font-semibold tabular-nums">{formatHz(track.freq)}Hz</div>
            <p className="text-[12.5px] text-ink-3">{t("tuning.question")}</p>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button variant="primary" size="lg" disabled={!presented} onClick={() => answer(true)}>
              {t("tuning.heard")}
            </Button>
            <Button size="lg" disabled={!presented} onClick={() => answer(false)}>
              {t("tuning.notHeard")}
            </Button>
          </div>
          <div className="mt-3 flex justify-between gap-2">
            <Button size="sm" variant="ghost" icon={Play} onClick={playTrial}>
              {t("tuning.playAgain")}
            </Button>
            <Button size="sm" variant="ghost" icon={X} onClick={cancel}>
              {t("common.cancel")}
            </Button>
          </div>
        </>
      )}

      <p className="mt-4 text-[11.5px] leading-snug text-ink-3">
        {t("tuning.disclaimer", { max: MAX_BOOST_DB })}
      </p>
    </Card>
  );
}
