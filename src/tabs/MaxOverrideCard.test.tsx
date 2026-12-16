import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n";
import { H23_IOS27_CANDIDATE, type MaxLayoutVerdict } from "../lib/maxLayout";
import { MaxOverrideCard } from "./FirmwareTab";

const PASSED: MaxLayoutVerdict = {
  ok: true,
  checks: [
    { id: "header-identity", ok: true, detail: "H23_cc pro max · AB1561M · 152.6.23.41." },
    { id: "header-records", ok: true, detail: "6 partition records match." },
    { id: "header-ext-table", ok: true, detail: "3 entries match." },
    { id: "boot-config", ok: true, detail: "Bootloader 0x001000+0x00C000; every package destination fits in between." },
    { id: "fota-partition", ok: true, detail: "Staging 0x2B2000+0x14D000 on storage 0." },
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

describe("MaxOverrideCard, iOS 27 candidate", () => {
  const cand = { target: H23_IOS27_CANDIDATE, current: "152.6.23.50" };

  it("says what it is: the official .50 with one byte changed for iOS 27, untested", () => {
    const { text } = render(cand);
    expect(text).toContain("official 152.6.23.50 with one byte changed for iOS 27");
    expect(text).toContain("same one-byte change the vendor made in its newer H230 build");
    expect(text).toContain("untested on hardware");
    expect(text).toContain("nobody has confirmed that it fixes pairing on iOS 27");
    expect(text).toContain("Tester · untested");
    expect(text).toContain("a Max can't be recovered from a failed flash");
    expect(text).toContain("Your headset is on 152.6.23.50");
    // not the wording of the official-file path
    expect(text).not.toContain("didn't list");
  });

  it("keeps the opt-in and the download behind the layout check", () => {
    const idle = render(cand);
    expect(idle.checkboxDisabled).toBe(true);
    expect(idle.button("Download tester build 152.6.23.50")?.disabled).toBe(true);
    const passedOnly = render({ ...cand, verdict: PASSED });
    expect(passedOnly.checkboxDisabled).toBe(false);
    expect(passedOnly.button("Download tester build")?.disabled).toBe(true);
    expect(render({ ...cand, verdict: PASSED, optIn: true }).button("Download tester build")?.disabled).toBe(false);
    expect(render({ ...cand, verdict: { ...PASSED, ok: false }, optIn: true }).button("Download tester build")?.disabled).toBe(true);
  });
});
