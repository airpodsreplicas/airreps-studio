import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Ear,
  Gauge,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  Wind,
} from "lucide-react";
import { errorMessage, useSession, type YfySession } from "../session";
import {
  A2DP_LATENCY_BOUNDS,
  ANC_GAIN_BOUNDS,
  CHIME_VOLUME_MAX_LEVEL,
  STOCK_A2DP_LATENCY,
  readA2dpLatency,
  readAncRuntimeGain,
  readChimeVolume,
  readEnvironmentDetection,
  runEarTipFitTest,
  setAncRuntimeGain,
  setChimeVolume,
  writeA2dpLatency,
  type EarTipFitResult,
  type EnvironmentDetectionResult,
} from "../lib/dspControls";
import { Button, Card, RangeSlider } from "./ui";
import { cx } from "../util";
import { useI18n } from "../i18n";

export function ProDspControls({ session }: { session: YfySession }) {
  const { toast } = useSession();
  const { t } = useI18n();

  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);

  // 1. ANC & Transparency Gain
  const [ancGainDb, setAncGainDb] = useState(0);
  const [ptGainDb, setPtGainDb] = useState(0);
  const [savingGain, setSavingGain] = useState(false);

  // 2. A2DP Latency (5 ms steps)
  const [normalMs, setNormalMs] = useState<number>(STOCK_A2DP_LATENCY.normalMs);
  const [gameMs, setGameMs] = useState<number>(STOCK_A2DP_LATENCY.gameMs);
  const [savingLatency, setSavingLatency] = useState(false);
  const [latencySupported, setLatencySupported] = useState(true);

  // 3. Global Chime Volume
  const [chimeLevel, setChimeLevel] = useState(13);
  const [savingChime, setSavingChime] = useState(false);
  const [chimeSupported, setChimeSupported] = useState(true);

  // 4. Ear Tip Fit Test & Ambient/Wind Telemetry
  const [fitRunning, setFitRunning] = useState(false);
  // The 0x0E13 leakage command is unverified on AB1571AM: a community trace
  // saw it drop the link. Require an explicit second confirmation per session.
  const [fitArmed, setFitArmed] = useState(false);
  const [fitResult, setFitResult] = useState<EarTipFitResult | null>(null);
  const [envReading, setEnvReading] = useState(false);
  const [envResult, setEnvResult] = useState<EnvironmentDetectionResult | null>(
    null,
  );
  const fitAbortRef = useRef<AbortController | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [gainRes, latRes, chimeRes] = await Promise.allSettled([
        readAncRuntimeGain(session.race),
        readA2dpLatency(session.race),
        readChimeVolume(session.race),
      ]);
      if (gainRes.status === "fulfilled") {
        setAncGainDb(gainRes.value.ancGainDb);
        setPtGainDb(gainRes.value.passthruGainDb);
      }
      if (latRes.status === "fulfilled") {
        setNormalMs(latRes.value.normalMs);
        setGameMs(latRes.value.gameMs);
        setLatencySupported(true);
      } else {
        setLatencySupported(false);
      }
      if (chimeRes.status === "fulfilled") {
        setChimeLevel(chimeRes.value.level);
        setChimeSupported(true);
      } else {
        setChimeSupported(false);
      }
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [session.race]);

  useEffect(() => {
    setLoaded(false);
    setFitResult(null);
    setEnvResult(null);
    void loadAll();
    return () => {
      fitAbortRef.current?.abort();
    };
  }, [session.id, loadAll]);

  const applyGain = async (nextAnc: number, nextPt: number) => {
    setSavingGain(true);
    try {
      const res = await setAncRuntimeGain(session.race, session.info.peer, {
        ancGainDb: nextAnc,
        passthruGainDb: nextPt,
        persist: true,
      });
      setAncGainDb(res.ancGainDb);
      setPtGainDb(res.passthruGainDb);
      toast({
        tone: "success",
        title: t("dsp.gainSaved"),
        body: `ANC ${res.ancGainDb >= 0 ? "+" : ""}${res.ancGainDb.toFixed(1)} dB · ${t("controls.transparency")} ${res.passthruGainDb >= 0 ? "+" : ""}${res.passthruGainDb.toFixed(1)} dB`,
      });
    } catch (e) {
      toast({
        tone: "error",
        title: t("dsp.gainFailed"),
        body: errorMessage(e),
      });
    } finally {
      setSavingGain(false);
    }
  };

  const applyLatency = async (nextNormal: number, nextGame: number) => {
    setSavingLatency(true);
    try {
      const gameExtMs = Math.min(
        A2DP_LATENCY_BOUNDS.gameExtMaxMs,
        Math.max(nextGame, nextGame + 20),
      );
      const res = await writeA2dpLatency(session.race, session.info.peer, {
        normalMs: nextNormal,
        normalExtMs: nextNormal,
        gameMs: nextGame,
        gameExtMs,
      });
      setNormalMs(res.normalMs);
      setGameMs(res.gameMs);
      toast({
        tone: "success",
        title: t("dsp.latencySaved"),
        body: t("dsp.latencySavedBody", {
          normal: res.normalMs,
          game: res.gameMs,
        }),
      });
    } catch (e) {
      toast({
        tone: "error",
        title: t("dsp.latencyFailed"),
        body: errorMessage(e),
      });
    } finally {
      setSavingLatency(false);
    }
  };

  const applyChimeVol = async (lvl: number) => {
    setSavingChime(true);
    try {
      const res = await setChimeVolume(session.race, session.info.peer, lvl);
      setChimeLevel(res.level);
      toast({
        tone: "success",
        title: t("dsp.chimeSaved"),
        body: t("dsp.chimeSavedBody", {
          level: res.level,
          max: CHIME_VOLUME_MAX_LEVEL,
        }),
      });
    } catch (e) {
      toast({
        tone: "error",
        title: t("dsp.chimeFailed"),
        body: errorMessage(e),
      });
    } finally {
      setSavingChime(false);
    }
  };

  const handleFitTest = async () => {
    if (fitRunning) {
      fitAbortRef.current?.abort();
      return;
    }
    const ctrl = new AbortController();
    fitAbortRef.current = ctrl;
    setFitRunning(true);
    setFitResult(null);
    try {
      const res = await runEarTipFitTest(session.race, {
        signal: ctrl.signal,
        timeoutMs: 12000,
      });
      setFitResult(res);
      const statusText = (st: "good" | "adjust" | "unknown") =>
        st === "good"
          ? t("dsp.goodSeal")
          : st === "adjust"
            ? t("dsp.adjustFit")
            : t("dsp.notDetected");
      toast({
        tone:
          res.left === "good" && res.right === "good" ? "success" : "info",
        title: t("dsp.fitComplete"),
        body: `${t("common.left")}: ${statusText(res.left)} · ${t("common.right")}: ${statusText(res.right)}`,
      });
    } catch (e) {
      toast({
        tone: "warning",
        title: t("dsp.fitStopped"),
        body: errorMessage(e),
      });
    } finally {
      setFitRunning(false);
      fitAbortRef.current = null;
    }
  };

  const handleEnvRead = async () => {
    if (envReading) return;
    setEnvReading(true);
    try {
      const res = await readEnvironmentDetection(session.race);
      setEnvResult(res);
      if (!res.supported) {
        toast({
          tone: "info",
          title: t("dsp.envUnavailable"),
          body: t("dsp.envUnavailableBody"),
        });
      }
    } catch (e) {
      toast({
        tone: "warning",
        title: t("dsp.envFailed"),
        body: errorMessage(e),
      });
    } finally {
      setEnvReading(false);
    }
  };

  const fmtDb = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} dB`;

  const fitBadge = (label: string, status: "good" | "adjust" | "unknown") => (
    <span
      className={cx(
        "badge",
        status === "good"
          ? "badge-ok"
          : status === "adjust"
            ? "badge-warn"
            : "",
      )}
    >
      <CheckCircle2 size={11} /> {label}:{" "}
      {status === "good"
        ? t("dsp.goodSeal")
        : status === "adjust"
          ? t("dsp.adjustFit")
          : t("dsp.notDetected")}
    </span>
  );

  return (
    <Card
      className="min-w-0 lg:col-span-12"
      icon={SlidersHorizontal}
      eyebrow={t("dsp.eyebrow")}
      title={t("dsp.title")}
      actions={
        <Button
          size="sm"
          variant="ghost"
          icon={RefreshCw}
          loading={loading}
          onClick={() => void loadAll()}
        >
          {t("common.refresh")}
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 1 · ANC & Transparency Runtime Gain */}
        <div className="space-y-3.5 min-w-0 rounded-2xl border border-line bg-well p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold text-ink">
                {t("dsp.gainTitle")}
              </div>
              <div className="text-[12px] text-ink-3">{t("dsp.gainDesc")}</div>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            <div>
              <div className="mb-1 flex items-center justify-between text-[12.5px]">
                <span className="text-ink-2">{t("dsp.transGain")}</span>
                <span className="font-mono text-ink">{fmtDb(ptGainDb)}</span>
              </div>
              <RangeSlider
                label={t("dsp.transGain")}
                min={ANC_GAIN_BOUNDS.passthruMinDb}
                max={ANC_GAIN_BOUNDS.passthruMaxDb}
                step={0.5}
                value={ptGainDb}
                disabled={savingGain}
                onChange={setPtGainDb}
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[12.5px]">
                <span className="text-ink-2">{t("dsp.ancGain")}</span>
                <span className="font-mono text-ink">{fmtDb(ancGainDb)}</span>
              </div>
              <RangeSlider
                label={t("dsp.ancGain")}
                min={ANC_GAIN_BOUNDS.ancMinDb}
                max={ANC_GAIN_BOUNDS.ancMaxDb}
                step={0.5}
                value={ancGainDb}
                disabled={savingGain}
                onChange={setAncGainDb}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              size="sm"
              variant="primary"
              loading={savingGain}
              onClick={() => void applyGain(ancGainDb, ptGainDb)}
            >
              {t("dsp.applyAndSave")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon={RotateCcw}
              disabled={savingGain}
              onClick={() => void applyGain(0, 0)}
            >
              {t("dsp.reset0db")}
            </Button>
          </div>
        </div>

        {/* 2 · Low-Latency A2DP Tuner */}
        <div className="space-y-3.5 min-w-0 rounded-2xl border border-line bg-well p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                <Gauge size={14} className="text-teal" /> {t("dsp.latencyTitle")}
              </div>
              <div className="text-[12px] text-ink-3">
                {t("dsp.latencyDesc")}
              </div>
            </div>
          </div>

          {!latencySupported && loaded ? (
            <div className="text-[12.5px] text-ink-3">
              {t("dsp.latencyUnsupported")}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: t("dsp.presetStock"), n: 140, g: 100 },
                  { label: t("dsp.presetLowLatency"), n: 120, g: 80 },
                  { label: t("dsp.presetUltraGaming"), n: 100, g: 70 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={savingLatency}
                    className={cx(
                      "rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      normalMs === preset.n && gameMs === preset.g
                        ? "border-teal/50 bg-teal/15 text-ink"
                        : "border-line bg-raised text-ink-3 hover:text-ink",
                    )}
                    onClick={() => {
                      setNormalMs(preset.n);
                      setGameMs(preset.g);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="space-y-3">
                <div>
                  <div className="mb-1 flex items-center justify-between text-[12.5px]">
                    <span className="text-ink-2">{t("dsp.normalLatency")}</span>
                    <span className="font-mono text-ink">{normalMs} ms</span>
                  </div>
                  <RangeSlider
                    label={t("dsp.normalLatency")}
                    min={A2DP_LATENCY_BOUNDS.normalMinMs}
                    max={A2DP_LATENCY_BOUNDS.normalMaxMs}
                    step={5}
                    value={normalMs}
                    disabled={savingLatency}
                    onChange={setNormalMs}
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between text-[12.5px]">
                    <span className="text-ink-2">{t("dsp.gameLatency")}</span>
                    <span className="font-mono text-ink">{gameMs} ms</span>
                  </div>
                  <RangeSlider
                    label={t("dsp.gameLatency")}
                    min={A2DP_LATENCY_BOUNDS.gameMinMs}
                    max={A2DP_LATENCY_BOUNDS.gameMaxMs}
                    step={5}
                    value={gameMs}
                    disabled={savingLatency}
                    onChange={setGameMs}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  variant="primary"
                  loading={savingLatency}
                  onClick={() => void applyLatency(normalMs, gameMs)}
                >
                  {t("dsp.saveLatency")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={RotateCcw}
                  disabled={savingLatency}
                  onClick={() =>
                    void applyLatency(
                      STOCK_A2DP_LATENCY.normalMs,
                      STOCK_A2DP_LATENCY.gameMs,
                    )
                  }
                >
                  {t("dsp.stockLatencyBtn")}
                </Button>
              </div>
            </>
          )}
        </div>

        {/* 3 · Global Chime / Prompt Volume */}
        <div className="space-y-3 min-w-0 rounded-2xl border border-line bg-well p-4">
          <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
            <Volume2 size={14} className="text-coral" /> {t("dsp.chimeTitle")}
          </div>
          <div className="text-[12px] leading-snug text-ink-3">
            {t("dsp.chimeDesc")}
          </div>
          {!chimeSupported && loaded ? (
            <div className="text-[12.5px] text-ink-3">
              {t("dsp.chimeUnsupported")}
            </div>
          ) : (
            <>
              <div>
                <div className="mb-1 flex items-center justify-between text-[12.5px]">
                  <span className="text-ink-2">{t("dsp.chimeLevel")}</span>
                  <span className="font-mono text-ink">
                    {chimeLevel} / {CHIME_VOLUME_MAX_LEVEL}
                  </span>
                </div>
                <RangeSlider
                  label={t("dsp.chimeLevel")}
                  min={0}
                  max={CHIME_VOLUME_MAX_LEVEL}
                  step={1}
                  value={chimeLevel}
                  disabled={savingChime}
                  onChange={setChimeLevel}
                />
                <div className="mt-1 flex justify-between gap-2 text-[11px] text-ink-3">
                  <span>{t("dsp.chimeQuiet")}</span>
                  <span>{t("dsp.chimeLoud")}</span>
                </div>
              </div>
              <p className="text-[11.5px] leading-snug text-ink-3">
                {t("dsp.chimeHowTo")}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={savingChime}
                  onClick={() => void applyChimeVol(chimeLevel)}
                >
                  {t("dsp.saveChimeLevel")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={RotateCcw}
                  disabled={savingChime}
                  onClick={() => void applyChimeVol(13)}
                >
                  {t("dsp.stock13")}
                </Button>
              </div>
            </>
          )}
        </div>

        {/* 4 · Ear Tip Fit Test & Live Ambient / Wind Sensors */}
        <div className="space-y-3 min-w-0 rounded-2xl border border-line bg-well p-4">
          <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
            <Ear size={14} className="text-teal" /> {t("dsp.fitTitle")}
          </div>
          <div className="text-[12px] text-ink-3">{t("dsp.fitDesc")}</div>

          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              size="sm"
              variant="secondary"
              icon={Ear}
              loading={fitRunning}
              // Only arms the warning; the command is sent from "Run anyway".
              onClick={() =>
                fitRunning ? void handleFitTest() : setFitArmed(true)
              }
            >
              {fitRunning ? t("dsp.testingSeal") : t("dsp.runFitTest")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon={Wind}
              loading={envReading}
              onClick={() => void handleEnvRead()}
            >
              {t("dsp.readAmbientWind")}
            </Button>
          </div>

          {fitArmed && !fitRunning && (
            <div
              role="alert"
              className="rounded-xl border border-warn/40 bg-warn/10 p-3 text-[12px] text-ink-2"
            >
              {t("dsp.fitExperimental")}
              <div className="mt-2 flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setFitArmed(false);
                    void handleFitTest();
                  }}
                >
                  {t("dsp.fitRunAnyway")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setFitArmed(false)}>
                  {t("dsp.fitCancel")}
                </Button>
              </div>
            </div>
          )}

          {fitResult && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {fitBadge(t("common.left"), fitResult.left)}
              {fitBadge(t("common.right"), fitResult.right)}
            </div>
          )}

          {envResult && envResult.supported && (
            <div className="flex flex-wrap gap-1.5 pt-1 text-[11.5px]">
              <span className="badge">
                {t("dsp.envLevel", { level: envResult.level })}
              </span>
              {envResult.ffDb !== undefined && (
                <span className="badge font-mono">
                  {t("dsp.ambientDb", { db: envResult.ffDb.toFixed(1) })}
                </span>
              )}
              {envResult.windDetected !== undefined && (
                <span
                  className={cx(
                    "badge",
                    envResult.windDetected ? "badge-warn" : "badge-ok",
                  )}
                >
                  {envResult.windDetected
                    ? t("dsp.windDetected")
                    : t("dsp.calmNoWind")}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
