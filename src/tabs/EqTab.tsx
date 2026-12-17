import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CircleSlash,
  ClipboardPaste,
  Copy,
  FileUp,
  HardDriveDownload,
  RotateCcw,
  Share2,
  SlidersVertical,
  Zap,
} from "lucide-react";
import { asYfy, useSession, type Session } from "../session";
import {
  HUILIAN_AUDIO_PRESETS,
  huilianCustomEqSendState,
  isHuilianTimeout,
  type HuilianCustomEqCapabilities,
} from "../lib/huilian";
import type { YfySettings } from "../lib/yfy";
import { HuilianEqPresetPicker } from "../components/HuilianExtras";
import {
  CURATED_PRESETS,
  createDefaultBands,
  decodeEqImport,
  encodeEqShareCode,
  type BandFilterType,
  type EqBand,
} from "../lib/peq";
import { Button, Card, Modal, RangeSlider, Segmented, Switch, type SegOption } from "../components/ui";
import { EqGraph, MiniCurve, VerticalFader } from "../components/EqGraph";
import { rankPresetsByMatch } from "../lib/eqMatch";
import { SoundCheckCard } from "../components/SoundCheckCard";
import { PersonalTuningCard, usePersonalTuning } from "../components/PersonalTuningCard";
import { FindMySoundCard } from "../components/FindMySoundCard";
import { applyTuningLayer, deviceStorageId, type DeviceIdentityParts } from "../lib/personalTuning";
import { RamOnlyNote } from "../components/BluetrumExtras";
import { clamp, copyText, cx, formatDb, formatHz, readStore, writeStore } from "../util";
import { errorMessage } from "../session";
import { useI18n, type MessageKey } from "../i18n";

const STORE_KEY = "airreps.eq.v1";

interface Stored {
  name: string;
  bands: EqBand[];
}

function loadStored(): Stored {
  const raw = readStore(STORE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Stored;
      if (Array.isArray(parsed.bands) && parsed.bands.length === 10) return parsed;
    } catch {
      // ignore
    }
  }
  return { name: CURATED_PRESETS[1].name, bands: createDefaultBands(CURATED_PRESETS[1].gains) };
}

const PRESET_NAMES = new Set(CURATED_PRESETS.map((p) => p.name));

const PRESET_LABEL_KEYS: Record<string, { name: MessageKey; desc: MessageKey }> = {
  flat: { name: "eq.preset.flat", desc: "eq.preset.flatDesc" },
  "airpods-target": { name: "eq.preset.airpods-target", desc: "eq.preset.airpods-targetDesc" },
  "bass-boost": { name: "eq.preset.bass-boost", desc: "eq.preset.bass-boostDesc" },
  vocal: { name: "eq.preset.vocal", desc: "eq.preset.vocalDesc" },
  "v-shape": { name: "eq.preset.v-shape", desc: "eq.preset.v-shapeDesc" },
  "treble-smooth": { name: "eq.preset.treble-smooth", desc: "eq.preset.treble-smoothDesc" },
};

/** Identity parts used to key per-device data (hashed before use in storage keys). */
function deviceParts(s: Session | null): DeviceIdentityParts | null {
  if (!s) return null;
  switch (s.chipset) {
    case "yfy":
      return { chipset: s.chipset, serial: s.info.serial, model: s.info.modelNumber };
    case "huilian":
      return { chipset: s.chipset, serial: s.info.serial, address: s.info.btAddress, model: s.info.productModel };
    case "hr":
      return { chipset: s.chipset, serial: s.info.serial, model: s.info.productModel };
    case "bluetrum":
      return { chipset: s.chipset, address: s.info.btAddress, model: s.info.chipModel };
  }
}

export function EqTab() {
  const { session, act, setSettings, patchHlSettings, pending, toast } = useSession();
  const { t } = useI18n();
  const typeOptions: SegOption<BandFilterType>[] = useMemo(
    () => [
      { value: "lowshelf", label: t("eq.lowShelf") },
      { value: "peaking", label: t("eq.peakFilter") },
      { value: "highshelf", label: t("eq.highShelf") },
    ],
    [t],
  );
  const slotOptions: SegOption<number>[] = useMemo(
    () => [1, 2, 3, 4].map((n) => ({ value: n, label: t("eq.slot", { n }) })),
    [t],
  );
  const [{ name, bands }, setState] = useState<Stored>(loadStored);
  const [selected, setSelected] = useState(0);
  const [live, setLive] = useState(false);
  const [slot, setSlot] = useState(1);
  const [importOpen, setImportOpen] = useState(false);
  const [lastApplied, setLastApplied] = useState<string | null>(null);
  const liveTimer = useRef<number | null>(null);
  const connected = Boolean(session && session.chipset !== "hr");
  const huilian = session?.chipset === "huilian";
  // Bluetrum: live RAM-only EQ0# frames, TWS-synced to both buds; there are no flash slots.
  const bluetrum = session?.chipset === "bluetrum";

  // Huilian: ask the earbuds (C0 92) whether they have a custom EQ before offering to send
  // one. Models without it never answer C0 A3, which used to fail on every fader move.
  const hl = session?.chipset === "huilian" ? session.hl : null;
  const [hlCaps, setHlCaps] = useState<HuilianCustomEqCapabilities | null | undefined>(undefined);
  const [hlCapsRead, setHlCapsRead] = useState(0);
  // Set when C0 A3 went unanswered although the capability read said it is supported.
  const [hlEqStalled, setHlEqStalled] = useState(false);
  useEffect(() => {
    setHlCaps(undefined);
    setHlEqStalled(false);
    if (!hl) return;
    let current = true;
    hl.readCustomEqCapabilities().then(
      (caps) => current && setHlCaps(caps),
      () => current && setHlCaps(null),
    );
    return () => {
      current = false;
    };
  }, [hl, hlCapsRead]);
  const hlEq = huilian ? huilianCustomEqSendState(hlCaps, hlEqStalled) : null;
  /** The curve can be sent: always on TigerBuilder, on Huilian only with a working custom EQ. */
  const canApply = connected && (!huilian || hlEq === "ready");
  const hlPresetsOnly = hlEq === "unsupported" || hlEq === "stalled";

  useEffect(() => {
    writeStore(STORE_KEY, JSON.stringify({ name, bands }));
  }, [name, bands]);

  // Personal Tuning: a per-device boost layer summed into whatever curve is picked.
  const deviceId = useMemo(() => deviceStorageId(deviceParts(session)), [session]);
  const tuningScope = String(session?.id ?? "none");
  const [tuning, setTuning, tuningPersisted] = usePersonalTuning(deviceId, tuningScope);
  const layerActive = Boolean(tuning?.enabled && tuning.amount > 0);
  /** What actually goes to the earbuds: the picked curve plus the personal layer. */
  const appliedBands = useMemo(
    () => (tuning && layerActive ? applyTuningLayer(bands, tuning.curve, tuning.amount) : bands),
    [bands, tuning, layerActive],
  );

  const signature = useMemo(() => JSON.stringify(appliedBands), [appliedBands]);

  const setBands = useCallback((updater: (b: EqBand[]) => EqBand[], nextName?: string) => {
    setState((s) => ({
      name: nextName ?? (PRESET_NAMES.has(s.name) ? `${s.name} (edited)` : s.name),
      bands: updater(s.bands),
    }));
  }, []);

  const patchBand = useCallback(
    (i: number, patch: Partial<EqBand>) => {
      setBands((bs) => bs.map((b, j) => (j === i ? { ...b, ...patch } : b)));
    },
    [setBands]
  );

  const applyLive = useCallback(
    async (quiet: boolean) => {
      const sig = signature;
      const ok = await act(
        "peqApply",
        async (s) => {
          if (s.chipset === "huilian") {
            if (!canApply) throw new Error(t("eq.hlCustomUnsupportedTitle"));
            try {
              // Like StarFun, send only the parameter types the earbuds listed in C0 92.
              await s.hl.applyCustomEqGains(appliedBands, { paramTypes: hlCaps?.paramTypes });
            } catch (e) {
              // Unanswered: pause live preview rather than failing again on every change.
              if (isHuilianTimeout(e)) {
                setHlEqStalled(true);
                setLive(false);
              }
              throw e;
            }
            return true;
          }
          if (s.chipset === "bluetrum") {
            await s.bt.applyLiveEq(appliedBands);
            return true;
          }
          return asYfy(s).peq.applyRealtime(appliedBands);
        },
        {
          errorTitle: t("eq.liveFailed"),
          success: quiet ? undefined : (r) => (r ? t("eq.appliedLive") : null),
        }
      );
      if (ok) setLastApplied(`${session?.id ?? "none"}:${sig}`);
      else if (ok === false) toast({ tone: "warning", title: t("eq.rejectedCurve") });
    },
    [act, appliedBands, canApply, hlCaps, session?.id, signature, toast, t]
  );

  // Auto-apply while "Live" is on.
  const appliedKey = `${session?.id ?? "none"}:${signature}`;
  useEffect(() => {
    if (!live || !canApply || appliedKey === lastApplied) return;
    if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
    liveTimer.current = window.setTimeout(() => void applyLive(true), 260);
    return () => {
      if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
    };
  }, [live, canApply, appliedKey, lastApplied, applyLive]);

  const loadPreset = (id: string) => {
    const p = CURATED_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setState({ name: p.name, bands: createDefaultBands(p.gains) });
  };

  const presetBands = useMemo(
    () => Object.fromEntries(CURATED_PRESETS.map((p) => [p.id, createDefaultBands(p.gains)])),
    []
  );

  // Best match: presets ranked by shape similarity to the current curve (level offset ignored).
  const bestMatches = useMemo(
    () => rankPresetsByMatch(bands, CURATED_PRESETS, { exclude: (p) => p.name === name }).slice(0, 3),
    [bands, name]
  );
  const matchById = useMemo(
    () => new Map(bestMatches.map((m) => [m.preset.id, m.percent])),
    [bestMatches]
  );

  const shareCode = useMemo(() => encodeEqShareCode(bands, name.replace(/ \(edited\)$/, "")), [bands, name]);
  const peak = Math.max(...appliedBands.filter((b) => b.enabled).map((b) => b.gain), 0);
  const band = bands[selected];
  const hwCount = session?.chipset === "yfy" ? session.settings.eqPresetCount : 0;
  const hwIndex = session?.chipset === "yfy" ? session.settings.eqPresetIndex : 0;
  const hlPreset = session?.chipset === "huilian" ? session.settings.audioPreset : 1;
  const inSync = canApply && lastApplied === appliedKey;

  return (
    <div className="grid grid-cols-1 gap-6">
      {/* Curve */}
      <Card
        icon={SlidersVertical}
        eyebrow={
          hlPresetsOnly
            ? t("eq.eyebrowHlPresetsOnly")
            : huilian
              ? t("eq.eyebrowHl")
              : bluetrum
                ? t("eq.eyebrowBt")
                : t("eq.eyebrowYfy")
        }
        title={
          <span className="flex items-center gap-2">
            <input
              aria-label={t("eq.presetNameAria")}
              value={name}
              maxLength={24}
              onChange={(e) => setState((s) => ({ ...s, name: e.target.value }))}
              className="-mx-1 w-[220px] max-w-full rounded-md bg-transparent px-1 outline-none hover:bg-white/[0.04] focus:bg-white/[0.06]"
            />
          </span>
        }
        actions={
          <div className="hidden items-center gap-2 sm:flex">
            <span className={cx("badge", peak > 6 ? "badge-warn" : "")} title={t("eq.peakTitle")}>
              {t("eq.peak", { val: formatDb(peak) })}
            </span>
            {layerActive && (
              <span className="badge badge-teal" title={t("tuning.badgeTitle")}>
                {t("tuning.badge")}
              </span>
            )}
            {canApply && (
              <span className={cx("badge", inSync ? "badge-ok" : "")}>
                {inSync ? t("eq.onEarbuds") : t("eq.notApplied")}
              </span>
            )}
            {hlPresetsOnly && <span className="badge badge-warn">{t("eq.presetsOnly")}</span>}
          </div>
        }
      >
        <div className="well -mx-1 px-1 pt-2 sm:mx-0 sm:px-2">
          <EqGraph bands={bands} selected={selected} onSelect={setSelected} onBandChange={patchBand} />
        </div>
        <p className="mt-2 text-[12px] text-ink-3">{t("eq.dragHint")}</p>

        {/* Faders */}
        <div className="scroll-thin -mx-2 mt-4 overflow-x-auto px-2 pb-1">
          <div className="grid min-w-[620px] grid-cols-10 gap-1">
            {bands.map((b, i) => (
              <div
                key={i}
                className={cx(
                  "flex flex-col items-center gap-2 rounded-xl px-1 py-2.5 transition-colors",
                  i === selected ? "bg-white/[0.05] ring-1 ring-line-strong" : "hover:bg-white/[0.025]"
                )}
                onPointerDown={() => setSelected(i)}
              >
                <span
                  className={cx(
                    "font-mono text-[11.5px] tabular-nums",
                    b.gain > 0 ? "text-coral" : b.gain < 0 ? "text-teal" : "text-ink-3"
                  )}
                >
                  {formatDb(b.gain)}
                </span>
                <VerticalFader
                  label={`${formatHz(b.freq)} Hz gain`}
                  value={b.gain}
                  disabled={!b.enabled}
                  onChange={(v) => patchBand(i, { gain: v })}
                />
                <span className="font-mono text-[11px] text-ink-2">{formatHz(b.freq)}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={b.enabled}
                  aria-label={`Band ${i + 1}`}
                  onClick={() => patchBand(i, { enabled: !b.enabled })}
                  className={cx(
                    "h-[18px] w-[30px] rounded-full border text-[9px] font-semibold tracking-wide transition-colors",
                    b.enabled
                      ? "border-coral/50 bg-coral/15 text-coral"
                      : "border-line-strong text-ink-3"
                  )}
                >
                  {b.enabled ? t("common.on") : t("common.off")}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Selected band detail */}
        {band && (
          <div className="well mt-4 grid items-center gap-4 px-4 py-3.5 md:grid-cols-[auto_1fr_1.2fr_auto]">
            <div className="flex items-center gap-3">
              <span className="grid size-8 place-items-center rounded-lg bg-coral/15 font-mono text-[12px] text-coral">
                {selected + 1}
              </span>
              <label className="flex items-center gap-2 text-[12.5px] text-ink-3">
                {t("eq.freq")}
                <input
                  type="number"
                  className="input !h-8 !w-[88px] font-mono !text-[13px]"
                  min={20}
                  max={20000}
                  value={Math.round(band.freq)}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v > 0) patchBand(selected, { freq: clamp(v, 20, 20000) });
                  }}
                />
                Hz
              </label>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-6 text-[12.5px] text-ink-3">Q</span>
              <RangeSlider
                label="Q"
                min={0.3}
                max={10}
                step={0.01}
                value={band.q}
                onChange={(v) => patchBand(selected, { q: v })}
              />
              <span className="w-10 text-right font-mono text-[12.5px] tabular-nums">{band.q.toFixed(2)}</span>
            </div>
            <Segmented
              label={t("eq.filterType")}
              options={typeOptions}
              value={band.type}
              onChange={(tp) => patchBand(selected, { type: tp })}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={RotateCcw}
              onClick={() => {
                const def = createDefaultBands()[selected];
                patchBand(selected, { ...def });
              }}
            >
              {t("eq.resetBand")}
            </Button>
          </div>
        )}
      </Card>

      {/* Presets */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <div className="eyebrow">{t("eq.curatedPresets")}</div>
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => loadPreset("flat")}>
            {t("eq.resetAll")}
          </Button>
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2" title={t("eq.bestMatchHint")}>
          <span className="text-[12px] font-medium text-ink-2">{t("eq.bestMatch")}</span>
          {bestMatches.map((m, i) => {
            const keys = PRESET_LABEL_KEYS[m.preset.id];
            return (
              <button
                key={m.preset.id}
                type="button"
                onClick={() => loadPreset(m.preset.id)}
                className="chip !font-sans cursor-pointer hover:border-line-strong hover:text-ink"
                aria-label={t("eq.bestMatchAria", {
                  rank: i + 1,
                  name: keys ? t(keys.name) : m.preset.name,
                  pct: m.percent,
                })}
              >
                <span className="text-ink">{keys ? t(keys.name) : m.preset.name}</span>
                <span className={cx("font-mono", i === 0 ? "text-ok" : "text-ink-3")}>
                  {t("eq.matchPct", { pct: m.percent })}
                </span>
              </button>
            );
          })}
        </div>
        <div className="scroll-thin -mx-1 flex gap-2.5 overflow-x-auto px-1 pb-2">
          {CURATED_PRESETS.map((p) => {
            const match = matchById.get(p.id);
            const active = name === p.name;
            const keys = PRESET_LABEL_KEYS[p.id];
            const label = keys ? t(keys.name) : p.name;
            const desc = keys ? t(keys.desc) : p.description;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => loadPreset(p.id)}
                className={cx(
                  "card flex w-[176px] flex-none flex-col items-start gap-2 !rounded-2xl px-3.5 py-3 text-left transition-colors",
                  active ? "!border-coral/50" : "hover:!border-line-strong"
                )}
                title={desc}
              >
                <MiniCurve bands={presetBands[p.id]} width={148} height={32} />
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="text-[13px] font-medium">{label}</span>
                  {match !== undefined && (
                    <span className="font-mono text-[10.5px] text-ink-3">
                      {t("eq.matchPct", { pct: match })}
                    </span>
                  )}
                </span>
                <span className="line-clamp-2 text-[11.5px] leading-snug text-ink-3">{desc}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Acoustic Sound Check & Audition Lab */}
      {/* Personal listening: hearing-based layer and A/B search for a personal curve */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <PersonalTuningCard
          tuning={tuning}
          onChange={setTuning}
          canTest={Boolean(session)}
          persisted={tuningPersisted}
          scope={tuningScope}
        />
        <FindMySoundCard
          onSave={(b) => {
            const n = t("fms.presetName");
            setState({ name: n, bands: b });
            setSelected(0);
            toast({ tone: "success", title: t("fms.savedToast", { name: n }) });
          }}
        />
      </div>

      <SoundCheckCard bands={appliedBands} connected={canApply} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Earbuds */}
        <Card icon={Zap} eyebrow={t("eq.sendEyebrow")} title={t("eq.applyAndSave")}>
          {!connected && (
            <div className="notice notice-info mb-4">
              <span>
                {session?.chipset === "hr"
                  ? t("eq.hrNotice")
                  : t("eq.offlineNotice")}
              </span>
            </div>
          )}
          {hlEq === "checking" && (
            <div className="notice notice-info mb-4" role="status">
              <span>{t("eq.hlCustomChecking")}</span>
            </div>
          )}
          {hlPresetsOnly && (
            <div className="notice notice-warn mb-4" role="status">
              <CircleSlash size={17} className="mt-0.5 flex-none" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {hlEq === "stalled" ? t("eq.hlCustomNoAnswerTitle") : t("eq.hlCustomUnsupportedTitle")}
                </div>
                <p className="mt-0.5 text-[12.5px]">
                  {hlEq === "stalled" ? t("eq.hlCustomNoAnswerBody") : t("eq.hlCustomUnsupportedBody")}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={RotateCcw}
                  className="mt-2.5"
                  onClick={() => setHlCapsRead((n) => n + 1)}
                >
                  {t("eq.hlCustomRecheck")}
                </Button>
              </div>
            </div>
          )}
          <div className="flex items-center gap-3.5 py-1">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium">{t("eq.autoPreview")}</div>
              <div className="text-[12.5px] text-ink-3">
                {t("eq.autoPreviewDesc")}
              </div>
            </div>
            <Switch label={t("eq.autoPreview")} checked={live && canApply} disabled={!canApply} onChange={setLive} />
          </div>
          <Button
            variant="primary"
            icon={Zap}
            className="btn-wrap mt-3 w-full"
            disabled={!canApply}
            loading={pending.peqApply && !live}
            onClick={() => void applyLive(false)}
          >
            {bluetrum ? t("eq.applyBt") : t("eq.previewTemp")}
          </Button>

          {bluetrum ? (
            <RamOnlyNote className="mt-4">{t("eq.btLiveNote")}</RamOnlyNote>
          ) : huilian ? (
            <>
              <div className="divider my-5" />
              {/* Custom and Save to Flash stay hidden until the capability read says yes. */}
              <HuilianEqPresetPicker allowCustom={hlEq === "ready"} bands={appliedBands} />
              <div className="eyebrow mb-2.5">{t("eq.builtInSoundPreset")}</div>
              <Segmented
                label={t("eq.builtInSoundPreset")}
                options={HUILIAN_AUDIO_PRESETS.map((p) => ({ value: p.code, label: p.label }))}
                value={hlPreset}
                pending={pending.hlPreset}
                onChange={(code) =>
                  void act(
                    "hlPreset",
                    async (s) => {
                      if (s.chipset !== "huilian") throw new Error("Needs a Huilian connection.");
                      await s.hl.setAudioPreset(code);
                      return true;
                    },
                    { errorTitle: t("eq.presetSwitchFailed") }
                  ).then((ok) => ok && patchHlSettings({ audioPreset: code }))
                }
              />
              <p className="mt-2 text-[12px] text-ink-3">
                {t("eq.hlSoundPresetDesc")}
              </p>
            </>
          ) : (
          <>
          <div className="divider my-5" />

          <div className="eyebrow mb-2.5">{t("eq.savePermanently")}</div>
          <div className="flex flex-wrap gap-2">
            <Segmented
              label={t("eq.savePermanently")}
              className="min-w-[260px] flex-1"
              options={slotOptions}
              value={slot}
              onChange={setSlot}
            />
            <Button
              icon={HardDriveDownload}
              disabled={!connected}
              loading={pending.peqSave}
              onClick={() => {
                const sig = signature;
                void act(
                  "peqSave",
                  async (s) => {
                    const yfySession = asYfy(s);
                    const res = await yfySession.peq.saveCustomSlotDetailed(slot, appliedBands, undefined, {
                      activate: true,
                    });
                    if (!res.ok) return { ...res, settings: null as YfySettings | null };
                    let nextSettings: YfySettings | null = null;
                    if (res.groupIndex !== null && res.groupIndex >= 1 && res.groupIndex <= 15) {
                      try {
                        nextSettings = await yfySession.yfy.setEqPreset(res.groupIndex);
                      } catch {
                        // Fall back to read-back if YFY setting 10 rejects custom indices.
                      }
                    }
                    if (!nextSettings) {
                      try {
                        nextSettings = await yfySession.yfy.readSettings();
                      } catch {
                        // Keep successful NVKEY save even if settings read-back fails.
                      }
                    }
                    return { ...res, settings: nextSettings };
                  },
                  {
                    errorTitle: t("eq.saveFailed"),
                    success: (res) => {
                      if (!res.ok) return null;
                      const activePreset =
                        res.groupIndex !== null &&
                        (res.activated || res.settings?.eqPresetIndex === res.groupIndex)
                          ? res.groupIndex
                          : null;
                      return activePreset !== null
                        ? t("eq.savedSlotActive", { slot, preset: activePreset })
                        : t("eq.savedSlot", { slot });
                    },
                  }
                ).then((res) => {
                  if (!res) return;
                  if (!res.ok) {
                    toast({ tone: "warning", title: t("eq.rejectedSlot") });
                    return;
                  }
                  if (res.settings) setSettings(res.settings);
                  if (
                    res.activated ||
                    (res.groupIndex !== null && res.settings?.eqPresetIndex === res.groupIndex)
                  ) {
                    setLastApplied(sig);
                  }
                });
              }}
            >
              {t("eq.saveToBuds")}
            </Button>
          </div>

          {connected && hwCount > 0 && (
            <>
              <div className="divider my-5" />
              <div className="eyebrow mb-2.5">{t("eq.builtInEqPreset")}</div>
              <Segmented
                label={t("eq.builtInEqPreset")}
                options={Array.from({ length: hwCount }, (_, i) => ({
                  value: i,
                  label: i === 0 ? t("eq.default") : t("eq.presetN", { n: i }),
                }))}
                value={hwIndex}
                pending={pending.hwEq}
                onChange={(i) =>
                  void act("hwEq", (s) => asYfy(s).yfy.setEqPreset(i), { errorTitle: t("eq.presetSwitchFailed") }).then(
                    (next) => {
                      if (!next) return;
                      setSettings(next);
                      setLastApplied(null);
                    }
                  )
                }
              />
              <p className="mt-2 text-[12px] text-ink-3">
                {t("eq.builtInEqDesc")}
              </p>
            </>
          )}
          </>
          )}
        </Card>

        {/* Share */}
        <Card icon={Share2} eyebrow={t("eq.shareEyebrow")} title={t("eq.shareTitle")}>
          <p className="text-[13.5px] leading-relaxed text-ink-2">
            {t("eq.shareDesc")}
          </p>
          <div className="well mt-4 flex items-center gap-2 py-2 pr-2 pl-3.5">
            <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-2" title={shareCode}>
              {shareCode}
            </code>
            <Button
              size="sm"
              variant="primary"
              icon={Copy}
              onClick={async () => {
                const ok = await copyText(shareCode);
                toast(ok ? { tone: "success", title: t("eq.shareCodeCopied") } : { tone: "error", title: t("common.clipboardBlocked") });
              }}
            >
              {t("common.copy")}
            </Button>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <MiniCurve bands={bands} width={120} height={36} />
            <div className="min-w-0 flex-1 text-[12.5px] text-ink-3">
              {t("eq.sharesAs", { name: name.replace(/ \(edited\)$/, "") })}
            </div>
          </div>
          <Button icon={ClipboardPaste} className="btn-wrap mt-5 w-full" onClick={() => setImportOpen(true)}>
            {t("eq.importCode")}
          </Button>
        </Card>
      </div>

      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={(n, b, format) => {
          const full = createDefaultBands().map((def, i) =>
            b[i] ?? { ...def, gain: 0, enabled: format === "autoeq" ? false : def.enabled }
          );
          setState({ name: n, bands: full });
          setSelected(0);
          setImportOpen(false);
          toast({ tone: "success", title: t("eq.loadedToast", { name: n }) });
        }}
      />
    </div>
  );
}

const MAX_AUTOEQ_FILE_BYTES = 128 * 1024;

function ImportModal({
  open,
  onClose,
  onImport,
}: {
  open: boolean;
  onClose: () => void;
  onImport: (name: string, bands: EqBand[], format: "share-code" | "autoeq") => void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const decoded = useMemo(() => {
    if (!text.trim()) return null;
    try {
      return { ok: true as const, ...decodeEqImport(text, fileName) };
    } catch (e) {
      return { ok: false as const, error: errorMessage(e) };
    }
  }, [text, fileName]);

  useEffect(() => {
    if (open) {
      setText("");
      setFileName(undefined);
      setFileError(null);
    }
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("eq.importModalTitle")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!decoded?.ok}
            onClick={() => decoded?.ok && onImport(decoded.name, decoded.bands, decoded.format)}
          >
            {t("eq.loadCurve")}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="eq-import" className="text-[13px] font-medium text-ink-2">
          {t("eq.pastePrompt")} <code className="font-mono">AIRREPS-EQ1:</code> {t("eq.pastePromptAutoEq")}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            ref={fileRef}
            type="file"
            accept=".txt,text/plain"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > MAX_AUTOEQ_FILE_BYTES) {
                setFileError(t("eq.fileTooLarge"));
                return;
              }
              setFileError(null);
              setFileName(file.name);
              setText(await file.text());
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            icon={FileUp}
            onClick={() => fileRef.current?.click()}
          >
            {t("eq.uploadTxt")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={ClipboardPaste}
            onClick={async () => {
              try {
                const clip = await navigator.clipboard.readText();
                setFileError(null);
                setFileName(undefined);
                setText(clip);
              } catch {
                // clipboard read blocked — user can paste manually
              }
            }}
          >
            {t("common.paste")}
          </Button>
        </div>
      </div>
      <textarea
        id="eq-import"
        className="input mt-2 font-mono !text-[12px]"
        rows={6}
        spellCheck={false}
        value={text}
        aria-invalid={decoded ? !decoded.ok : undefined}
        onChange={(e) => {
          setFileError(null);
          setFileName(undefined);
          setText(e.target.value);
        }}
        placeholder={"AIRREPS-EQ1:eyJ2IjoxLCJuIjoi…\nFilter 1: ON LSC Fc 105 Hz Gain 2.5 dB Q 0.71\nFilter 2: ON PK Fc 250 Hz Gain -1.0 dB Q 1.41"}
      />
      {fileError && <p className="mt-2 text-[12.5px] text-bad">{fileError}</p>}
      {!fileError && decoded && !decoded.ok && <p className="mt-2 text-[12.5px] text-bad">{decoded.error}</p>}
      {decoded?.ok && (
        <div className="well mt-4 flex flex-col gap-2 px-4 py-3">
          <div className="flex items-center gap-4">
            <MiniCurve bands={decoded.bands} width={150} height={44} />
            <div className="min-w-0">
              <div className="truncate text-[14px] font-medium">{decoded.name}</div>
              {decoded.format === "autoeq" && (
                <div className="mt-0.5 text-[11.5px] text-ink-2">
                  {t("eq.autoeqDetected", { count: decoded.bands.length })}
                </div>
              )}
              <div className="mt-0.5 font-mono text-[11.5px] text-ink-3">
                {decoded.bands.map((b) => formatDb(b.gain, 1)).join(" ")}
              </div>
            </div>
          </div>
          {(decoded.preampDb !== null ||
            decoded.truncatedCount > 0 ||
            decoded.skippedUnsupported > 0) && (
            <div className="space-y-0.5 border-t border-line pt-2 text-[11.5px] text-ink-3">
              {decoded.preampDb !== null && (
                <div>{t("eq.autoeqPreamp", { val: formatDb(decoded.preampDb, 1) })}</div>
              )}
              {decoded.truncatedCount > 0 && (
                <div className="text-warn">
                  {t("eq.autoeqTruncated", { dropped: decoded.truncatedCount })}
                </div>
              )}
              {decoded.skippedUnsupported > 0 && (
                <div>{t("eq.autoeqSkipped", { count: decoded.skippedUnsupported })}</div>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
