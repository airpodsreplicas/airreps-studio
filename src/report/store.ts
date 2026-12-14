/**
 * Open/close state for the report form, kept outside React context so any
 * component (or a plain function) can open it with one call and no prop wiring.
 */

import { useSyncExternalStore } from "react";
import type { ReportCategory } from "./schema";

export interface ReportOpenRequest {
  /** Short tag for where the form was opened from, e.g. `header`, `connect-error`. */
  source: string;
  /** Pre-selected problem type when the entry point already knows it. */
  category?: ReportCategory;
  /** The error on screen at that moment; sent (masked) with the report. */
  message?: string;
}

export interface ReportUiState {
  open: boolean;
  request: ReportOpenRequest | null;
  /** Bumps on every open so the form can take a fresh diagnostics snapshot. */
  nonce: number;
}

let state: ReportUiState = { open: false, request: null, nonce: 0 };
const listeners = new Set<() => void>();

function set(next: ReportUiState): void {
  state = next;
  for (const cb of listeners) cb();
}

export function openReport(request: ReportOpenRequest = { source: "unknown" }): void {
  set({ open: true, request, nonce: state.nonce + 1 });
}

export function closeReport(): void {
  if (state.open) set({ ...state, open: false });
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useReportUi(): ReportUiState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}
