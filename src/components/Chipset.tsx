import type { CSSProperties } from "react";
import type { ChipsetFamily } from "../lib/models";
import { Glyph } from "./Earbuds";
import { cx } from "../util";

/**
 * Chipset brand system. Every surface that names a chipset uses these accents so
 * TigerBuilder (yellow) and Huilian (blue) units never look alike:
 *   TigerBuilder / Airoha → warm amber-yellow + FlyCC logo
 *   Huilian (StarFun)     → crisp sky-blue + StarFun logo
 *   HR (Airoha)           → neutral teal + BullSuper logo
 *   Bluetrum (Pro 3 SE)   → violet-indigo + Bluetrum "B" mark
 */
export interface ChipTheme {
  family: ChipsetFamily;
  /** Full label, e.g. "TigerBuilder · Airoha". */
  name: string;
  /** Short label, e.g. "TigerBuilder". */
  short: string;
  /** Companion phone app. */
  app: string;
  /** Accent hex (canvas drawing, inline styles). */
  color: string;
  /** Accent as an `r g b` triple for rgba() composition. */
  rgb: string;
  /** Lighter text tone that reads on dark surfaces. */
  text: string;
  /** `.badge-*` modifier. */
  badge: string;
  /** Solid dot utility. */
  dot: string;
  /** Tinted tile utilities (border + background). */
  tile: string;
  /** Rounded app-icon badge (`./chips/*.png`). */
  icon: string;
}

export const CHIP_THEME: Record<ChipsetFamily, ChipTheme> = {
  "airoha-yfy": {
    family: "airoha-yfy",
    name: "TigerBuilder · Airoha",
    short: "TigerBuilder",
    app: "FlyCC",
    color: "#f5b942",
    rgb: "245 185 66",
    text: "#f8cf7a",
    badge: "badge-tb",
    dot: "bg-tb",
    tile: "border-tb/25 bg-tb/[0.07]",
    icon: "./chips/flycc.png",
  },
  huilian: {
    family: "huilian",
    name: "Huilian · StarFun",
    short: "Huilian",
    app: "StarFun",
    color: "#4ea1ff",
    rgb: "78 161 255",
    text: "#8fc3ff",
    badge: "badge-hl",
    dot: "bg-hl",
    tile: "border-hl/25 bg-hl/[0.07]",
    icon: "./chips/starfun.png",
  },
  "airoha-hr": {
    family: "airoha-hr",
    name: "HR · Airoha",
    short: "HR",
    app: "BullSuper",
    color: "#5ca9be",
    rgb: "92 169 190",
    text: "#9bd6e6",
    badge: "badge-hr",
    dot: "bg-hr",
    tile: "border-hr/25 bg-hr/[0.07]",
    icon: "./chips/bullsuper.png",
  },
  bluetrum: {
    family: "bluetrum",
    name: "Bluetrum · SPP",
    short: "Bluetrum",
    app: "Bluetrum",
    color: "#8b5cf6",
    rgb: "139 92 246",
    text: "#c4b5fd",
    badge: "badge-bt",
    dot: "bg-bt",
    tile: "border-bt/25 bg-bt/[0.08]",
    icon: "./chips/bluetrum.svg",
  },
};

/** Map a live session chipset to its catalog family. */
export function familyOf(chipset: "yfy" | "huilian" | "hr" | "bluetrum"): ChipsetFamily {
  if (chipset === "huilian") return "huilian";
  if (chipset === "hr") return "airoha-hr";
  if (chipset === "bluetrum") return "bluetrum";
  return "airoha-yfy";
}

/** Small rounded chipset app logo (FlyCC / StarFun / BullSuper / Bluetrum). */
export function ChipLogo({
  family,
  src,
  size = 16,
  className,
  style,
}: {
  family: ChipsetFamily;
  src?: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <img
      src={src ?? CHIP_THEME[family].icon}
      alt=""
      width={size}
      height={size}
      draggable={false}
      className={cx("chip-logo", className)}
      style={{ width: size, height: size, ...style }}
    />
  );
}

/** Tinted pill: chip logo + chipset name in the family's accent. */
export function ChipBadge({
  family,
  label,
  icon,
  className,
}: {
  family: ChipsetFamily;
  label?: string;
  icon?: string;
  className?: string;
}) {
  const t = CHIP_THEME[family];
  return (
    <span className={cx("badge !pl-[3px]", t.badge, className)}>
      <ChipLogo family={family} src={icon} size={16} />
      {label ?? t.name}
    </span>
  );
}

/**
 * Small hardware icon: the Apple-style white SVG glyph (`model.iconSvg`) on a tile
 * tinted with the chipset accent, optionally with the chip logo tucked in the corner.
 */
export function ModelIcon({
  glyph,
  family,
  size = 40,
  logo = false,
  dim = false,
  className,
  label,
}: {
  glyph: string;
  family: ChipsetFamily;
  size?: number;
  logo?: boolean;
  dim?: boolean;
  className?: string;
  label?: string;
}) {
  const t = CHIP_THEME[family];
  return (
    <span
      className={cx(
        "relative grid flex-none place-items-center border shadow-[inset_0_1px_0_rgb(255_255_255/0.05)]",
        t.tile,
        dim && "opacity-55",
        className
      )}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3) }}
    >
      <Glyph src={glyph} label={label} width={size * 0.62} height={size * 0.62} className="text-[#ededf0]" />
      {logo && (
        <ChipLogo
          family={family}
          size={Math.max(14, Math.round(size * 0.36))}
          className="absolute -right-1 -bottom-1 ring-2 ring-surface"
        />
      )}
    </span>
  );
}
