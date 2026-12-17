/**
 * Per-device "seen the capabilities overview" state. Dismissal is remembered in
 * localStorage under a hashed device key; reopening is for this visit only.
 */
import { useCallback, useSyncExternalStore } from "react";
import { readStore, writeStore } from "./util";

export const SETUP_GUIDE_STORAGE_KEY = "airreps.setupGuide.v1";

type Listener = () => void;
const listeners = new Set<Listener>();
const reopened = new Set<string>();
let version = 0;

function readDismissed(): Record<string, number> {
  const raw = readStore(SETUP_GUIDE_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, number>)
      : {};
  } catch {
    return {};
  }
}

function emit() {
  version++;
  listeners.forEach((l) => l());
}

export function isSetupGuideOpen(key: string): boolean {
  return reopened.has(key) || !(key in readDismissed());
}

export function dismissSetupGuide(key: string, now = Date.now()): void {
  const all = readDismissed();
  all[key] = now;
  writeStore(SETUP_GUIDE_STORAGE_KEY, JSON.stringify(all));
  reopened.delete(key);
  emit();
}

export function reopenSetupGuide(key: string): void {
  reopened.add(key);
  emit();
}

function subscribe(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSetupGuide(key: string | null) {
  useSyncExternalStore(subscribe, () => version, () => version);
  const open = key !== null && isSetupGuideOpen(key);
  const dismiss = useCallback(() => key && dismissSetupGuide(key), [key]);
  const reopen = useCallback(() => key && reopenSetupGuide(key), [key]);
  return { open, dismiss, reopen };
}
