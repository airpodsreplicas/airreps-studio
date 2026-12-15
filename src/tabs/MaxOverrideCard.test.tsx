import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n";
import type { MaxLayoutVerdict } from "../lib/maxLayout";
import { MaxOverrideCard } from "./FirmwareTab";

const PASSED: MaxLayoutVerdict = {
  ok: true,
  checks: [
    { id: "header-identity", ok: true, detail: "H23_cc pro max · AB1561M · 152.6.23.41." },
    { id: "header-records", ok: true, detail: "6 partition records match." },
    { id: "header-ext-table", ok: true, detail: "3 entries match." },
    { id: "partition-table", ok: true, detail: "8 partitions; every package destination fits inside one." },
    { id: "fota-partition", ok: true, detail: "Staging 0x2B6000+0x114000 on storage 0." },
  ],
};

function render(props: Partial<Parameters<typeof MaxOverrideCard>[0]> = {}) {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <MaxOverrideCard
        current="152.6.23.41"
        locked={false}
        checking={false}
        verdict={null}
        error={null}
        optIn={false}
        onOptIn={() => {}}
        downloading={null}
        fetching={false}
        onCheck={() => {}}
        onDownload={() => {}}
        {...props}
      />
    </I18nProvider>,
  );
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  const button = (label: string) => {
    const tag = buttons.find((b) => b.replace(/<[^>]+>/g, "").includes(label));
    return tag ? { disabled: /^<button\b[^>]*\sdisabled=""/.test(tag) } : null;
  };
  const checkbox = /<input\b[^>]*type="checkbox"[^>]*>/.exec(html)?.[0] ?? "";
  return { text, button, checkboxDisabled: /\sdisabled=""/.test(checkbox) };
}

describe("MaxOverrideCard", () => {
  it("states the risk in the opt-in", () => {
    const { text } = render();
    expect(text).toContain("The vendor didn't list my version (152.6.23.41) for this update.");
    expect(text).toContain("this is a tester build");
    expect(text).toContain("a Max can't be recovered from a failed flash");
  });

  it("keeps the opt-in and the download disabled until the layout check passes", () => {
    const { checkboxDisabled, button } = render();
    expect(checkboxDisabled).toBe(true);
    expect(button("Download official 152.6.23.50")?.disabled).toBe(true);
    expect(button("Send layout report")).toBeNull();
  });

  it("enables the download only after the check passed and the box is ticked", () => {
    const passedOnly = render({ verdict: PASSED });
    expect(passedOnly.checkboxDisabled).toBe(false);
    expect(passedOnly.button("Download official")?.disabled).toBe(true);
    expect(passedOnly.button("Send layout report")).not.toBeNull();

    const ready = render({ verdict: PASSED, optIn: true });
    expect(ready.button("Download official")?.disabled).toBe(false);

    const failed = render({ verdict: { ...PASSED, ok: false }, optIn: true });
    expect(failed.text).toContain("Layout does not match");
    expect(failed.button("Download official")?.disabled).toBe(true);
  });
});
