import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ear, Play, RotateCcw, TriangleAlert, X } from "lucide-react";
import { Button, Card, ProgressBar, RangeSlider, Switch } from "./ui";
import { MiniCurve } from "./EqGraph";
import { createDefaultBands } from "../lib/peq";
import {
  MAX_BOOST_DB,
  createStaircase,
  emptyThresholds,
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

/** The stored Personal Tuning result for one device, persisted in localStorage. */
export function usePersonalTuning(deviceId: string) {
  const key = tuningStorageKey(deviceId);
  const [state, setState] = useState(() => ({ key, value: parseStoredTuning(readStore(key)) }));
  const value = state.key === key ? state.value : parseStoredTuning(readStore(key));
  useEffect(() => {
    setState((s) => (s.key === key ? s : { key, value: parseStoredTuning(readStore(key)) }));
  }, [key]);
  const update = useCallback(
    (next: StoredTuning) => {
      setState({ key, value: next });
      writeStore(key, JSON.stringify(next));
    },
    [key],
  );
  return [value, update] as const;
}

const TRACKS = tuningTracks();
const SAMPLE_LEVEL_DB = -25;

type Phase = "idle" | "volume" | "test";

export function PersonalTuningCard({
  tuning,
  onChange,
  canTest,
}: {
  tuning: StoredTuning | null;
  onChange: (next: StoredTuning) => void;
  /** Earbuds are connected, so the result can be stored for them. */
  canTest: boolean;
}) {
  const { t } = useI18n();
  const supported = useMemo(() => audioSupported(), []);
  const player = useRef<TonePlayer | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [trackIndex, setTrackIndex] = useState(0);
  const [stair, setStair] = useState<Staircase>(() => createStaircase());
  const [thr, setThr] = useState<TuningThresholds>(emptyThresholds);
  const [toneOn, setToneOn] = useState(false);
  const toneTimer = useRef<number | null>(null);

  const getPlayer = () => (player.current ??= new TonePlayer());

  useEffect(
    () => () => {
      if (toneTimer.current !== null) window.clearTimeout(toneTimer.current);
      player.current?.dispose();
    },
    [],
  );

  const track = TRACKS[trackIndex];

  const playTrial = useCallback(() => {
    if (!track) return;
    const p = player.current ?? (player.current = new TonePlayer());
    const secs = p.play(track.freq, stair.level, track.ear === "left" ? -1 : 1);
    setToneOn(true);
    if (toneTimer.current !== null) window.clearTimeout(toneTimer.current);
    toneTimer.current = window.setTimeout(() => setToneOn(false), secs * 1000);
  }, [track, stair.level]);

  // Each new presentation plays automatically after a short, slightly random pause so
  // the timing does not give the answer away.
  useEffect(() => {
    if (phase !== "test") return;
    const id = window.setTimeout(playTrial, 450 + Math.random() * 500);
    return () => window.clearTimeout(id);
  }, [phase, trackIndex, stair.trials]);

  const finish = (final: TuningThresholds) => {
    player.current?.stop();
    setPhase("idle");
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
    if (!track) return;
    player.current?.stop();
    setToneOn(false);
    const next = stepStaircase(stair, heard);
    if (!next.done) {
      setStair(next);
      return;
    }
    const nextThr = recordThreshold(thr, track, next.threshold ?? next.level);
    setThr(nextThr);
    if (trackIndex + 1 >= TRACKS.length) {
      finish(nextThr);
      return;
    }
    setTrackIndex(trackIndex + 1);
    setStair(createStaircase());
  };

  const begin = () => {
    setThr(emptyThresholds());
    setTrackIndex(0);
    setStair(createStaircase());
    setPhase("test");
  };

  const cancel = () => {
    player.current?.stop();
    setToneOn(false);
    setPhase("idle");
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
            <Button variant="primary" size="lg" onClick={() => answer(true)}>
              {t("tuning.heard")}
            </Button>
            <Button size="lg" onClick={() => answer(false)}>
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
