/**
 * Correction of head gestures in one test build: ULTRA v1.8T8 for Pro 2 V5.3 TB (S705). On some pairs
 * iOS does not recognise a straight nod (#76), because each earbud sits in the ear at another angle.
 * This build can turn the head movement that the earbuds send to the iPhone.
 *
 * It is a write to setting 33 with values that setting does not have. No other firmware knows them, so
 * `YfyDevice.nodCommand` sends them to this build only. In front of the usual answer the earbuds send a
 * report, `0D 43`. Everything is kept in RAM: in the case, or switched off, it is gone.
 */

/** What can be set. Angles in degrees, by the line on the wearer's own clock: 12:30 to 6:30 is +15. */
export interface NodSetting {
  /** The earbuds find out by themselves how they sit. */
  upright: boolean;
  left: number;
  right: number;
}

export interface NodReport extends NodSetting {
  /** The main earbud: it answers, and it is the one that sends head movement to the iPhone. */
  side: "left" | "right";
  /** `upright` knows where down is. Until then the movement goes out unchanged, whatever the angle. */
  settled: boolean;
  /** Movements this earbud changed since the last command of any kind. */
  changed: number;
}

export const NOD_OFF: NodSetting = { upright: false, left: 0, right: 0 };
export const NOD_MAX = 60;
export const NOD_STEP = 5;

export const NOD_SETTING_ID = 33;
/** Changes nothing, only answers. The answering earbud also passes its values to the other one again. */
export const NOD_ASK = 0xc0;

const REPORT = [0x0d, 0x43, 0x01];
const SETTLED = 8;
const ZERO = { right: 0x4c, left: 0x6c };

/** Whether the earbuds run the one build that knows these commands. */
export const isNodTestBuild = (version: string | null | undefined): boolean =>
  /^V?310\.1\.705\.59\.ULTRA\.v1\.8T8$/i.test(version?.trim() ?? "");

/** The command for each part that is given: upright, then right, then left. */
export function nodCommands(change: Partial<NodSetting>): number[] {
  const angle = (side: "left" | "right") => {
    const degrees = change[side];
    if (degrees === undefined) return [];
    if (Math.abs(degrees) > NOD_MAX || degrees % NOD_STEP !== 0) throw new Error(`No such angle: ${degrees}`);
    return [ZERO[side] + degrees / NOD_STEP];
  };
  const upright = change.upright === undefined ? [] : [change.upright ? 0x81 : 0x80];
  return [...upright, ...angle("right"), ...angle("left")];
}

/** The part of `wanted` that the earbuds do not have. */
export function nodDifference(wanted: NodSetting, held: NodSetting): Partial<NodSetting> {
  const parts = (["upright", "right", "left"] as const).filter((part) => wanted[part] !== held[part]);
  return Object.fromEntries(parts.map((part) => [part, wanted[part]]));
}

export const isNodOff = (s: NodSetting): boolean => !s.upright && s.left === 0 && s.right === 0;

/** `0D 43 01 <side> <formula> <right> <left> <calm> <changed, 2 bytes>`, or null for anything else. */
export function parseNodReport(payload: Uint8Array): NodReport | null {
  if (payload.length < 10 || REPORT.some((byte, i) => payload[i] !== byte)) return null;
  const signed = (byte: number) => (byte << 24) >> 24;
  return {
    side: payload[3] === 0 ? "left" : "right",
    upright: payload[4] === 1,
    right: signed(payload[5]),
    left: signed(payload[6]),
    settled: payload[7] >= SETTLED,
    changed: payload[8] | (payload[9] << 8),
  };
}
