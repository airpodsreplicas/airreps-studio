import { describe, expect, it } from "vitest";
import type { MessageKey } from "../i18n/en";
import { S52_EN } from "../i18n/parts/s52.en";
import { MESSAGES } from "../testing/messages";

const KEYS = Object.keys(S52_EN) as (keyof typeof S52_EN)[];

describe.each(Object.keys(MESSAGES) as (keyof typeof MESSAGES)[])("the guided page in %s", (locale) => {
  const text = (key: MessageKey) => MESSAGES[locale][key];

  it("speaks plainly", () => {
    for (const key of KEYS) expect(text(key), key).not.toMatch(/[—!！¡]|\bbuds\b/i);
  });

  it("says from which version it was done, and that nobody has started from the other one", () => {
    for (const key of ["s52.agree.tried", "s52.agree.first", "s52.offer.body"] as const) {
      expect(text(key), key).toContain(".128");
      expect(text(key), key).toContain(".29");
    }
    expect(text("s52.agree.tick.first")).toContain(".29");
    expect(text("s52.agree.noWayBack29")).toMatch(/\.128.*\.29/);
  });
});
