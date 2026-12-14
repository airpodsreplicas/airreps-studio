import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_KINDS,
  REPORT_ID_PATTERN,
  REPORT_LIMITS,
  normalizeReportId,
  reportIdFromBytes,
  sniffImageType,
  validateReportPayload,
  type ReportPayload,
} from "./schema";
import { sampleConnectedReport, sampleReport } from "./testFixtures";

function errorsOf(input: unknown): string[] {
  const result = validateReportPayload(input);
  return result.ok ? [] : result.errors;
}

/** A report with one field replaced by something the type system would not allow. */
function tampered(patch: Record<string, unknown>): unknown {
  return { ...sampleReport(), ...patch };
}

function withDiagnostics(patch: Record<string, unknown>): unknown {
  const base = sampleReport();
  return { ...base, diagnostics: { ...base.diagnostics, ...patch } };
}

describe("validateReportPayload: accepted reports", () => {
  it("accepts a report with no device at all", () => {
    expect(validateReportPayload(sampleReport())).toEqual({ ok: true, value: sampleReport() });
  });

  it("accepts a connected report with contact, context and both attachment kinds", () => {
    const report = sampleConnectedReport({
      contact: "discord: someone",
      context: { source: "flash-error", message: "Transfer stalled at block 512" },
      attachments: [
        { kind: "screenshot", contentType: "image/jpeg", size: 120_000 },
        { kind: "bootdump", contentType: "application/octet-stream", size: 0x14000, note: "0x0-0x14000" },
      ],
    });
    expect(validateReportPayload(report).ok).toBe(true);
  });

  it("accepts Chinese text and line breaks in the description", () => {
    expect(validateReportPayload(sampleReport({ locale: "zh", description: "连接不上。\n试过重启耳机。" })).ok).toBe(true);
  });

  it("lets newer app versions add diagnostics fields without a Worker deploy", () => {
    expect(validateReportPayload(withDiagnostics({ futureSection: { anything: [1, "two", null, true] } })).ok).toBe(true);
  });
});

describe("validateReportPayload: envelope", () => {
  it.each([
    ["null", null],
    ["an array", [sampleReport()]],
    ["a string", JSON.stringify(sampleReport())],
    ["a number", 42],
  ])("rejects %s", (_label, input) => {
    expect(errorsOf(input)).toEqual(["report: expected a JSON object"]);
  });

  it("rejects unknown top-level fields, so the envelope cannot be used as free storage", () => {
    expect(errorsOf(tampered({ extra: "x" }))).toContain("report.extra: unknown field");
    expect(errorsOf(tampered({ id: "AR-222222" }))).toContain("report.id: unknown field");
  });

  it.each([
    ["schema", "airreps-studio-report-v0", "report.schema"],
    ["schema", undefined, "report.schema"],
    ["createdAt", "yesterday", "report.createdAt"],
    ["createdAt", "2026-13-45T99:00:00Z", "report.createdAt"],
    ["createdAt", 1_800_000_000_000, "report.createdAt"],
    ["locale", "da", "report.locale"],
    ["category", "billing", "report.category"],
    ["category", ["connect"], "report.category"],
    ["description", 12, "report.description"],
    ["description", "  \n ", "report.description"],
    ["description", "ok", "report.description"],
    ["description", "x".repeat(REPORT_LIMITS.descriptionMax + 1), "report.description"],
    ["description", "null byte \u0000 inside", "report.description"],
    ["contact", "a".repeat(REPORT_LIMITS.contactMax + 1), "report.contact"],
    ["contact", "two\nlines", "report.contact"],
    ["contact", { discord: "x" }, "report.contact"],
    ["context", "connect-error", "report.context"],
    ["context", { source: "Has Spaces" }, "report.context.source"],
    ["context", { source: "toast", message: "m".repeat(REPORT_LIMITS.contextMessageMax + 1) }, "report.context.message"],
    ["context", { source: "toast", html: "<b>" }, "report.context.html"],
    ["diagnostics", "none", "report.diagnostics"],
    ["attachments", "none", "report.attachments"],
  ])("rejects %s = %j", (field, value, expectedPath) => {
    const errors = errorsOf(tampered({ [field]: value }));
    expect(errors.some((e) => e.startsWith(expectedPath)), errors.join("; ")).toBe(true);
  });

  it("allows a description exactly at the limit", () => {
    expect(validateReportPayload(sampleReport({ description: "x".repeat(REPORT_LIMITS.descriptionMax) })).ok).toBe(true);
  });
});

describe("validateReportPayload: diagnostics bounds", () => {
  it.each([
    ["a missing app section", { app: null }, "report.diagnostics.app"],
    ["an empty app version", { app: { version: "" } }, "report.diagnostics.app.version"],
    ["a missing user agent", { platform: {} }, "report.diagnostics.platform.userAgent"],
    ["an unknown connection state", { connection: { state: "haunted" } }, "report.diagnostics.connection.state"],
    ["a made-up transport", { connection: { state: "connected", transport: "<@&1> carrier pigeon" } }, "report.diagnostics.connection.transport"],
    ["an unknown chipset family", { device: { family: "bes" } }, "report.diagnostics.device.family"],
    ["a non-object device", { device: "AirPods" }, "report.diagnostics.device"],
    ["non-object settings", { settings: [1, 2] }, "report.diagnostics.settings"],
    ["a log that is not a list", { log: {} }, "report.diagnostics.log"],
    ["too many log entries", { log: Array.from({ length: REPORT_LIMITS.logMaxEntries + 1 }, () => ({ ago: 0, kind: "event" })) }, "report.diagnostics.log"],
    ["too many errors", { errors: Array.from({ length: REPORT_LIMITS.errorsMaxEntries + 1 }, () => ({ ago: 0, source: "x", message: "y" })) }, "report.diagnostics.errors"],
    ["an oversized string", { note: "x".repeat(REPORT_LIMITS.stringMax + 1) }, "report.diagnostics.note"],
    ["an oversized array", { big: Array.from({ length: REPORT_LIMITS.arrayMax + 1 }, () => 0) }, "report.diagnostics.big"],
    ["control characters", { note: "bell \u0007" }, "report.diagnostics.note"],
  ])("rejects %s", (_label, patch, expectedPath) => {
    const errors = errorsOf(withDiagnostics(patch));
    expect(errors.some((e) => e.startsWith(expectedPath)), errors.join("; ")).toBe(true);
  });

  it("rejects an object with too many keys", () => {
    const wide = Object.fromEntries(Array.from({ length: REPORT_LIMITS.objectKeysMax + 1 }, (_, i) => [`k${i}`, i]));
    expect(errorsOf(withDiagnostics({ wide }))).toContain(`report.diagnostics.wide: more than ${REPORT_LIMITS.objectKeysMax} keys`);
  });

  it("rejects nesting deeper than the limit", () => {
    let deep: unknown = "leaf";
    for (let i = 0; i < REPORT_LIMITS.depthMax + 2; i++) deep = { n: deep };
    const errors = errorsOf(withDiagnostics({ deep }));
    expect(errors.some((e) => e.includes("nested deeper"))).toBe(true);
  });

  it("rejects prototype-polluting keys", () => {
    const hostile = JSON.parse('{"__proto__": {"admin": true}}') as Record<string, unknown>;
    expect(errorsOf(withDiagnostics({ hostile }))).toContain("report.diagnostics.hostile: bad key");
    expect(errorsOf(withDiagnostics({ hostile: { constructor: 1 } }))).toContain("report.diagnostics.hostile: bad key");
  });

  it("stops after a dozen errors instead of echoing a hostile payload back", () => {
    const junk = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, "bad \u0001"]));
    expect(errorsOf(withDiagnostics({ junk })).length).toBeLessThanOrEqual(12);
  });
});

describe("validateReportPayload: attachment manifest", () => {
  const attach = (entry: unknown, more: unknown[] = []): unknown => tampered({ attachments: [entry, ...more] });

  it.each([
    ["an unknown kind", { kind: "video", contentType: "video/mp4", size: 10 }, ".kind"],
    ["a kind borrowed from Object.prototype", { kind: "toString", contentType: "image/png", size: 10 }, ".kind"],
    ["a content type the kind does not accept", { kind: "screenshot", contentType: "image/svg+xml", size: 10 }, ".contentType"],
    ["an executable labelled as a dump", { kind: "bootdump", contentType: "application/x-msdownload", size: 10 }, ".contentType"],
    ["an empty file", { kind: "screenshot", contentType: "image/png", size: 0 }, ".size"],
    ["a fractional size", { kind: "screenshot", contentType: "image/png", size: 10.5 }, ".size"],
    ["a screenshot over its cap", { kind: "screenshot", contentType: "image/png", size: ATTACHMENT_KINDS.screenshot.maxBytes + 1 }, ".size"],
    ["a dump over its cap", { kind: "bootdump", contentType: "application/octet-stream", size: ATTACHMENT_KINDS.bootdump.maxBytes + 1 }, ".size"],
    ["an oversized note", { kind: "screenshot", contentType: "image/png", size: 10, note: "n".repeat(201) }, ".note"],
    ["an extra field such as the user's file name", { kind: "screenshot", contentType: "image/png", size: 10, name: "IMG_0042.png" }, ".name"],
    ["a non-object entry", "screenshot.png", "report.attachments[0]"],
  ])("rejects %s", (_label, entry, expectedPath) => {
    const errors = errorsOf(attach(entry));
    expect(errors.some((e) => e.includes(expectedPath)), errors.join("; ")).toBe(true);
  });

  it("rejects the same kind twice and more entries than there are kinds", () => {
    const shot = { kind: "screenshot", contentType: "image/png", size: 10 };
    expect(errorsOf(attach(shot, [shot]))).toContain("report.attachments[1].kind: listed twice");
    expect(errorsOf(attach(shot, [shot, shot]))).toContain("report.attachments: expected a short list");
  });

  it("never stores the user's file name: stored names depend on the type only", () => {
    expect(ATTACHMENT_KINDS.screenshot.storedName("image/png")).toBe("screenshot.png");
    expect(ATTACHMENT_KINDS.screenshot.storedName("image/webp")).toBe("screenshot.webp");
    expect(ATTACHMENT_KINDS.screenshot.storedName("image/jpeg")).toBe("screenshot.jpg");
    expect(ATTACHMENT_KINDS.bootdump.storedName()).toBe("bootdump-0x000000.bin");
  });

  it("keeps every attachment inside the total request cap", () => {
    const largest = Object.values(ATTACHMENT_KINDS).reduce((sum, spec) => sum + spec.maxBytes, 0);
    expect(largest + REPORT_LIMITS.jsonMaxBytes).toBeLessThanOrEqual(REPORT_LIMITS.totalMaxBytes);
  });
});

describe("report IDs", () => {
  it("builds a quotable ID from random bytes", () => {
    expect(reportIdFromBytes(new Uint8Array([0, 1, 2, 3, 4, 5]))).toBe("AR-234567");
    expect(reportIdFromBytes(new Uint8Array([29, 30, 59, 239, 28, 27]))).toBe("AR-Z2ZZYX");
  });

  it("skips biased bytes and reports when it runs out", () => {
    expect(reportIdFromBytes(new Uint8Array([240, 255, 0, 250, 1, 2, 3, 4, 5]))).toBe("AR-234567");
    expect(reportIdFromBytes(new Uint8Array([240, 241, 242]))).toBeNull();
    expect(reportIdFromBytes(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("only ever produces IDs the pattern accepts, without look-alike characters", () => {
    const bytes = new Uint8Array(16);
    for (let round = 0; round < 200; round++) {
      for (let i = 0; i < bytes.length; i++) bytes[i] = (round * 31 + i * 97 + ((round * i) % 13)) & 0xff;
      const id = reportIdFromBytes(bytes);
      if (id === null) continue;
      expect(id).toMatch(REPORT_ID_PATTERN);
      expect(id.slice(3)).not.toMatch(/[01ILOU]/);
    }
  });

  it("accepts what people actually type", () => {
    expect(normalizeReportId("AR-7F3K2Q")).toBe("AR-7F3K2Q");
    expect(normalizeReportId("  ar-7f3k2q ")).toBe("AR-7F3K2Q");
    expect(normalizeReportId("ar 7f3k2q")).toBe("AR-7F3K2Q");
    expect(normalizeReportId("7F3K2Q")).toBe("AR-7F3K2Q");
    expect(normalizeReportId("AR7F3K2Q")).toBe("AR-7F3K2Q");
  });

  it("rejects anything that is not an ID, including path tricks", () => {
    for (const bad of ["", "AR-", "AR-7F3K2", "AR-7F3K2QQ", "AR-7F3K2O", "AR-7F3K21", "../AR-7F3K2Q", "AR-7F3K2Q/attachments", "AR-7F3K2Q%00"]) {
      expect(normalizeReportId(bad), bad).toBeNull();
    }
  });
});

describe("sniffImageType", () => {
  const bytes = (...b: number[]) => new Uint8Array(b);

  it("recognises PNG, JPEG and WebP by their magic bytes", () => {
    expect(sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0))).toBe("image/png");
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))).toBe("image/webp");
  });

  it("rejects everything else, whatever the label says", () => {
    expect(sniffImageType(bytes())).toBeNull();
    expect(sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'>"))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffImageType(bytes(0x4d, 0x5a, 0x90, 0x00))).toBeNull();
    expect(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45))).toBeNull();
  });
});

describe("the fixtures themselves", () => {
  it("are valid, so a failing rejection test really fails for the stated reason", () => {
    const reports: ReportPayload[] = [sampleReport(), sampleConnectedReport()];
    for (const report of reports) expect(validateReportPayload(report).ok).toBe(true);
  });
});
