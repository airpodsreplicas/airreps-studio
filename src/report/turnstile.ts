/**
 * Lazy Cloudflare Turnstile widget for the report form.
 *
 * The script is only requested when the form opens, the widget stays invisible
 * unless Cloudflare wants an interaction, and the form never waits for it: with
 * no token the report is still sent (the Worker runs the check in "soft" mode).
 */

import { useCallback, useEffect, useRef } from "react";

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: "dark" | "light" | "auto";
      size?: "normal" | "flexible" | "compact";
      appearance?: "always" | "execute" | "interaction-only";
      action?: string;
      language?: string;
      "refresh-expired"?: "auto" | "manual" | "never";
      callback?: (token: string) => void;
      "error-callback"?: () => boolean | void;
      "expired-callback"?: () => void;
    },
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

let scriptPromise: Promise<TurnstileApi | null> | null = null;

function loadTurnstile(): Promise<TurnstileApi | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const existing = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
  if (existing) return Promise.resolve(existing);
  scriptPromise ??= new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () =>
      resolve((window as unknown as { turnstile?: TurnstileApi }).turnstile ?? null);
    script.onerror = () => {
      scriptPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function useTurnstile(siteKey: string, active: boolean, locale: "en" | "zh" = "en") {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tokenRef = useRef<string | null>(null);
  const widgetRef = useRef<{ api: TurnstileApi; id: string } | null>(null);

  useEffect(() => {
    if (!active || !siteKey) return;
    let cancelled = false;
    void loadTurnstile().then((api) => {
      const container = containerRef.current;
      if (cancelled || !api || !container || widgetRef.current) return;
      try {
        const id = api.render(container, {
          sitekey: siteKey,
          theme: "dark",
          size: "flexible",
          appearance: "interaction-only",
          action: "report",
          language: locale === "zh" ? "zh-CN" : "en",
          "refresh-expired": "auto",
          callback: (token) => {
            tokenRef.current = token;
          },
          "error-callback": () => {
            tokenRef.current = null;
            return true;
          },
          "expired-callback": () => {
            tokenRef.current = null;
          },
        });
        widgetRef.current = { api, id };
      } catch {
        widgetRef.current = null;
      }
    });
    return () => {
      cancelled = true;
      const widget = widgetRef.current;
      widgetRef.current = null;
      tokenRef.current = null;
      if (widget) {
        try {
          widget.api.remove(widget.id);
        } catch {
          // widget already gone
        }
      }
    };
  }, [active, siteKey, locale]);

  /** The current token, if the check has finished. Tokens are single use. */
  const takeToken = useCallback((): string | null => {
    const token = tokenRef.current;
    tokenRef.current = null;
    return token;
  }, []);

  /** Ask for a fresh token after one was spent on a failed send. */
  const refresh = useCallback(() => {
    const widget = widgetRef.current;
    if (!widget) return;
    try {
      widget.api.reset(widget.id);
    } catch {
      // ignore
    }
  }, []);

  return { containerRef, takeToken, refresh };
}
