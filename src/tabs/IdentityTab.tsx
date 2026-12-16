import { useEffect, useState } from "react";
import {
  BookOpen,
  CircleCheck,
  Copy,
  Cpu,
  ExternalLink,
  Fingerprint,
  History,
  IdCard,
  Lock,
  Minus,
  Share2,
  Tag,
  TriangleAlert,
} from "lucide-react";
import { clearIdentity, identityDrift, loadIdentity } from "../lib/identityGuard";
import { iphoneIdentityCheckApplies } from "../lib/iphoneIdentity";
import {
  asHl,
  asHr,
  asYfy,
  useSession,
  type BluetrumSession,
  type HrSession,
  type HuilianSession,
  type Session,
  type YfySession,
} from "../session";
import { BLUETRUM_DOCS_URL, bluetrumCapabilities } from "../components/BluetrumExtras";
import { SERIAL_MAX_LEN, YFY_NVKEY } from "../lib/yfy";
import { HR_SERIAL_MAX_LEN } from "../lib/hr";
import { Button, Card } from "../components/ui";
import { ProductRender } from "../components/Earbuds";
import { ChipBadge, ChipLogo } from "../components/Chipset";
import { IPhoneIdentityCard } from "../components/IPhoneIdentityCard";
import { describeSession } from "../deviceView";
import { copyText, cx, hex16 } from "../util";
import { useI18n, type I18nContextValue } from "../i18n";

const NAME_MAX = 32;
const PRINTABLE = /^[\x20-\x7e]*$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

function serialValidationError(
  raw: string,
  maxLen: number,
  t: I18nContextValue["t"],
): string | null {
  const trimmed = raw.trim();
  if (!trimmed.length) return null;
  if (!PRINTABLE.test(trimmed)) {
    return t("identity.serialAsciiErr");
  }
  if (trimmed.length > maxLen) {
    return t("identity.serialTooLong", { max: maxLen });
  }
  return null;
}

function decode(bytes: Uint8Array | null | undefined): string {
  if (!bytes) return "";
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return new TextDecoder().decode(bytes.slice(0, end)).trim();
}

function CopyButton({ label, value }: { label: string; value: string }) {
  const { toast } = useSession();
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={`${t("common.copy")} ${label}`}
      title={`${t("common.copy")} ${label}`}
      onClick={async () => {
        if (await copyText(value))
          toast({ tone: "info", title: t("identity.copiedToast", { label }) });
      }}
    >
      <Copy size={14} />
    </button>
  );
}

function ReadOnlyRow({ label, value, tag }: { label: string; value: string | null; tag?: string }) {
  return (
    <div className="flex items-center gap-3 py-2.5">
      <Lock size={13} className="flex-none text-ink-3" />
      <div className="min-w-0 flex-1">
        <div className="text-[12.5px] text-ink-3">
          {label} {tag && <span className="font-mono text-[11px] opacity-70">{tag}</span>}
        </div>
        <div className="truncate font-mono text-[13.5px] text-ink">{value ?? "—"}</div>
      </div>
      {value && <CopyButton label={label} value={value} />}
    </div>
  );
}

/** Chipset-agnostic “passport” with the Share QC Card entry point. */
function PassportCard({ session }: { session: Session }) {
  const { setQcOpen } = useSession();
  const { t } = useI18n();
  const v = describeSession(session);
  const b = v.battery;
  const pct = (n: number | null) => (n === null ? "—" : `${n}%`);
  return (
    <Card
      icon={IdCard}
      eyebrow={t("identity.passportEyebrow")}
      title={v.modelName}
      actions={
        <Button size="sm" variant="teal" icon={Share2} onClick={() => setQcOpen(true)}>
          {t("hero.shareQcCard")}
        </Button>
      }
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <div className="relative mx-auto flex-none sm:mx-0">
          <ProductRender src={v.image} alt="" size={120} />
          <ChipLogo family={v.family} src={v.chipIcon} size={28} className="absolute right-0.5 bottom-2.5 ring-[3px] ring-surface" />
        </div>
        <dl className="kv min-w-0 flex-1">
          <dt>{t("identity.chipset")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <ChipBadge
              family={v.family}
              icon={v.chipIcon}
              label={
                v.chipset === "huilian"
                  ? t("chipset.huilian")
                  : v.chipset === "hr"
                    ? t("chipset.hr")
                    : v.chipset === "bluetrum"
                      ? t("chipset.bluetrum")
                      : t("chipset.tigerbuilder")
              }
              className="!font-sans"
            />
            <span>{v.chipLabel}</span>
          </dd>
          <dt>{t("identity.firmware")}</dt>
          <dd>{v.firmware ?? "—"}</dd>
          {v.sdk && (
            <>
              <dt>{t("identity.sdk")}</dt>
              <dd>{v.sdk}</dd>
            </>
          )}
          {v.buildDate && (
            <>
              <dt>{t("identity.built")}</dt>
              <dd>{v.buildDate}</dd>
            </>
          )}
          {v.mac && (
            <>
              <dt>{t("identity.btAddress")}</dt>
              <dd>{v.mac}</dd>
            </>
          )}
          <dt>{t("identity.battery")}</dt>
          <dd>
            {v.chipset === "bluetrum"
              ? t("bt.batteryNotOverSppShort")
              : v.singleUnit
                ? `${t("common.headphones")} ${pct(b.right ?? b.left ?? b.primary)}`
                : b.hasLR
                  ? `${t("common.left")} ${pct(b.left)} · ${t("common.right")} ${pct(b.right)} · ${t("common.case")} ${pct(b.case)}`
                  : `${t("common.primary")} ${pct(b.primary)} · ${t("common.partner")} ${pct(b.partner)}${b.case !== null ? ` · ${t("common.case")} ${pct(b.case)}` : ""}`}
          </dd>
        </dl>
      </div>
      <div className="mt-4 flex items-center gap-2 text-[12.5px] text-ink-3">
        <CircleCheck size={14} className="text-ok" /> {v.verifiedLabel}
        {v.isDemo && <span className="badge badge-warn ml-1">{t("identity.demoData")}</span>}
      </div>
    </Card>
  );
}

const utf8Length = (s: string) => new TextEncoder().encode(s).length;

function NameCard({
  current,
  onSave,
  pending,
  eyebrow,
  limitUnit = "chars",
  mismatch = false,
  altName = null,
  verified = false,
  resetKey,
}: {
  current: string | null;
  onSave: (name: string) => Promise<boolean>;
  pending?: boolean;
  eyebrow: string;
  /** How the 1–32 limit is counted. YFY stores raw UTF-8, so it counts bytes. */
  limitUnit?: "chars" | "bytes";
  /** The earbuds hold name copies that disagree; allow re-writing the same name. */
  mismatch?: boolean;
  /** Another stored copy's value, shown while copies disagree. */
  altName?: string | null;
  /** A successful save was confirmed by reading the name back. */
  verified?: boolean;
  /** Reset local saved feedback when switching sessions. */
  resetKey?: string | number;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(current ?? "");
  const [savedName, setSavedName] = useState<string | null>(null);
  useEffect(() => {
    setName(current ?? "");
  }, [current]);
  useEffect(() => {
    setSavedName(null);
  }, [resetKey]);
  const trimmed = name.trim();
  const used = limitUnit === "bytes" ? utf8Length(trimmed) : trimmed.length;
  const hasControlChars = CONTROL_CHARS.test(trimmed);
  const invalid = trimmed.length === 0 || used > NAME_MAX || hasControlChars;
  const sameAsStored = trimmed === current;
  const blocked = invalid || (sameAsStored && !mismatch);
  const reapply = sameAsStored && mismatch;

  const save = async () => {
    if (blocked || pending) return;
    const ok = await onSave(trimmed);
    setSavedName(ok ? trimmed : null);
  };

  return (
    <Card icon={Tag} eyebrow={eyebrow} title={t("identity.btNameTitle")}>
      <div className="well mb-5 px-4 py-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="eyebrow">{t("identity.storedName")}</span>
          {mismatch && (
            <span className="badge badge-warn" title={t("identity.outOfSyncTitle")}>
              {t("identity.outOfSync")}
            </span>
          )}
        </div>
        <div className="truncate text-[20px] font-medium tracking-[-0.01em]">
          {current ?? <span className="text-ink-3">{t("identity.notSet")}</span>}
        </div>
        {mismatch && altName && altName !== current && (
          <div className="mt-1.5 truncate text-[12.5px] text-ink-3">
            {t("identity.anotherCopyReads")}{" "}
            <span className="font-mono text-ink-2">{altName}</span>
          </div>
        )}
      </div>
      <label htmlFor="name-input" className="mb-2 flex items-center justify-between text-[13px]">
        <span className="font-medium text-ink-2">{t("identity.newName")}</span>
        <span className={cx("font-mono text-[12px] tabular-nums", used > NAME_MAX ? "text-bad" : "text-ink-3")}>
          {used}/{NAME_MAX}
          {limitUnit === "bytes" && ` ${t("identity.bytesUnit")}`}
        </span>
      </label>
      <div className="flex gap-2">
        <input
          id="name-input"
          className="input"
          value={name}
          placeholder="AirPods Pro"
          maxLength={NAME_MAX + 4}
          autoComplete="off"
          aria-invalid={name.length > 0 && invalid}
          onChange={(e) => {
            setName(e.target.value);
            setSavedName(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !blocked && !pending) void save();
          }}
        />
        <Button variant="primary" loading={pending} disabled={blocked} onClick={() => void save()}>
          {reapply ? t("identity.reapply") : t("identity.rename")}
        </Button>
      </div>
      {hasControlChars ? (
        <p className="mt-2 text-[12.5px] text-bad">
          {t("identity.nameControlErr")}
        </p>
      ) : used > NAME_MAX ? (
        <p className="mt-2 text-[12.5px] text-bad">
          {t("identity.nameTooLong", {
            max: NAME_MAX,
            unit:
              limitUnit === "bytes"
                ? t("identity.unitByte")
                : t("identity.unitChar"),
          })}
        </p>
      ) : savedName !== null && !mismatch ? (
        <div className="notice notice-ok mt-4">
          <CircleCheck size={17} className="mt-0.5 flex-none" />
          <span>
            {verified ? (
              <>
                {t("identity.verifiedReadBack")}{" "}
                <span className="font-medium">{savedName}</span>.{" "}
              </>
            ) : (
              t("identity.savedPrefix")
            )}
            {t("identity.forgetRepairHint")}
          </span>
        </div>
      ) : mismatch ? (
        <div className="notice notice-warn mt-4">
          <TriangleAlert size={17} className="mt-0.5 flex-none" />
          <span>
            {t("identity.nameMismatchNotice")}{" "}
            {reapply
              ? t("identity.reapplyHint")
              : t("identity.saveAllCopiesHint")}
          </span>
        </div>
      ) : (
        <p className="mt-2 text-[12.5px] text-ink-3">
          {t("identity.nameHelp")}{" "}
          {limitUnit === "bytes"
            ? t("identity.nameHelpBytes", { max: NAME_MAX })
            : t("identity.nameHelpChars", { max: NAME_MAX })}
        </p>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* YFY                                                                 */
/* ------------------------------------------------------------------ */

function YfyIdentity({ session }: { session: YfySession }) {
  const { act, patchInfo, pending } = useSession();
  const { t } = useI18n();
  const [serial, setSerial] = useState("");
  const [serialResult, setSerialResult] = useState<{ serial: string; synced: boolean } | null>(null);
  const [currentName, setCurrentName] = useState<string | null>(session.info.bluetoothName);

  const sessionId = session.id;
  useEffect(() => {
    setSerial(session.info.serial ?? "");
    setSerialResult(null);
    let cancelled = false;
    session.yfy
      .readCustomNvkey(YFY_NVKEY.BT_DEVICE_NAME)
      .then((bytes) => {
        if (!cancelled) setCurrentName(decode(bytes) || session.info.bluetoothName);
      })
      .catch(() => {
        if (!cancelled) setCurrentName((prev) => prev ?? session.info.bluetoothName);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]); // re-read only when a new session starts

  const { info } = session;
  const [restoreOffer, setRestoreOffer] = useState(() => loadIdentity());
  const drift = identityDrift(restoreOffer, currentName, info.serial ?? null);
  const restoreIdentity = async () => {
    if (!drift) return;
    if (drift.name && !(await saveName(drift.name))) return;
    if (drift.serial) {
      const res = await act("serial", (s) => asYfy(s).yfy.setSerial(drift.serial!), { errorTitle: t("identity.serialRestoreFailed") });
      if (!res) return;
      setSerial(res.serial);
      setSerialResult({ serial: res.serial, synced: res.syncedBothBuds });
      patchInfo({ serial: res.serial });
    }
    clearIdentity();
    setRestoreOffer(null);
  };
  const trimmed = serial.trim();
  const serialError = serialValidationError(serial, SERIAL_MAX_LEN, t);
  const serialInvalid = trimmed.length === 0 || serialError !== null;
  const serialUnchanged = trimmed === (info.serial ?? "");

  const writeSerial = async () => {
    const res = await act("serial", (s) => asYfy(s).yfy.setSerial(trimmed), { errorTitle: t("identity.serialWriteFailed") });
    if (res) {
      setSerialResult({ serial: res.serial, synced: res.syncedBothBuds });
      patchInfo({ serial: res.serial });
    }
  };

  const saveName = async (name: string) => {
    const ok = await act(
      "btname",
      async (s) => {
        // The backend throws when read-back fails; a plain `false` means the write itself was refused.
        const res: unknown = await asYfy(s).yfy.setBluetoothName(name);
        if (res === false) throw new Error(t("identity.renameRefused"));
        return true;
      },
      { errorTitle: t("identity.renameFailed") }
    );
    if (ok) {
      setCurrentName(name);
      patchInfo({ bluetoothName: name, nameMismatch: false });
      return true;
    }
    return false;
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {drift && (
        <div className="notice notice-warn lg:col-span-2">
          <History size={17} className="mt-0.5 flex-none" />
          <div className="flex flex-1 flex-wrap items-center justify-between gap-3">
            <span>
              {t("identity.driftNotice")}
              {drift.name && (
                <>
                  {" "}{t("identity.driftCalled")}{" "}
                  <span className="font-medium text-ink">{drift.name}</span>
                  {currentName ? (
                    <>
                      {" "}{t("identity.driftNow")}{" "}
                      <span className="font-mono">{currentName}</span>
                    </>
                  ) : null}
                </>
              )}
              {drift.serial && (
                <>
                  {drift.name ? "; " : " — "}
                  {t("identity.driftSerialWas")}{" "}
                  <span className="font-mono">{drift.serial}</span>
                </>
              )}
              .
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => { clearIdentity(); setRestoreOffer(null); }}>
                {t("identity.keepNew")}
              </Button>
              <Button size="sm" variant="primary" onClick={() => void restoreIdentity()} loading={Boolean(pending.btname || pending.serial)}>
                {t("common.restore")}
              </Button>
            </div>
          </div>
        </div>
      )}
      <Card icon={Fingerprint} eyebrow={`NVKEY ${hex16(YFY_NVKEY.SERIAL_MAIN)}`} title={t("identity.serialNumber")}>
        <div className="well mb-5 flex items-center gap-3 px-4 py-4">
          <div className="min-w-0 flex-1">
            <div className="eyebrow mb-2">{t("identity.currentSerial")}</div>
            <div className="font-mono text-[24px] leading-none tracking-[0.04em] break-all">{info.serial ?? "—"}</div>
          </div>
          {info.serial && <CopyButton label={t("identity.serialNumber")} value={info.serial} />}
        </div>

        <label htmlFor="serial-input" className="mb-2 flex items-center justify-between text-[13px]">
          <span className="font-medium text-ink-2">{t("identity.newSerial")}</span>
          <span
            className={cx("font-mono text-[12px] tabular-nums", trimmed.length > SERIAL_MAX_LEN ? "text-bad" : "text-ink-3")}
          >
            {trimmed.length}/{SERIAL_MAX_LEN}
          </span>
        </label>
        <div className="flex gap-2">
          <input
            id="serial-input"
            className="input font-mono tracking-[0.04em]"
            value={serial}
            maxLength={SERIAL_MAX_LEN + 4}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={serial.length > 0 && serialInvalid}
            onChange={(e) => {
              setSerial(e.target.value.toUpperCase());
              setSerialResult(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !serialInvalid && !serialUnchanged && !pending.serial) void writeSerial();
            }}
          />
          <Button
            variant="primary"
            loading={pending.serial}
            disabled={serialInvalid || serialUnchanged}
            onClick={() => void writeSerial()}
          >
            {t("common.write")}
          </Button>
        </div>
        {serialError ? (
          <p className="mt-2 text-[12.5px] text-bad">{serialError}</p>
        ) : (
          <p className="mt-2 text-[12.5px] text-ink-3">
            {t("identity.serialHelpYfy", { max: SERIAL_MAX_LEN })}
          </p>
        )}

        {serialResult && (
          <div className="notice notice-ok mt-4">
            <CircleCheck size={17} className="mt-0.5 flex-none" />
            <div>
              <div className="font-medium">
                {t("identity.verifiedReadBack")}{" "}
                <span className="font-mono">{serialResult.serial}</span>
              </div>
              <div className="mt-0.5 opacity-85">
                {serialResult.synced
                  ? t("identity.serialSynced")
                  : t("identity.serialNotSynced")}
                {t("identity.serialIosHint")}
              </div>
            </div>
          </div>
        )}

        <div className="mt-5 divide-y divide-line border-t border-line">
          <ReadOnlyRow label={t("identity.serialLeftHw")} value={info.serialLeft} tag={hex16(YFY_NVKEY.SERIAL_LEFT)} />
          <ReadOnlyRow label={t("identity.serialRightHw")} value={info.serialRight} tag={hex16(YFY_NVKEY.SERIAL_RIGHT)} />
          <ReadOnlyRow label={t("identity.modelNumber")} value={info.modelNumber} tag={hex16(YFY_NVKEY.MODEL_NUMBER)} />
        </div>

        <div className="notice notice-warn mt-5">
          <TriangleAlert size={17} className="mt-0.5 flex-none" />
          <span>
            {t("identity.serialBackupWarn")}{" "}
            <span className="font-mono">{info.serial ?? "—"}</span>
          </span>
        </div>
      </Card>

      <div className="grid grid-cols-1 content-start gap-6">
        <PassportCard session={session} />
        <NameCard
          current={currentName}
          onSave={saveName}
          pending={pending.btname}
          eyebrow={`NVKEY ${hex16(YFY_NVKEY.BT_DEVICE_NAME)}`}
          limitUnit="bytes"
          mismatch={info.nameMismatch === true}
          altName={info.bluetoothName}
          verified
          resetKey={session.id}
        />
      </div>

      {/* Verified on Pro 3 V7 TB (S865) only; other AB157x models are not offered it. */}
      {iphoneIdentityCheckApplies(describeSession(session).model?.yfyProject) && (
        <IPhoneIdentityCard session={session} className="lg:col-span-2" />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Huilian                                                             */
/* ------------------------------------------------------------------ */

function HuilianIdentity({ session }: { session: HuilianSession }) {
  const { act, patchHlInfo, pending } = useSession();
  const { t } = useI18n();
  const { info } = session;

  const saveName = async (name: string) => {
    const ok = await act(
      "hlName",
      async (s) => {
        await asHl(s).hl.setBluetoothName(name);
        return true;
      },
      { errorTitle: t("identity.renameFailed") }
    );
    if (ok) {
      patchHlInfo({ bluetoothName: name });
      return true;
    }
    return false;
  };

  const caps: Array<[string, boolean]> = [
    [t("controls.ancOn"), info.supportsAnc],
    [t("controls.adaptive"), info.supportsAdaptive],
    [t("controls.spatialAudio"), info.supportsSpatial],
    [t("tabs.eq"), info.supportsEq],
  ];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card icon={Fingerprint} eyebrow="StarFun · command 0x51" title={t("identity.serialNumber")}>
        <div className="well mb-5 flex items-center gap-3 px-4 py-4">
          <div className="min-w-0 flex-1">
            <div className="eyebrow mb-2">{t("identity.currentSerial")}</div>
            <div className="font-mono text-[24px] leading-none tracking-[0.04em] break-all">{info.serial || "—"}</div>
          </div>
          {info.serial && <CopyButton label={t("identity.serialNumber")} value={info.serial} />}
        </div>
        <p className="text-[12.5px] leading-relaxed text-ink-3">
          {t("identity.hlSerialReadOnly")}
        </p>
        <div className="mt-4 divide-y divide-line border-t border-line">
          <ReadOnlyRow label={t("identity.chip")} value={info.chipModel || null} tag="0x03" />
          <ReadOnlyRow label={t("identity.productModel")} value={info.productModel || null} tag="0x04" />
          <ReadOnlyRow label={t("identity.firmware")} value={info.firmwareVersion || null} tag="0x05" />
          <ReadOnlyRow label={t("identity.btAddress")} value={info.btAddress || null} tag="0x06" />
          <ReadOnlyRow label={t("identity.productType")} value={info.productType ? `0x${info.productType}` : null} tag="0x08" />
        </div>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {caps.map(([label, on]) => (
            <span key={label} className={cx("badge", on ? "badge-ok" : "")}>
              {on ? <CircleCheck size={12} /> : null}
              {label}
              {!on && <span className="opacity-70">n/a</span>}
            </span>
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 content-start gap-6">
        <PassportCard session={session} />
        <NameCard
          current={info.bluetoothName || null}
          onSave={saveName}
          pending={pending.hlName}
          eyebrow="StarFun · command 0x64"
          resetKey={session.id}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* HR (BullSuper AT+SN / AT+SNL / AT+SNR)                              */
/* ------------------------------------------------------------------ */

function HrIdentity({ session }: { session: HrSession }) {
  const { act, patchHrInfo, pending, toast } = useSession();
  const { t } = useI18n();
  const { info } = session;
  const [sn, setSn] = useState(info.serial);
  const [snL, setSnL] = useState(info.serialLeft);
  const [snR, setSnR] = useState(info.serialRight);
  const [savedNotice, setSavedNotice] = useState<{
    tone: "ok" | "warn";
    text: string;
  } | null>(null);

  useEffect(() => {
    setSavedNotice(null);
  }, [session.id]);

  useEffect(() => {
    setSn(info.serial);
    setSnL(info.serialLeft);
    setSnR(info.serialRight);
  }, [session.id, info.serial, info.serialLeft, info.serialRight]);

  const snErr = serialValidationError(sn, HR_SERIAL_MAX_LEN, t);
  const snLErr = serialValidationError(snL, HR_SERIAL_MAX_LEN, t);
  const snRErr = serialValidationError(snR, HR_SERIAL_MAX_LEN, t);
  const valid = (v: string) =>
    v.trim().length > 0 && serialValidationError(v, HR_SERIAL_MAX_LEN, t) === null;

  const finishSerialWrite = (
    label: string,
    requested: string,
    readback: string,
  ) => {
    if (readback === requested) {
      setSavedNotice({
        tone: "ok",
        text: t("identity.hrSerialVerified", { label, val: readback }),
      });
    } else {
      setSavedNotice({
        tone: "warn",
        text: t("identity.hrSerialMismatch", {
          label,
          actual: readback,
          expected: requested,
        }),
      });
    }
  };

  const writeCaseSn = async () => {
    const requested = sn.trim();
    const res = await act("hrSn", (s) => asHr(s).hr.setSerial(requested), {
      errorTitle: t("identity.serialWriteFailed"),
    });
    if (res) {
      patchHrInfo({ serial: res });
      finishSerialWrite(t("identity.caseSerialLabel"), requested, res);
    }
  };
  const writeLeftSn = async () => {
    const requested = snL.trim();
    const res = await act("hrSnL", (s) => asHr(s).hr.setSerialLeft(requested), {
      errorTitle: t("identity.serialWriteFailed"),
    });
    if (res) {
      patchHrInfo({ serialLeft: res });
      finishSerialWrite(t("identity.leftBudSerialLabel"), requested, res);
    }
  };
  const writeRightSn = async () => {
    const requested = snR.trim();
    const res = await act("hrSnR", (s) => asHr(s).hr.setSerialRight(requested), {
      errorTitle: t("identity.serialWriteFailed"),
    });
    if (res) {
      patchHrInfo({ serialRight: res });
      finishSerialWrite(t("identity.rightBudSerialLabel"), requested, res);
    }
  };

  const saveName = async (name: string) => {
    const confirmed = await act(
      "hrName",
      (s) => asHr(s).hr.setBluetoothName(name),
      { errorTitle: t("identity.renameFailed") },
    );
    if (!confirmed) return false;
    patchHrInfo({ bluetoothName: confirmed });
    if (confirmed !== name) {
      toast({
        tone: "warning",
        title: t("identity.hrReadbackDiffTitle"),
        body: t("identity.hrReadbackDiffBody", { name: confirmed }),
      });
      return false;
    }
    return true;
  };

  const devInfoRows: Array<{ label: string; value: string | null; tag: string }> = [
    { label: t("identity.productModel"), value: info.productModel, tag: "PRO=" },
    { label: t("identity.manufacturer"), value: info.manufacturer, tag: "MANU=" },
    { label: t("identity.earbudHw"), value: info.hardwareVersion, tag: "HD=" },
    { label: t("identity.caseHw"), value: info.caseHardwareVersion, tag: "CHGHD=" },
    { label: t("identity.caseFw"), value: info.caseSoftwareVersion, tag: "CHGSF=" },
    { label: t("identity.otaVersion"), value: info.otaVersion, tag: "VER=" },
  ].filter((r) => Boolean(r.value));

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card icon={Fingerprint} eyebrow="BullSuper AT · SN / SNL / SNR" title={t("identity.serialNumbers")}>
        <div className="well mb-5 flex items-center gap-3 px-4 py-4">
          <div className="min-w-0 flex-1">
            <div className="eyebrow mb-2">{t("identity.currentCaseSerial")}</div>
            <div className="font-mono text-[24px] leading-none tracking-[0.04em] break-all">{info.serial || "—"}</div>
          </div>
          {info.serial && <CopyButton label={t("identity.caseSerialLabel")} value={info.serial} />}
        </div>

        <div className="grid gap-4">
          <div>
            <label htmlFor="hr-sn" className="mb-1.5 flex items-center justify-between text-[13px]">
              <span className="font-medium text-ink-2">{t("identity.caseSerialLabel")}</span>
              <span
                className={cx(
                  "font-mono text-[12px] tabular-nums",
                  sn.trim().length > HR_SERIAL_MAX_LEN ? "text-bad" : "text-ink-3",
                )}
              >
                {sn.trim().length}/{HR_SERIAL_MAX_LEN}
              </span>
            </label>
            <div className="flex gap-2">
              <input
                id="hr-sn"
                className="input font-mono tracking-[0.04em]"
                value={sn}
                maxLength={HR_SERIAL_MAX_LEN + 4}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={sn.length > 0 && !valid(sn)}
                onChange={(e) => {
                  setSn(e.target.value.toUpperCase());
                  setSavedNotice(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && valid(sn) && sn.trim() !== info.serial && !pending.hrSn) void writeCaseSn();
                }}
              />
              <Button variant="primary" loading={pending.hrSn} disabled={!valid(sn) || sn.trim() === info.serial} onClick={() => void writeCaseSn()}>
                {t("common.write")}
              </Button>
            </div>
            {snErr && <p className="mt-1.5 text-[12px] text-bad">{snErr}</p>}
          </div>

          <div>
            <label htmlFor="hr-snl" className="mb-1.5 flex items-center justify-between text-[13px]">
              <span className="flex items-center gap-1.5 font-medium text-ink-2">
                {t("identity.leftBudSerialLabel")}
                {info.serialLeft && <CopyButton label={t("identity.leftBudSerialLabel")} value={info.serialLeft} />}
              </span>
              <span
                className={cx(
                  "font-mono text-[12px] tabular-nums",
                  snL.trim().length > HR_SERIAL_MAX_LEN ? "text-bad" : "text-ink-3",
                )}
              >
                {snL.trim().length}/{HR_SERIAL_MAX_LEN}
              </span>
            </label>
            <div className="flex gap-2">
              <input
                id="hr-snl"
                className="input font-mono tracking-[0.04em]"
                value={snL}
                maxLength={HR_SERIAL_MAX_LEN + 4}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={snL.length > 0 && !valid(snL)}
                onChange={(e) => {
                  setSnL(e.target.value.toUpperCase());
                  setSavedNotice(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && valid(snL) && snL.trim() !== info.serialLeft && !pending.hrSnL) void writeLeftSn();
                }}
              />
              <Button variant="secondary" loading={pending.hrSnL} disabled={!valid(snL) || snL.trim() === info.serialLeft} onClick={() => void writeLeftSn()}>
                {t("common.write")}
              </Button>
            </div>
            {snLErr && <p className="mt-1.5 text-[12px] text-bad">{snLErr}</p>}
          </div>

          <div>
            <label htmlFor="hr-snr" className="mb-1.5 flex items-center justify-between text-[13px]">
              <span className="flex items-center gap-1.5 font-medium text-ink-2">
                {t("identity.rightBudSerialLabel")}
                {info.serialRight && <CopyButton label={t("identity.rightBudSerialLabel")} value={info.serialRight} />}
              </span>
              <span
                className={cx(
                  "font-mono text-[12px] tabular-nums",
                  snR.trim().length > HR_SERIAL_MAX_LEN ? "text-bad" : "text-ink-3",
                )}
              >
                {snR.trim().length}/{HR_SERIAL_MAX_LEN}
              </span>
            </label>
            <div className="flex gap-2">
              <input
                id="hr-snr"
                className="input font-mono tracking-[0.04em]"
                value={snR}
                maxLength={HR_SERIAL_MAX_LEN + 4}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={snR.length > 0 && !valid(snR)}
                onChange={(e) => {
                  setSnR(e.target.value.toUpperCase());
                  setSavedNotice(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && valid(snR) && snR.trim() !== info.serialRight && !pending.hrSnR) void writeRightSn();
                }}
              />
              <Button variant="secondary" loading={pending.hrSnR} disabled={!valid(snR) || snR.trim() === info.serialRight} onClick={() => void writeRightSn()}>
                {t("common.write")}
              </Button>
            </div>
            {snRErr && <p className="mt-1.5 text-[12px] text-bad">{snRErr}</p>}
          </div>
        </div>

        <p className="mt-3 text-[12.5px] text-ink-3">
          {t("identity.serialHelpHr", { max: HR_SERIAL_MAX_LEN })}
        </p>

        {savedNotice && (
          <div className={cx("notice mt-4", savedNotice.tone === "ok" ? "notice-ok" : "notice-warn")}>
            {savedNotice.tone === "ok" ? (
              <CircleCheck size={17} className="mt-0.5 flex-none" />
            ) : (
              <TriangleAlert size={17} className="mt-0.5 flex-none" />
            )}
            <span>{savedNotice.text}</span>
          </div>
        )}

        {devInfoRows.length > 0 && (
          <div className="mt-5 divide-y divide-line border-t border-line">
            {devInfoRows.map((row) => (
              <ReadOnlyRow key={row.tag} label={row.label} value={row.value} tag={row.tag} />
            ))}
          </div>
        )}

        <div className="notice notice-warn mt-5">
          <TriangleAlert size={17} className="mt-0.5 flex-none" />
          <span>
            {t("identity.caseSerialBackupWarn")}{" "}
            <span className="font-mono">{info.serial || "—"}</span>
          </span>
        </div>
      </Card>

      <div className="grid grid-cols-1 content-start gap-6">
        <PassportCard session={session} />
        <NameCard
          current={info.bluetoothName || null}
          onSave={saveName}
          pending={pending.hrName}
          eyebrow="BullSuper AT · AT+CA="
          verified
          resetKey={session.id}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Bluetrum (Pro 3 SE): read-only telemetry                            */
/* ------------------------------------------------------------------ */

function BluetrumIdentity({ session }: { session: BluetrumSession }) {
  const { t } = useI18n();
  const { info } = session;
  const fot = info.fot;
  const hex16Code = (n: number) => `0x${n.toString(16).padStart(4, "0").toUpperCase()}`;
  const caps = bluetrumCapabilities(info);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div className="grid grid-cols-1 content-start gap-6">
        <PassportCard session={session} />
        <Card icon={BookOpen} eyebrow={t("bt.idNotExposedEyebrow")} title={t("bt.idNotExposedTitle")}>
          <ul className="grid gap-2">
            {(["bt.idNoSerial", "bt.idNoRename", "bt.idNoPopup"] as const).map((k) => (
              <li key={k} className="flex items-start gap-2.5 text-[13px] leading-snug text-ink-2">
                <Minus size={14} className="mt-0.5 flex-none text-ink-3" />
                {t(k)}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[12.5px] leading-relaxed text-ink-3">{t("bt.idNotExposedBody")}</p>
          <a
            href={BLUETRUM_DOCS_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] text-teal hover:underline"
          >
            {t("bt.idDocsLink")} <ExternalLink size={12} />
          </a>
        </Card>
      </div>

      <Card icon={Cpu} eyebrow="Bluetrum SPP · EQ?# · DR?# · ANC? · aec? · FOT 0x92" title={t("bt.idTelemetryTitle")}>
        <div className="divide-y divide-line">
          <ReadOnlyRow label={t("identity.firmware")} value={info.firmwareVersion} tag="DEV_VER" />
          {info.fotVersionCode !== null && (
            <ReadOnlyRow label={t("bt.idVersionCode")} value={hex16Code(info.fotVersionCode)} tag="u16" />
          )}
          <ReadOnlyRow label={t("bt.idSilicon")} value={info.chipModel} />
          <ReadOnlyRow
            label={t("bt.idEqProtocol")}
            value={`${info.eqCaps.protocolVersion === 1 ? "EQ1* · Q27" : "EQ0* · Q23"} · ${t("bt.idBands", { n: info.eqCaps.maxBands })}${info.eqCaps.ancEqSupported ? ` · ${t("bt.idAncEq")}` : ""}`}
            tag="EQ?#"
          />
          <ReadOnlyRow
            label={t("bt.idDrc")}
            value={info.drcCaps ? `DR${info.drcCaps.protocolVersion}* · ${t("bt.idBands", { n: info.drcCaps.bands })}` : null}
            tag="DR?#"
          />
          <ReadOnlyRow
            label={t("bt.idDualBudOta")}
            value={fot ? (fot.superTws ? "FOT_SUPER_TWS" : t("bt.idSingleBudOta")) : null}
            tag="DEV_FEATURE"
          />
          <ReadOnlyRow
            label={t("bt.idTwsLink")}
            value={info.twsConnected ? t("bt.twsLinked") : t("bt.twsNotLinked")}
            tag={fot ? "DEV_CONNECT_STA" : "EQ1*"}
          />
          {info.btAddress && <ReadOnlyRow label={t("identity.btAddress")} value={info.btAddress} tag="EDR_ADDR" />}
        </div>

        <div className="mt-5">
          <div className="eyebrow mb-2.5">{t("bt.idCapabilities")}</div>
          <div className="flex flex-wrap gap-1.5">
            {caps.map((c) => (
              <span
                key={c.key}
                className={cx("badge", c.on ? "badge-bt" : "opacity-60")}
                title={c.detail}
              >
                {c.on ? <CircleCheck size={12} /> : <Minus size={12} />}
                {t(c.labelKey)}
              </span>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}

export function IdentityTab() {
  const { session } = useSession();
  if (!session) return null;
  if (session.chipset === "huilian") return <HuilianIdentity session={session} />;
  if (session.chipset === "hr") return <HrIdentity session={session} />;
  if (session.chipset === "bluetrum") return <BluetrumIdentity session={session} />;
  return <YfyIdentity session={session} />;
}
