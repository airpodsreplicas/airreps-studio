import { useEffect, useMemo, useRef, useState } from "react";
import { FileAudio, Music, Pause, Play, RotateCcw, Save, Sparkles, X } from "lucide-react";
import { Button, Card, ProgressBar, Segmented, type SegOption } from "./ui";
import { MiniCurve } from "./EqGraph";
import { createDefaultBands, type EqBand } from "../lib/peq";
import {
  DEFAULT_ROUNDS,
  answerRound,
  createSearch,
  finalBands,
  loudnessMatchDb,
  planRound,
  type Pick,
  type RoundPlan,
  type SoundDim,
  type SoundSearch,
} from "../lib/findMySound";
import {
  AbPlayer,
  AudioFileTooLongError,
  audioSupported,
  measureLoudnessDb,
  type AbSide,
} from "../lib/listeningAudio";
import { renderReferenceLoop } from "../lib/audioBench";
import { cx, formatDb, formatHz } from "../util";
import { errorMessage } from "../session";
import { useI18n, type MessageKey } from "../i18n";

type SourceKind = "reference" | "file";
type Phase = "setup" | "rounds" | "result";

const FLAT = createDefaultBands();

const DIM_KEYS: Record<SoundDim, MessageKey> = {
  bass: "fms.dim.bass",
  mids: "fms.dim.mids",
  presence: "fms.dim.presence",
  treble: "fms.dim.treble",
};

export function FindMySoundCard({ onSave }: { onSave: (bands: EqBand[]) => void }) {
  const { t } = useI18n();
  const supported = useMemo(() => audioSupported(), []);
  const player = useRef<AbPlayer | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const refBuffer = useRef<AudioBuffer | null>(null);
  /** The clip the current session plays. */
  const activeBuffer = useRef<AudioBuffer | null>(null);
  const flatLoudness = useRef(new WeakMap<AudioBuffer, Promise<number | null>>());

  const [kind, setKind] = useState<SourceKind>("reference");
  const [fileBuffer, setFileBuffer] = useState<AudioBuffer | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState<Phase>("setup");
  const [search, setSearch] = useState<SoundSearch>(() => createSearch(DEFAULT_ROUNDS));
  const [plan, setPlan] = useState<RoundPlan | null>(null);
  const [playing, setPlaying] = useState(false);
  const [side, setSide] = useState<AbSide>("a");

  const getPlayer = () => (player.current ??= new AbPlayer());

  useEffect(() => () => player.current?.dispose(), []);

  const result = useMemo(() => finalBands(search), [search]);

  // Load the current round's variants (or the result vs. flat) into the two chains.
  // Loudness: start from the spectral estimate, then refine by rendering a few seconds
  // of the actual clip through each variant offline and matching K-weighted RMS.
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    let pair: [EqBand[], EqBand[]] | null = null;
    if (phase === "rounds" && plan) {
      const low = createDefaultBands(plan.lowGains);
      const high = createDefaultBands(plan.highGains);
      pair = plan.aIsLow ? [low, high] : [high, low];
    } else if (phase === "result") {
      pair = [result, FLAT];
    }
    if (!pair) return;
    const [a, b] = pair;
    p.setVariant("a", a, loudnessMatchDb(a));
    p.setVariant("b", b, loudnessMatchDb(b));
    const buf = activeBuffer.current;
    if (!buf) return;
    let live = true;
    let flat = flatLoudness.current.get(buf);
    if (!flat) {
      flat = measureLoudnessDb(buf, FLAT);
      flatLoudness.current.set(buf, flat);
    }
    void Promise.all([flat, measureLoudnessDb(buf, a), measureLoudnessDb(buf, b)])
      .then(([ref, la, lb]) => {
        if (!live || ref === null || la === null || lb === null) return;
        const trim = (l: number) => Math.max(-12, Math.min(12, ref - l));
        p.setVariant("a", a, trim(la));
        p.setVariant("b", b, trim(lb));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [phase, plan, result]);

  const sourceOptions: SegOption<SourceKind>[] = [
    { value: "reference", label: t("fms.sourceReference") },
    { value: "file", label: t("fms.sourceFile") },
  ];

  const loadSource = async (): Promise<AudioBuffer | null> => {
    if (kind === "file") return fileBuffer;
    if (!refBuffer.current) {
      refBuffer.current = await renderReferenceLoop(2, getPlayer().context.sampleRate);
    }
    return refBuffer.current;
  };

  const togglePlay = () => {
    const p = getPlayer();
    if (p.playing) {
      p.stop();
      setPlaying(false);
    } else {
      p.play();
      setPlaying(p.playing);
    }
  };

  const choose = (s: AbSide) => {
    getPlayer().select(s);
    setSide(s);
    if (!getPlayer().playing) {
      getPlayer().play();
      setPlaying(getPlayer().playing);
    }
  };

  const start = async () => {
    setError(null);
    setLoading(true);
    try {
      const buf = await loadSource();
      if (!buf) throw new Error(t("fms.noSource"));
      const p = getPlayer();
      p.setBuffer(buf);
      activeBuffer.current = buf;
      const s = createSearch(DEFAULT_ROUNDS);
      setSearch(s);
      setPlan(planRound(s));
      setPhase("rounds");
      p.select("a");
      setSide("a");
      p.play();
      setPlaying(p.playing);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const pick = (choice: Pick) => {
    if (!plan) return;
    const next = answerRound(search, plan, choice);
    setSearch(next);
    const nextPlan = planRound(next);
    setPlan(nextPlan);
    getPlayer().select("a");
    setSide("a");
    if (!nextPlan) setPhase("result");
  };

  const reset = () => {
    player.current?.stop();
    setPlaying(false);
    setPlan(null);
    setSearch(createSearch(DEFAULT_ROUNDS));
    setPhase("setup");
  };

  const sideButton = (s: AbSide, label: string) => (
    <button
      type="button"
      aria-pressed={side === s && playing}
      onClick={() => choose(s)}
      className={cx(
        "flex flex-1 flex-col items-center justify-center gap-1 rounded-xl border px-3 py-4 transition-all",
        side === s && playing
          ? "border-coral/60 bg-coral/15 text-ink"
          : "border-line-strong bg-raised/70 text-ink-2 hover:border-white/20 hover:text-ink",
      )}
    >
      <span className="font-mono text-[22px] font-semibold">{label}</span>
      <span className="text-[11.5px] text-ink-3">
        {side === s && playing ? t("fms.nowPlaying") : t("fms.tapToListen")}
      </span>
    </button>
  );

  return (
    <Card
      icon={Sparkles}
      eyebrow={t("fms.eyebrow")}
      title={t("fms.title")}
      actions={
        phase !== "setup" ? (
          <Button size="sm" variant="ghost" icon={X} onClick={reset}>
            {t("common.cancel")}
          </Button>
        ) : undefined
      }
    >
      {!supported && (
        <div className="notice notice-warn mb-4">
          <span>{t("tuning.noAudio")}</span>
        </div>
      )}

      {phase === "setup" && (
        <>
          <p className="text-[13.5px] leading-relaxed text-ink-2">{t("fms.intro")}</p>
          <div className="eyebrow mt-4 mb-2.5">{t("fms.source")}</div>
          <Segmented label={t("fms.source")} options={sourceOptions} value={kind} onChange={setKind} />
          {kind === "file" && (
            <div className="well mt-3 flex items-center gap-2 py-2 pr-2 pl-3.5">
              <Music size={14} className="flex-none text-ink-3" />
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2">
                {fileName ?? t("fms.noFile")}
              </span>
              <input
                ref={fileRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setError(null);
                  setLoading(true);
                  try {
                    setFileBuffer(await getPlayer().decodeFile(file));
                    setFileName(file.name);
                  } catch (err) {
                    setFileBuffer(null);
                    setFileName(null);
                    setError(
                      err instanceof AudioFileTooLongError ? t("fms.fileTooLarge") : t("fms.decodeFailed"),
                    );
                  } finally {
                    setLoading(false);
                  }
                }}
              />
              <Button size="sm" icon={FileAudio} onClick={() => fileRef.current?.click()}>
                {t("fms.chooseFile")}
              </Button>
            </div>
          )}
          <p className="mt-3 text-[12px] text-ink-3">{t("fms.flatHint")}</p>
          {error && <p className="mt-2 text-[12.5px] text-bad">{error}</p>}
          <Button
            variant="primary"
            icon={Play}
            className="btn-wrap mt-4 w-full"
            loading={loading}
            disabled={!supported || (kind === "file" && !fileBuffer)}
            onClick={() => void start()}
          >
            {t("fms.start")}
          </Button>
        </>
      )}

      {phase === "rounds" && plan && (
        <>
          <div className="mb-2 flex items-center justify-between gap-2 text-[12.5px] text-ink-3">
            <span>{t("fms.round", { n: plan.round + 1, total: search.totalRounds })}</span>
            <span className="badge">{t(DIM_KEYS[plan.dim])}</span>
          </div>
          <ProgressBar percent={(plan.round / search.totalRounds) * 100} />
          <div className="mt-4 flex gap-2">
            {sideButton("a", "A")}
            {sideButton("b", "B")}
          </div>
          <p className="mt-2 text-[12px] text-ink-3">{t("fms.switchHint")}</p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Button variant="primary" onClick={() => pick("a")}>
              {t("fms.preferA")}
            </Button>
            <Button variant="ghost" onClick={() => pick("same")}>
              {t("fms.noDifference")}
            </Button>
            <Button variant="primary" onClick={() => pick("b")}>
              {t("fms.preferB")}
            </Button>
          </div>
          <div className="mt-3">
            <Button size="sm" variant="ghost" icon={playing ? Pause : Play} onClick={togglePlay}>
              {playing ? t("fms.pause") : t("fms.play")}
            </Button>
          </div>
        </>
      )}

      {phase === "result" && (
        <>
          <div className="well flex items-center gap-4 px-4 py-3">
            <MiniCurve bands={result} width={150} height={44} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">{t("fms.resultTitle")}</div>
              <div className="mt-0.5 font-mono text-[11.5px] text-ink-3">
                {result.map((b) => `${formatHz(b.freq)} ${formatDb(b.gain)}`).join(" · ")}
              </div>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            {sideButton("a", t("fms.yours"))}
            {sideButton("b", t("fms.flat"))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" icon={playing ? Pause : Play} onClick={togglePlay}>
              {playing ? t("fms.pause") : t("fms.play")}
            </Button>
            <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset}>
              {t("fms.again")}
            </Button>
          </div>
          <Button
            variant="primary"
            icon={Save}
            className="btn-wrap mt-4 w-full"
            onClick={() => {
              player.current?.stop();
              setPlaying(false);
              onSave(result.map((b) => ({ ...b })));
              setPhase("setup");
            }}
          >
            {t("fms.save")}
          </Button>
          <p className="mt-2 text-[12px] text-ink-3">{t("fms.saveHint")}</p>
        </>
      )}
    </Card>
  );
}
