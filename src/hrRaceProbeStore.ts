/**
 * What the HR card's read-only Airoha RACE probe found on the current connection, kept so
 * "Report a problem" can attach it: the chip name the Airoha SDK checks (NVKEY `0x1002`),
 * where it was read, and which update method Studio picked (or that it refused).
 *
 * In memory only, and tied to one session: never reported with a different connection.
 */

import type { HrFotaProbe } from "./lib/hrFota";

export interface HrRaceProbeSummary {
  chipName: string | null;
  chipNameSource: "nvkey-0x1002" | "build-info" | null;
  protocol: HrFotaProbe["protocol"];
}

let entry: { sessionId: number; summary: HrRaceProbeSummary } | null = null;

export function rememberHrRaceProbe(sessionId: number, probe: HrFotaProbe): void {
  if (entry !== null && sessionId < entry.sessionId) return;
  entry = {
    sessionId,
    summary: {
      chipName: probe.chipName,
      chipNameSource: probe.chipNameSource ?? null,
      protocol: probe.protocol,
    },
  };
}

export function hrRaceProbeFor(
  sessionId: number | null | undefined,
): HrRaceProbeSummary | null {
  return entry !== null && entry.sessionId === sessionId ? entry.summary : null;
}
