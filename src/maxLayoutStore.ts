/**
 * The last read-only Max flash-layout check (see `lib/maxLayout.ts`) on the current
 * connection, kept so "Report a problem" can attach it and the tester path can require it.
 *
 * In memory only, and tied to one session: never reported with a different connection.
 */

import type { MaxLayoutReportSummary } from "./lib/maxLayout";

export interface MaxLayoutRecord {
  checkedAt: number;
  summary: MaxLayoutReportSummary;
}

let entry: { sessionId: number; record: MaxLayoutRecord } | null = null;

export function rememberMaxLayout(
  sessionId: number,
  summary: MaxLayoutReportSummary,
  checkedAt = Date.now(),
): void {
  if (entry !== null && sessionId < entry.sessionId) return;
  entry = { sessionId, record: { checkedAt, summary } };
}

export function maxLayoutFor(sessionId: number | null | undefined): MaxLayoutRecord | null {
  return entry !== null && entry.sessionId === sessionId ? entry.record : null;
}

/** Test helper. */
export function clearMaxLayout(): void {
  entry = null;
}
