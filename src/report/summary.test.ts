import { describe, expect, it } from "vitest";
import { REPORT_CATEGORIES } from "./schema";
import {
  CATEGORY_LABELS,
  buildIssueDraft,
  buildWebhookBody,
  sanitizeForPublic,
  summarizeReport,
} from "./summary";
import { sampleConnectedReport, sampleReport } from "./testFixtures";

describe("sanitizeForPublic", () => {
  it("leaves an ordinary description alone", () => {
    expect(sanitizeForPublic("The update stops at 42% every time.", 200)).toBe("The update stops at 42% every time.");
    expect(sanitizeForPublic("耳机连接不上，重启也没用。", 200)).toBe("耳机连接不上，重启也没用。");
  });

  it.each([
    ["an email address", "mail me at some.one+buds@example.co.uk please", "some.one", "[email removed]"],
    ["a link", "see https://imgur.example/a/abc123?x=1 for a video", "imgur", "[link removed]"],
    ["a bare www link", "video on www.example.com/clip", "example.com", "[link removed]"],
    ["a Discord handle after a keyword", "my discord is cooluser_99, ping me", "cooluser_99", "[contact removed]"],
    ["a Discord tag", "add CoolUser#1234", "CoolUser", "[contact removed]"],
    ["a Reddit user", "I am u/some_redditor on the sub", "some_redditor", "[contact removed]"],
    ["an @handle", "dm @cool.user on telegram", "cool.user", "[contact removed]"],
    ["a WeChat id in Chinese", "微信：abc_123456 联系我", "abc_123456", "[contact removed]"],
    ["a phone number", "call +45 12 34 56 78 after five", "12 34 56", "[number removed]"],
    ["a Bluetooth address", "it shows AA:BB:CC:DD:EE:4F in the picker", "AA:BB:CC", "xx:xx:xx:xx:xx:4F"],
    ["a serial number", "serial number H3KJX2ABCDK7 on the case", "H3KJX2ABCD", "[serial ..K7]"],
  ])("removes %s", (_label, text, mustNotContain, mustContain) => {
    const out = sanitizeForPublic(text, 300);
    expect(out).not.toContain(mustNotContain);
    expect(out).toContain(mustContain);
  });

  it("defuses mentions and markup that could ping people or hide content", () => {
    const out = sanitizeForPublic("@everyone <@&123456> `code` |spoiler| <script>", 300);
    expect(out).not.toMatch(/[@`<>|]/);
  });

  it("collapses whitespace and cuts at the limit with an ellipsis", () => {
    expect(sanitizeForPublic("one\n\n  two\tthree", 200)).toBe("one two three");
    const long = sanitizeForPublic("word ".repeat(100), 50);
    expect(long.length).toBeLessThanOrEqual(50);
    expect(long.endsWith("…")).toBe(true);
  });

  it("copes with missing text", () => {
    expect(sanitizeForPublic(undefined as unknown as string, 50)).toBe("");
  });
});

describe("summarizeReport", () => {
  it("summarises a report sent without a device", () => {
    expect(summarizeReport("AR-7F3K2Q", sampleReport())).toEqual({
      id: "AR-7F3K2Q",
      category: "connect",
      categoryLabel: "Won't connect / can't find earbuds",
      family: null,
      model: null,
      firmware: null,
      platform: "Chrome 143 on macOS 15",
      transport: null,
      appVersion: "1.10.4",
      connected: false,
      demo: false,
      description: "Chrome never lists my earbuds in the picker.",
    });
  });

  it("summarises a connected report with both firmware versions", () => {
    expect(summarizeReport("AR-7F3K2Q", sampleConnectedReport())).toMatchObject({
      category: "firmware",
      family: "yfy",
      model: "Pro 3 V6 TB",
      firmware: "V310.1.865.8, partner V310.1.865.7",
      transport: "webserial",
      connected: true,
    });
  });

  it("never carries the contact, the identifiers, the logs or the error context", () => {
    const report = sampleConnectedReport({
      contact: "discord: very_private_handle",
      context: { source: "flash-error", message: "context-only-marker" },
    });
    report.diagnostics.log = [{ ago: 5, kind: "event", tag: "connect.ok", text: "log-only-marker" }];
    report.diagnostics.errors = [{ ago: 5, source: "toast", message: "error-only-marker" }];
    const text = JSON.stringify(summarizeReport("AR-7F3K2Q", report));
    for (const secret of ["very_private_handle", "context-only-marker", "log-only-marker", "error-only-marker", "[serial ..K7]"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("scrubs the description again, so a modified client cannot leak into a public issue", () => {
    const report = sampleConnectedReport({
      description: "Buds AA:BB:CC:DD:EE:4F, reach me on discord: sneaky_handle or someone@example.com",
    });
    const summary = summarizeReport("AR-7F3K2Q", report);
    expect(summary.description).toBe(
      "Buds xx:xx:xx:xx:xx:4F, reach me on discord: [contact removed] or [email removed]",
    );
  });

  it("cuts the description at the requested length", () => {
    const report = sampleReport({ description: "word ".repeat(400) });
    expect(summarizeReport("AR-7F3K2Q", report).description.length).toBeLessThanOrEqual(200);
    expect(summarizeReport("AR-7F3K2Q", report, 1200).description.length).toBeGreaterThan(200);
  });

  it("does not trust device strings from the client either", () => {
    const report = sampleConnectedReport();
    report.diagnostics.device!.model = "Pro 3 | <@&1> `x`";
    report.diagnostics.device!.firmware = { primary: "V1.0 |\n| injected | row |", partner: "<@&99> @everyone" };
    report.diagnostics.app.version = "1.10.4 @here";
    const summary = summarizeReport("AR-7F3K2Q", report);
    for (const value of [summary.model, summary.firmware, summary.appVersion]) {
      expect(value).not.toMatch(/[@`<>|\n]/);
    }
    expect(summary.firmware).toBe("V1.0 injected row, partner 99 everyone");
  });

  it("only ever passes on a transport Studio knows", () => {
    const report = sampleConnectedReport();
    for (const transport of ["webserial", "webbluetooth", "bridge", "demo"] as const) {
      report.diagnostics.connection.transport = transport;
      expect(summarizeReport("AR-7F3K2Q", report).transport).toBe(transport);
    }
    // A stored report from a modified client: free text must not reach a public issue.
    (report.diagnostics.connection as { transport: unknown }).transport = "| x | @everyone <@&1>";
    const summary = summarizeReport("AR-7F3K2Q", report);
    expect(summary.transport).toBeNull();
    expect(buildIssueDraft(summary).body).not.toContain("@everyone");
    expect(buildWebhookBody(summary).content).not.toContain("@everyone");
  });

  it("has a label for every category", () => {
    for (const category of REPORT_CATEGORIES) expect(CATEGORY_LABELS[category]).toBeTruthy();
  });
});

describe("buildWebhookBody", () => {
  it("is a short Discord-compatible message with mentions switched off", () => {
    const body = buildWebhookBody(summarizeReport("AR-7F3K2Q", sampleConnectedReport({ contact: "discord: private_handle" })));
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.content).toBe(
      [
        "New problem report AR-7F3K2Q (Firmware update)",
        "Model: Pro 3 V6 TB",
        "Firmware: V310.1.865.8, partner V310.1.865.7",
        "Studio 1.10.4, Chrome 143 on macOS 15",
        "> The update stops at 42% every time and the right bud drops out.",
      ].join("\n"),
    );
    expect(body.content).not.toContain("private_handle");
  });

  it("says so when no earbuds were connected", () => {
    const body = buildWebhookBody(summarizeReport("AR-7F3K2Q", sampleReport()));
    expect(body.content).toContain("Model: not connected");
    expect(body.content).toContain("Firmware: n/a");
  });

  it("stays under Discord's message limit", () => {
    const summary = summarizeReport("AR-7F3K2Q", sampleReport({ description: "long ".repeat(800) }), 4000);
    expect(buildWebhookBody(summary).content.length).toBeLessThanOrEqual(1800);
  });
});

describe("buildIssueDraft", () => {
  it("drafts a public issue from the sanitised summary only", () => {
    const report = sampleConnectedReport({ contact: "discord: private_handle" });
    const draft = buildIssueDraft(summarizeReport("AR-7F3K2Q", report, 1200));
    expect(draft.title).toBe("[report AR-7F3K2Q] The update stops at 42% every time and the right bud drops out.");
    expect(draft.body).toContain("> The update stops at 42% every time and the right bud drops out.");
    expect(draft.body).toContain("| Problem type | Firmware update |");
    expect(draft.body).toContain("| Model | Pro 3 V6 TB |");
    expect(draft.body).toContain("| Chipset family | yfy |");
    expect(draft.body).toContain("| Firmware | V310.1.865.8, partner V310.1.865.7 |");
    expect(draft.body).toContain("| Connection | webserial |");
    expect(draft.body).toContain("| Platform | Chrome 143 on macOS 15 |");
    expect(draft.body).toContain("| Studio version | 1.10.4 |");
    expect(draft.body).toContain("| Report ID | `AR-7F3K2Q` |");
    expect(draft.body).not.toContain("private_handle");
    expect(draft.body).not.toContain("[serial");
  });

  it("shortens a long description in the title only", () => {
    const report = sampleReport({ description: "The picker stays empty even after I restart the browser and re-pair the earbuds twice." });
    const draft = buildIssueDraft(summarizeReport("AR-7F3K2Q", report, 1200));
    expect(draft.title.length).toBeLessThanOrEqual("[report AR-7F3K2Q] ".length + 70);
    expect(draft.title.endsWith("…")).toBe(true);
    expect(draft.body).toContain("re-pair the earbuds twice.");
  });

  it("marks demo-mode reports and fills gaps with n/a", () => {
    const demo = sampleConnectedReport();
    demo.diagnostics.connection.demo = true;
    expect(buildIssueDraft(summarizeReport("AR-7F3K2Q", demo)).body).toContain("| Model | Pro 3 V6 TB (demo mode) |");
    const bare = buildIssueDraft(summarizeReport("AR-7F3K2Q", sampleReport()));
    expect(bare.body).toContain("| Model | not connected |");
    expect(bare.body).toContain("| Firmware | n/a |");
    expect(bare.body).toContain("| Connection | n/a |");
  });

  it("cannot be broken out of its table by a hostile report", () => {
    const report = sampleConnectedReport({ description: "x |\n| Admin | yes |\n\n# Heading\n<img src=x onerror=alert(1)>" });
    report.diagnostics.platform.browser = "Chrome | injected";
    const draft = buildIssueDraft(summarizeReport("AR-7F3K2Q", report, 1200));
    const tableRows = draft.body.split("\n").filter((line) => line.startsWith("|"));
    expect(tableRows).toHaveLength(10);
    for (const row of tableRows) expect(row.split("|")).toHaveLength(4);
    expect(draft.body).not.toContain("<img");
    expect(draft.title).not.toContain("\n");
  });
});
