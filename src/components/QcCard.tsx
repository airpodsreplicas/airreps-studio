import { useEffect, useState } from "react";
import { ClipboardCopy, Download, ImageDown, ShieldCheck, TriangleAlert } from "lucide-react";
import { useSession, type Session } from "../session";
import { describeSession, type DeviceView } from "../deviceView";
import { Button, Modal, Spinner } from "./ui";
import { copyText } from "../util";
import { CHIP_THEME } from "./Chipset";
import { LOGO_256 } from "../brand";
import { useI18n } from "../i18n";

/* ------------------------------------------------------------------ */
/* Canvas renderer                                                     */
/* ------------------------------------------------------------------ */

const W = 1200;
const H = 675;
const SCALE = 2;
const FONT = `"Geist", -apple-system, "SF Pro Display", "Segoe UI", system-ui, sans-serif`;
const MONO = `"Geist Mono", ui-monospace, "SF Mono", Menlo, monospace`;
const SITE = "studio.airpodsreplicas.com";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Couldn’t load ${src}`));
    img.src = src;
  });
}

function setSpacing(ctx: CanvasRenderingContext2D, px: number) {
  (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`;
}

function fit(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

function batteryTone(v: number | null): string {
  if (v === null) return "#4a4a48";
  return v <= 20 ? "#f2555a" : v <= 35 ? "#f0b44c" : "#5fcf8f";
}

async function renderQcCard(view: DeviceView, when: Date): Promise<HTMLCanvasElement> {
  try {
    await Promise.all([
      document.fonts?.load(`600 40px ${FONT}`),
      document.fonts?.load(`500 20px ${MONO}`),
      document.fonts?.load(`400 14px ${FONT}`),
    ]);
  } catch {
    // system fallback fonts are fine
  }
  const [logo, product, chipLogo] = await Promise.all([
    loadImage(LOGO_256).catch(() => null),
    loadImage(view.image).catch(() => null),
    loadImage(view.chipIcon).catch(() => null),
  ]);
  const theme = CHIP_THEME[view.family];
  const accent = theme.rgb.replace(/ /g, ",");

  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable in this browser.");
  ctx.scale(SCALE, SCALE);

  // Card body with rounded corners
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, W, H, 40);
  ctx.clip();
  ctx.fillStyle = "#0f0f10";
  ctx.fillRect(0, 0, W, H);
  const g1 = ctx.createRadialGradient(170, -40, 0, 170, -40, 640);
  g1.addColorStop(0, "rgba(92,169,190,0.26)");
  g1.addColorStop(1, "rgba(92,169,190,0)");
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, W, H);
  const g2 = ctx.createRadialGradient(1160, 740, 0, 1160, 740, 660);
  g2.addColorStop(0, "rgba(236,100,93,0.22)");
  g2.addColorStop(1, "rgba(236,100,93,0)");
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, W, H);
  // top brand hairline
  const hair = ctx.createLinearGradient(0, 0, W, 0);
  hair.addColorStop(0, "rgba(92,169,190,0.9)");
  hair.addColorStop(1, "rgba(236,100,93,0.9)");
  ctx.fillStyle = hair;
  ctx.fillRect(0, 0, W, 3);
  ctx.restore();
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(0.75, 0.75, W - 1.5, H - 1.5, 40);
  ctx.stroke();

  // Header: liquid-glass badge + wordmark
  if (logo) {
    ctx.save();
    ctx.shadowColor = "rgba(236,100,93,0.35)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 6;
    ctx.drawImage(logo, 52, 44, 60, 60);
    ctx.restore();
  }
  ctx.textBaseline = "alphabetic";
  ctx.font = `600 27px ${FONT}`;
  setSpacing(ctx, -0.5);
  const air = "AirReps";
  const airW = ctx.measureText(air).width;
  const tg = ctx.createLinearGradient(128, 0, 128 + airW, 0);
  tg.addColorStop(0, "#5ca9be");
  tg.addColorStop(1, "#ec645d");
  ctx.fillStyle = tg;
  ctx.fillText(air, 128, 75);
  ctx.fillStyle = "#f3f2ef";
  ctx.fillText("Studio", 128 + airW + 8, 75);
  ctx.font = `500 13px ${FONT}`;
  setSpacing(ctx, 2.2);
  ctx.fillStyle = "#8a8985";
  ctx.fillText("QC · AUTHENTICITY CARD", 129, 98);

  // Verified pill (top-right)
  const demo = view.isDemo;
  const pillText = demo
    ? "DEMO · SIMULATED"
    : view.chipset === "huilian"
      ? "HUILIAN VERIFIED"
      : view.chipset === "hr"
        ? "HR VERIFIED"
        : view.chipset === "bluetrum"
          ? "BLUETRUM VERIFIED"
          : "YFY VERIFIED";
  ctx.font = `600 14px ${FONT}`;
  setSpacing(ctx, 1.6);
  const pw = ctx.measureText(pillText).width + 58;
  const px = W - 52 - pw;
  const pc = demo ? [240, 180, 76] : [95, 207, 143];
  ctx.fillStyle = `rgba(${pc.join(",")},0.12)`;
  ctx.strokeStyle = `rgba(${pc.join(",")},0.45)`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(px, 50, pw, 44, 22);
  ctx.fill();
  ctx.stroke();
  // check / warning mark
  ctx.strokeStyle = `rgb(${pc.join(",")})`;
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (demo) {
    ctx.moveTo(px + 26, 62);
    ctx.lineTo(px + 26, 75);
    ctx.moveTo(px + 26, 82);
    ctx.lineTo(px + 26, 82.5);
  } else {
    ctx.moveTo(px + 19, 72);
    ctx.lineTo(px + 25, 78);
    ctx.lineTo(px + 35, 66);
  }
  ctx.stroke();
  ctx.fillStyle = demo ? "#f6cd82" : "#8fe3b2";
  ctx.fillText(pillText, px + 44, 77);

  // Product render with spotlight
  const cx = 300;
  const cy = 378;
  const spot = ctx.createRadialGradient(cx, cy, 0, cx, cy, 250);
  spot.addColorStop(0, "rgba(255,255,255,0.16)");
  spot.addColorStop(0.5, `rgba(${accent},0.10)`);
  spot.addColorStop(0.75, `rgba(${accent},0.04)`);
  spot.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = spot;
  ctx.beginPath();
  ctx.arc(cx, cy, 250, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `rgba(${accent},0.22)`;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.arc(cx, cy, 196, 0, Math.PI * 2);
  ctx.stroke();
  // floor shadow
  ctx.save();
  ctx.translate(cx, cy + 132);
  ctx.scale(1, 0.16);
  const fl = ctx.createRadialGradient(0, 0, 0, 0, 0, 150);
  fl.addColorStop(0, "rgba(0,0,0,0.7)");
  fl.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = fl;
  ctx.beginPath();
  ctx.arc(0, 0, 150, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (product) {
    const size = 380;
    const isSvg = view.image.toLowerCase().endsWith(".svg");
    if (isSvg) {
      // tint the black Apple glyph to a light silver
      const off = document.createElement("canvas");
      off.width = off.height = 512;
      const o = off.getContext("2d")!;
      o.drawImage(product, 56, 56, 400, 400);
      o.globalCompositeOperation = "source-in";
      o.fillStyle = "#e9e9ec";
      o.fillRect(0, 0, 512, 512);
      ctx.drawImage(off, cx - 150, cy - 150, 300, 300);
    } else {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.55)";
      ctx.shadowBlur = 30;
      ctx.shadowOffsetY = 16;
      ctx.drawImage(product, cx - size / 2, cy - size / 2 + 4, size, size);
      ctx.restore();
    }
  }

  // Right column: model + specs
  const x0 = 590;
  const colW = W - 52 - x0;
  ctx.font = `500 12.5px ${FONT}`;
  setSpacing(ctx, 2);
  ctx.fillStyle = "#7c7b77";
  ctx.fillText("MODEL", x0, 162);
  setSpacing(ctx, -1);
  let titleSize = 42;
  ctx.font = `600 ${titleSize}px ${FONT}`;
  while (ctx.measureText(view.modelName).width > colW && titleSize > 28) {
    titleSize -= 2;
    ctx.font = `600 ${titleSize}px ${FONT}`;
  }
  ctx.fillStyle = "#f3f2ef";
  ctx.fillText(fit(ctx, view.modelName, colW), x0, 208);

  // Chipset pill: yellow TigerBuilder / blue Huilian / teal HR, with the chip app logo
  const pillLabel = theme.name.toUpperCase();
  ctx.font = `600 12.5px ${FONT}`;
  setSpacing(ctx, 1.4);
  const chipPillW = ctx.measureText(pillLabel).width + 50;
  const chipPillY = 226;
  ctx.fillStyle = `rgba(${accent},0.12)`;
  ctx.strokeStyle = `rgba(${accent},0.5)`;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.roundRect(x0, chipPillY, chipPillW, 32, 16);
  ctx.fill();
  ctx.stroke();
  if (chipLogo) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x0 + 5, chipPillY + 5, 22, 22, 6.5);
    ctx.clip();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x0 + 5, chipPillY + 5, 22, 22);
    ctx.drawImage(chipLogo, x0 + 5, chipPillY + 5, 22, 22);
    ctx.restore();
  } else {
    ctx.fillStyle = theme.color;
    ctx.beginPath();
    ctx.arc(x0 + 16, chipPillY + 16, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = theme.text;
  ctx.fillText(pillLabel, x0 + 36, chipPillY + 21);
  ctx.font = `400 15px ${FONT}`;
  setSpacing(ctx, 0);
  ctx.fillStyle = "#a8a7a3";
  ctx.fillText(fit(ctx, view.chipLabel, colW - chipPillW - 14), x0 + chipPillW + 14, chipPillY + 21);

  const specs: Array<[string, string]> = view.chipset === "bluetrum"
    ? [
        ["FIRMWARE", view.firmware ?? "—"],
        ["EQ PROTOCOL", view.sdk ?? "—"],
        // Bluetrum's debug SPP protocol never exposes a serial or Bluetooth name.
        ["SERIAL", "Not exposed"],
        ["BT ADDRESS", view.mac ?? "Not reported"],
      ]
    : [
        ["FIRMWARE", view.firmware ?? "—"],
        view.chipset === "huilian"
          ? ["BT ADDRESS", view.mac ?? "—"]
          : view.chipset === "hr"
            ? ["PROTOCOL", "BullSuper AT"]
            : ["SDK", view.sdk ?? "—"],
        ["SERIAL", view.serial ?? "—"],
        [view.buildDate ? "BUILD DATE" : "BLUETOOTH NAME", view.buildDate ?? view.btName ?? "—"],
      ];
  const cellW = (colW - 24) / 2;
  specs.forEach(([label, value], i) => {
    const sx = x0 + (i % 2) * (cellW + 24);
    const sy = 274 + Math.floor(i / 2) * 92;
    ctx.fillStyle = "rgba(255,255,255,0.035)";
    ctx.strokeStyle = "rgba(255,255,255,0.07)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(sx, sy, cellW, 76, 16);
    ctx.fill();
    ctx.stroke();
    ctx.font = `500 11.5px ${FONT}`;
    setSpacing(ctx, 1.8);
    ctx.fillStyle = "#7c7b77";
    ctx.fillText(label, sx + 18, sy + 28);
    ctx.font = `500 19px ${MONO}`;
    setSpacing(ctx, 0);
    ctx.fillStyle = "#f3f2ef";
    ctx.fillText(fit(ctx, value, cellW - 36), sx + 18, sy + 57);
  });

  // Battery row. Bluetrum's SPP debug channel has no battery opcode, so its card shows
  // the TWS link instead of empty rings that look like a dead battery.
  const b = view.battery;
  const by = 470;
  if (view.chipset === "bluetrum") {
    const statusCells: Array<[string, string, boolean]> = [
      ["TWS LINK", view.linked ? "Both buds linked" : "Partner not linked", view.linked],
      ["BATTERY", "Not reported over SPP", false],
    ];
    const sw = (colW - 12 * (statusCells.length - 1)) / statusCells.length;
    statusCells.forEach(([label, value, good], i) => {
      const bx = x0 + i * (sw + 12);
      ctx.fillStyle = "rgba(255,255,255,0.035)";
      ctx.strokeStyle = "rgba(255,255,255,0.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, sw, 68, 16);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = good ? "#5fcf8f" : "#5a5a57";
      ctx.beginPath();
      ctx.arc(bx + 26, by + 34, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `500 11px ${FONT}`;
      setSpacing(ctx, 1.6);
      ctx.fillStyle = "#7c7b77";
      ctx.fillText(label, bx + 46, by + 28);
      ctx.font = `500 16px ${FONT}`;
      setSpacing(ctx, 0);
      ctx.fillStyle = good ? "#f3f2ef" : "#a8a7a3";
      ctx.fillText(fit(ctx, value, sw - 60), bx + 46, by + 51);
    });
  }
  const cells: Array<[string, number | null]> = view.chipset === "bluetrum"
    ? []
    : view.singleUnit
    ? [["Headphones", b.right ?? b.left ?? b.primary]]
    : b.hasLR
      ? [
          ["Left", b.left],
          ["Right", b.right],
          ["Case", b.case],
        ]
      : [
          ["Primary", b.primary],
          ["Partner", b.partner],
          ["Case", b.case],
        ];
  const bw = (colW - 12 * (cells.length - 1)) / Math.max(1, cells.length);
  cells.forEach(([label, v], i) => {
    const bx = x0 + i * (bw + 12);
    ctx.fillStyle = "rgba(255,255,255,0.035)";
    ctx.strokeStyle = "rgba(255,255,255,0.07)";
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, 68, 16);
    ctx.fill();
    ctx.stroke();
    // ring
    const rx = bx + 34;
    const ry = by + 34;
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.beginPath();
    ctx.arc(rx, ry, 17, 0, Math.PI * 2);
    ctx.stroke();
    if (v !== null) {
      ctx.strokeStyle = batteryTone(v);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(rx, ry, 17, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * v) / 100);
      ctx.stroke();
    }
    ctx.font = `500 11px ${FONT}`;
    setSpacing(ctx, 1.6);
    ctx.fillStyle = "#7c7b77";
    ctx.fillText(label.toUpperCase(), bx + 64, by + 28);
    ctx.font = `500 20px ${MONO}`;
    setSpacing(ctx, 0);
    ctx.fillStyle = v === null ? "#5a5a57" : "#f3f2ef";
    ctx.fillText(v === null ? "—" : `${v}%`, bx + 64, by + 52);
  });

  // Footer
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(52, 596);
  ctx.lineTo(W - 52, 596);
  ctx.stroke();
  ctx.font = `400 13.5px ${FONT}`;
  setSpacing(ctx, 0);
  ctx.fillStyle = demo ? "#f6cd82" : "#a8a7a3";
  const stamp = when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  ctx.fillText(
    demo
      ? `Simulated demo device, not a real QC result · ${stamp}`
      : `${view.verifiedLabel} · read live over Bluetooth · ${stamp}`,
    52,
    630
  );
  ctx.textAlign = "right";
  ctx.fillStyle = "#7c7b77";
  ctx.fillText(SITE, W - 52, 630);
  ctx.textAlign = "left";

  return canvas;
}

/* ------------------------------------------------------------------ */
/* Discord text                                                        */
/* ------------------------------------------------------------------ */

function specsText(view: DeviceView, session: Session): string {
  const b = view.battery;
  const battery = view.singleUnit
    ? `Headphones ${b.right ?? b.left ?? b.primary ?? "—"}%`
    : b.hasLR
      ? `L ${b.left ?? "—"}% · R ${b.right ?? "—"}% · Case ${b.case ?? "—"}%`
      : `Primary ${b.primary ?? "—"}% · Partner ${b.partner ?? "—"}%`;
  const lines = [
    `**AirReps QC Card · ${view.modelName}**`,
    `> **Chipset:** ${CHIP_THEME[view.family].name} (${view.chipLabel})`,
    `> **Firmware:** ${view.firmware ?? "unknown"}`,
  ];
  if (view.sdk) lines.push(`> **SDK:** ${view.sdk}${view.buildDate ? ` · built ${view.buildDate}` : ""}`);
  if (session.chipset === "huilian" && view.mac) lines.push(`> **BT address:** ${view.mac}`);
  if (session.chipset !== "bluetrum") lines.push(`> **Serial:** ${view.serial ?? "—"}`);
  if (view.btName) lines.push(`> **Bluetooth name:** ${view.btName}`);
  if (session.chipset === "bluetrum") {
    if (view.mac) lines.push(`> **BT address:** ${view.mac}`);
    lines.push(`> **TWS link:** ${view.linked ? "both buds linked" : "partner not linked"}`);
    lines.push("> **Battery:** not reported over Bluetrum SPP");
  } else {
    lines.push(`> **Battery:** ${battery}`);
  }
  lines.push(
    view.isDemo
      ? "> ⚠️ Demo device: simulated data, not a real QC result"
      : `> ✅ ${view.verifiedLabel} (read live over Bluetooth)`
  );
  lines.push("_Made with AirReps Studio_");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */

export function QcCardModal() {
  const { qcOpen, setQcOpen, session, toast } = useSession();
  const { t } = useI18n();
  const [png, setPng] = useState<{ url: string; blob: Blob } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const view = session ? describeSession(session) : null;
  const signature = view ? JSON.stringify(view) : "";

  useEffect(() => {
    if (!qcOpen || !view) return;
    let cancelled = false;
    let url: string | null = null;
    setPng(null);
    setError(null);
    renderQcCard(view, new Date())
      .then(
        (canvas) =>
          new Promise<Blob>((resolve, reject) =>
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png")
          )
      )
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPng({ url, blob });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      // Never render a revoked blob URL on the next open (it logs ERR_FILE_NOT_FOUND).
      setPng(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qcOpen, signature]);

  if (!session || !view) return null;
  const fileName = `airreps-qc-${(view.serial ?? view.modelName).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`;

  const download = () => {
    if (!png) return;
    const a = document.createElement("a");
    a.href = png.url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast({ tone: "success", title: t("qc.savedToast"), body: fileName });
  };

  const copyImage = async () => {
    if (!png) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png.blob })]);
      toast({ tone: "success", title: t("qc.imageCopied"), body: t("qc.imageCopiedBody") });
    } catch {
      toast({ tone: "warning", title: t("common.clipboardBlocked"), body: t("qc.useDownloadInstead") });
    }
  };

  const copySpecs = async () => {
    const ok = await copyText(specsText(view, session));
    toast(
      ok
        ? { tone: "success", title: t("qc.specsCopied"), body: t("qc.specsCopiedBody") }
        : { tone: "error", title: t("common.clipboardBlocked") }
    );
  };

  return (
    <Modal
      open={qcOpen}
      onClose={() => setQcOpen(false)}
      width={860}
      title={
        <span className="flex items-center gap-2">
          <ShieldCheck size={17} className="text-ok" /> {t("qc.title")}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" icon={ClipboardCopy} onClick={() => void copySpecs()}>
            {t("qc.copySpecs")}
          </Button>
          <Button variant="secondary" icon={ImageDown} disabled={!png} onClick={() => void copyImage()}>
            {t("qc.copyImage")}
          </Button>
          <Button variant="primary" icon={Download} disabled={!png} onClick={download}>
            {t("qc.downloadPng")}
          </Button>
        </>
      }
    >
      <p className="mb-4 text-[13.5px] leading-relaxed text-ink-2">
        {t("qc.desc")}
      </p>
      <div
        className="relative overflow-hidden rounded-[18px] border border-line bg-well"
        style={{ aspectRatio: `${W} / ${H}` }}
      >
        {png ? (
          <img src={png.url} alt={`QC card for ${view.modelName}`} className="size-full object-contain" />
        ) : error ? (
          <div className="grid size-full place-items-center px-6 text-center text-[13px] text-bad">{error}</div>
        ) : (
          <div className="grid size-full place-items-center text-ink-3">
            <Spinner size={20} />
          </div>
        )}
      </div>
      {view.isDemo && (
        <div className="notice notice-warn mt-4">
          <TriangleAlert size={16} className="mt-0.5 flex-none" />
          <span>{t("qc.demoNotice")}</span>
        </div>
      )}
    </Modal>
  );
}
