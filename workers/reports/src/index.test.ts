import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ATTACHMENT_KINDS,
  REPORT_ID_PATTERN,
  REPORT_LIMITS,
  REPORT_RETENTION_DAYS,
  REPORT_SCHEMA,
  type ReportPayload,
} from "../../../src/report/schema";
import { handleRequest, hashIp, runRetention, secretsMatch, type ReportsEnv } from "./index";

// Real SQLite under the fake D1, so the migration and every query are exercised as written.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      get(...args: unknown[]): unknown;
      all(...args: unknown[]): unknown[];
      run(...args: unknown[]): { changes: number | bigint };
    };
  };
};

const MIGRATION = readFileSync(
  fileURLToPath(new URL("../migrations/0001_init.sql", import.meta.url)),
  "utf8",
);

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(MIGRATION);
  const prepare = (sql: string) => {
    const stmt = db.prepare(sql);
    const bound = (args: unknown[]) => ({
      bind: (...next: unknown[]) => bound(next),
      first: async () => stmt.get(...args) ?? null,
      all: async () => ({ results: stmt.all(...args) }),
      run: async () => ({ meta: { changes: Number(stmt.run(...args).changes) } }),
    });
    return bound([]);
  };
  return { prepare, raw: db };
}

function fakeKv() {
  const map = new Map<string, { value: ArrayBuffer; metadata: unknown; ttl?: number }>();
  return {
    map,
    async put(key: string, value: ArrayBuffer | string, opts?: { expirationTtl?: number; metadata?: unknown }) {
      const bytes = typeof value === "string" ? new TextEncoder().encode(value).buffer : value;
      map.set(key, { value: bytes as ArrayBuffer, metadata: opts?.metadata, ttl: opts?.expirationTtl });
    },
    async getWithMetadata(key: string) {
      const hit = map.get(key);
      return { value: hit?.value ?? null, metadata: hit?.metadata ?? null };
    },
    async delete(key: string) {
      map.delete(key);
    },
  };
}

function fakeR2() {
  const map = new Map<string, { value: ArrayBuffer; contentType: string }>();
  return {
    map,
    async put(key: string, value: ArrayBuffer | string, opts?: { httpMetadata?: { contentType?: string } }) {
      const bytes = typeof value === "string" ? new TextEncoder().encode(value).buffer : value;
      map.set(key, { value: bytes as ArrayBuffer, contentType: opts?.httpMetadata?.contentType ?? "" });
    },
    async get(key: string) {
      const hit = map.get(key);
      if (!hit) return null;
      return { arrayBuffer: async () => hit.value, httpMetadata: { contentType: hit.contentType } };
    },
    async delete(keys: string[]) {
      for (const k of keys) map.delete(k);
    },
  };
}

const ORIGIN = "https://studio.airpodsreplicas.com";
const ADMIN = "test-admin-token";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);

function makeEnv(overrides: Partial<Record<keyof ReportsEnv, unknown>> = {}) {
  const db = fakeD1();
  const kv = fakeKv();
  const env = {
    REPORTS_DB: db,
    REPORTS_KV: kv,
    ADMIN_TOKEN: ADMIN,
    IP_HASH_SALT: "pepper",
    ...overrides,
  } as unknown as ReportsEnv;
  return { env, db, kv };
}

const waits: Promise<unknown>[] = [];
const ctx = {
  waitUntil: (p: Promise<unknown>) => {
    waits.push(p);
  },
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function payload(overrides: Partial<ReportPayload> = {}): ReportPayload {
  return {
    schema: REPORT_SCHEMA,
    createdAt: "2026-12-14T10:00:00.000Z",
    locale: "en",
    category: "connect",
    description: "Chrome never lists my earbuds in the picker.",
    diagnostics: {
      app: { version: "1.10.4", commit: null, mode: "production", path: "/", tab: "controls" },
      platform: {
        userAgent: "Mozilla/5.0 (Macintosh) Chrome/143.0 Safari/537.36",
        browser: "Chrome 143",
        os: "macOS 15",
        language: "en-US",
        viewport: "1280x800@2",
        touch: false,
        online: true,
        secureContext: true,
        webSerial: true,
        webBluetooth: true,
      },
      connection: {
        state: "disconnected",
        transport: null,
        transportName: null,
        demo: false,
        connectedForSec: null,
        lastError: "No port selected",
        lastFamily: null,
        bridge: null,
        firmwareUpdateInProgress: false,
      },
      device: null,
      settings: null,
      log: [],
      errors: [],
      redaction: { version: 1, masked: 0 },
    },
    attachments: [],
    ...overrides,
  };
}

interface SubmitOptions {
  origin?: string | null;
  ip?: string;
  files?: Record<string, Blob>;
  fields?: Record<string, string>;
  reportBlob?: Blob;
  method?: string;
}

async function submitRequest(body: ReportPayload | null, opts: SubmitOptions = {}): Promise<Request> {
  const form = new FormData();
  if (opts.reportBlob) form.set("report", opts.reportBlob, "report.json");
  else if (body) {
    form.set("report", new Blob([JSON.stringify(body)], { type: "application/json" }), "report.json");
  }
  for (const [name, blob] of Object.entries(opts.files ?? {})) form.set(name, blob, "upload");
  for (const [name, value] of Object.entries(opts.fields ?? {})) form.set(name, value);
  // Encode up front, the way a browser does: real bytes and a real Content-Length.
  const encoded = new Response(form);
  const bytes = new Uint8Array(await encoded.arrayBuffer());
  const headers: Record<string, string> = {
    "CF-Connecting-IP": opts.ip ?? "203.0.113.7",
    "Content-Type": encoded.headers.get("Content-Type")!,
    "Content-Length": String(bytes.byteLength),
  };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.Origin = origin;
  return new Request("https://reports.example/reports", {
    method: opts.method ?? "POST",
    headers,
    body: bytes,
  });
}

async function submit(env: ReportsEnv, body: ReportPayload | null, opts: SubmitOptions = {}) {
  const res = await handleRequest(await submitRequest(body, opts), env, ctx);
  return { res, json: (await res.json()) as Record<string, unknown> & { errors?: string[] } };
}

function admin(env: ReportsEnv, path: string, init: RequestInit = {}, token: string | null = ADMIN) {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return handleRequest(new Request(`https://reports.example${path}`, { ...init, headers }), env, ctx);
}

beforeEach(() => {
  waits.length = 0;
  vi.restoreAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("report intake: accepting a report", () => {
  it("stores a report with no device data and returns a quotable ID", async () => {
    const { env, kv, db } = makeEnv();
    const { res, json } = await submit(env, payload({ contact: "discord: someone" }));
    expect(res.status).toBe(201);
    expect(json.ok).toBe(true);
    expect(json.id).toMatch(REPORT_ID_PATTERN);
    expect(json.retentionDays).toBe(REPORT_RETENTION_DAYS);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);

    const stored = kv.map.get(`reports/${json.id}/report.json`);
    expect(stored).toBeDefined();
    expect(stored!.ttl).toBe(REPORT_RETENTION_DAYS * 86400);
    expect(JSON.parse(new TextDecoder().decode(stored!.value)).contact).toBe("discord: someone");

    const row = db.raw.prepare("SELECT * FROM reports WHERE id = ?").get(json.id) as Record<string, unknown>;
    expect(row.status).toBe("new");
    expect(row.category).toBe("connect");
    expect(row.connected).toBe(0);
    expect(row.has_contact).toBe(1);
    // The contact itself never reaches the index.
    expect(JSON.stringify(row)).not.toContain("someone");
  });

  it("stores attachments next to the report and lists them in the index", async () => {
    const { env, kv } = makeEnv();
    const dump = new Uint8Array(0x14000).fill(0xab);
    const body = payload({
      attachments: [
        { kind: "screenshot", contentType: "image/png", size: PNG.length },
        { kind: "bootdump", contentType: "application/octet-stream", size: dump.length, note: "0x0-0x14000" },
      ],
    });
    const { res, json } = await submit(env, body, {
      files: {
        "attachment.screenshot": new Blob([PNG], { type: "image/png" }),
        "attachment.bootdump": new Blob([dump], { type: "application/octet-stream" }),
      },
    });
    expect(res.status).toBe(201);
    expect(kv.map.get(`reports/${json.id}/screenshot.png`)?.value.byteLength).toBe(PNG.length);
    expect(kv.map.get(`reports/${json.id}/bootdump-0x000000.bin`)?.value.byteLength).toBe(0x14000);

    const show = await admin(env, `/admin/reports/${json.id}`);
    const shown = (await show.json()) as { report: { attachments: Array<{ name: string }> } };
    expect(shown.report.attachments.map((a) => a.name)).toEqual(["screenshot.png", "bootdump-0x000000.bin"]);

    const file = await admin(env, `/admin/reports/${json.id}/attachments/bootdump-0x000000.bin`);
    expect(file.status).toBe(200);
    expect(file.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(dump);
  });

  it("writes to R2 when a bucket is bound and still reads older reports from KV", async () => {
    const bucket = fakeR2();
    const { env, kv } = makeEnv();
    const before = await submit(env, payload());
    const withR2 = { ...env, REPORTS_BUCKET: bucket } as unknown as ReportsEnv;
    const after = await submit(withR2, payload(), { ip: "203.0.113.8" });
    expect(bucket.map.has(`reports/${after.json.id}/report.json`)).toBe(true);
    expect(kv.map.has(`reports/${after.json.id}/report.json`)).toBe(false);
    const old = await admin(withR2, `/admin/reports/${before.json.id}`);
    expect(((await old.json()) as { payload: ReportPayload }).payload.schema).toBe(REPORT_SCHEMA);
  });
});

describe("report intake: rejecting abuse", () => {
  it("requires an allowed Origin", async () => {
    const { env } = makeEnv();
    expect((await submit(env, payload(), { origin: "https://evil.example" })).res.status).toBe(403);
    expect((await submit(env, payload(), { origin: null })).res.status).toBe(403);
    const dev = await submit(env, payload(), { origin: "http://localhost:5173" });
    expect(dev.res.status).toBe(201);
  });

  it("answers CORS preflight only for allowed origins", async () => {
    const { env } = makeEnv();
    const ok = await handleRequest(
      new Request("https://reports.example/reports", { method: "OPTIONS", headers: { Origin: ORIGIN } }),
      env,
      ctx,
    );
    expect(ok.status).toBe(204);
    expect(ok.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    const bad = await handleRequest(
      new Request("https://reports.example/reports", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }),
      env,
      ctx,
    );
    expect(bad.status).toBe(403);
    expect(bad.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("rejects non-POST and non-multipart submissions", async () => {
    const { env } = makeEnv();
    const get = await handleRequest(new Request("https://reports.example/reports", { headers: { Origin: ORIGIN } }), env, ctx);
    expect(get.status).toBe(405);
    const jsonPost = await handleRequest(
      new Request("https://reports.example/reports", {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify(payload()),
      }),
      env,
      ctx,
    );
    expect(jsonPost.status).toBe(415);
  });

  it("rejects a filled honeypot without storing anything", async () => {
    const { env, kv } = makeEnv();
    const { res, json } = await submit(env, payload(), { fields: { website: "https://spam.example" } });
    expect(res.status).toBe(422);
    expect(json.error).toBe("rejected");
    expect(kv.map.size).toBe(0);
    // An empty honeypot (what a real browser sends) is fine.
    expect((await submit(env, payload(), { fields: { website: "" } })).res.status).toBe(201);
  });

  it("rejects unknown form fields and schema violations", async () => {
    const { env } = makeEnv();
    expect((await submit(env, payload(), { fields: { extra: "1" } })).res.status).toBe(422);
    const bad = await submit(env, { ...payload(), category: "free-iphone" } as unknown as ReportPayload);
    expect(bad.res.status).toBe(422);
    expect(bad.json.errors?.join(" ")).toContain("category");
    const unknownKey = await submit(env, { ...payload(), admin: true } as unknown as ReportPayload);
    expect(unknownKey.json.errors?.join(" ")).toContain("unknown field");
    const notJson = await submit(env, null, { reportBlob: new Blob(["{oops"], { type: "application/json" }) });
    expect(notJson.res.status).toBe(422);
    const wrongType = await submit(env, null, { reportBlob: new Blob([JSON.stringify(payload())], { type: "text/html" }) });
    expect(wrongType.res.status).toBe(415);
    expect((await submit(env, null)).res.status).toBe(422);
  });

  it("enforces the JSON, per-attachment and total size caps", async () => {
    const { env } = makeEnv();
    const fatJson = new Blob([" ".repeat(REPORT_LIMITS.jsonMaxBytes + 1)], { type: "application/json" });
    expect((await submit(env, null, { reportBlob: fatJson })).res.status).toBe(413);

    const bigDump = new Uint8Array(ATTACHMENT_KINDS.bootdump.maxBytes + 1);
    const withBigDump = await submit(
      env,
      // The manifest lies about the size; the Worker measures the part itself.
      payload({ attachments: [{ kind: "bootdump", contentType: "application/octet-stream", size: 1024 }] }),
      { files: { "attachment.bootdump": new Blob([bigDump], { type: "application/octet-stream" }) } },
    );
    expect(withBigDump.res.status).toBe(413);

    const huge = new Uint8Array(REPORT_LIMITS.totalMaxBytes + 1024);
    const overTotal = await submit(env, payload(), {
      files: { "attachment.screenshot": new Blob([huge], { type: "image/png" }) },
    });
    expect(overTotal.res.status).toBe(413);
  });

  it("refuses to buffer a body that lies about its length", async () => {
    const { env } = makeEnv();
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ > 8) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const req = new Request("https://reports.example/reports", {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "multipart/form-data; boundary=x", "CF-Connecting-IP": "203.0.113.7" },
      body: stream,
      // @ts-expect-error Node's fetch needs this for streamed request bodies.
      duplex: "half",
    });
    const res = await handleRequest(req, env, ctx);
    expect(res.status).toBe(413);
  });

  it("checks attachment type, magic bytes and the manifest", async () => {
    const { env } = makeEnv();
    const shot = (blob: Blob, manifestType = blob.type, size = blob.size) =>
      submit(env, payload({ attachments: [{ kind: "screenshot", contentType: manifestType, size }] }), {
        files: { "attachment.screenshot": blob },
      });
    // An executable labelled as PNG.
    const fake = await shot(new Blob([new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0])], { type: "image/png" }));
    expect(fake.res.status).toBe(415);
    // SVG is not an accepted screenshot type at all.
    const svg = await submit(
      env,
      { ...payload(), attachments: [{ kind: "screenshot", contentType: "image/svg+xml", size: 10 }] } as ReportPayload,
      { files: { "attachment.screenshot": new Blob(["<svg></svg>"], { type: "image/svg+xml" }) } },
    );
    expect(svg.res.status).toBe(422);
    // Sent but not listed, and listed but not sent.
    const unlisted = await submit(env, payload(), { files: { "attachment.screenshot": new Blob([PNG], { type: "image/png" }) } });
    expect(unlisted.res.status).toBe(422);
    const missing = await submit(env, payload({ attachments: [{ kind: "screenshot", contentType: "image/png", size: PNG.length }] }));
    expect(missing.res.status).toBe(422);
    // Size in the manifest must match the bytes.
    expect((await shot(new Blob([PNG], { type: "image/png" }), "image/png", PNG.length + 1)).res.status).toBe(422);
    expect((await shot(new Blob([PNG], { type: "image/png" }))).res.status).toBe(201);
  });

  it("applies the burst limiter before reading the body", async () => {
    let calls = 0;
    const keys: string[] = [];
    const limiter = {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success: ++calls <= 2 };
      },
    };
    const { env } = makeEnv({ SUBMIT_LIMITER: limiter });
    expect((await submit(env, payload())).res.status).toBe(201);
    expect((await submit(env, payload())).res.status).toBe(201);
    const third = await submit(env, payload());
    expect(third.res.status).toBe(429);
    expect(third.res.headers.get("Retry-After")).toBe("60");
    // The limiter is keyed by a hash, never by the address.
    expect(keys[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(keys.join(" ")).not.toContain("203.0.113.7");
  });

  it("caps reports per IP per day and stores only a salted hash", async () => {
    const { env, db } = makeEnv({ DAILY_LIMIT_PER_IP: "2" });
    expect((await submit(env, payload())).res.status).toBe(201);
    expect((await submit(env, payload())).res.status).toBe(201);
    const third = await submit(env, payload());
    expect(third.res.status).toBe(429);
    expect(Number(third.res.headers.get("Retry-After"))).toBeGreaterThan(0);
    // A different address is unaffected.
    expect((await submit(env, payload(), { ip: "198.51.100.9" })).res.status).toBe(201);

    const everything = JSON.stringify([
      db.raw.prepare("SELECT * FROM rate_counters").all(),
      db.raw.prepare("SELECT * FROM reports").all(),
    ]);
    expect(everything).not.toContain("203.0.113.7");
    expect(everything).not.toContain("198.51.100.9");
    const buckets = (db.raw.prepare("SELECT bucket FROM rate_counters").all() as Array<{ bucket: string }>).map((r) => r.bucket);
    expect(buckets.some((b) => /^ip:\d{4}-\d{2}-\d{2}:[0-9a-f]{32}$/.test(b))).toBe(true);
  });

  it("caps total reports per day", async () => {
    const { env } = makeEnv({ DAILY_LIMIT_GLOBAL: "1" });
    expect((await submit(env, payload(), { ip: "198.51.100.1" })).res.status).toBe(201);
    expect((await submit(env, payload(), { ip: "198.51.100.2" })).res.status).toBe(429);
  });

  it("hashes the IP differently per day and per salt", async () => {
    const a = await hashIp("pepper", "203.0.113.7", "2026-12-14");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(await hashIp("pepper", "203.0.113.7", "2026-12-14")).toBe(a);
    expect(await hashIp("pepper", "203.0.113.7", "2026-12-15")).not.toBe(a);
    expect(await hashIp("other", "203.0.113.7", "2026-12-14")).not.toBe(a);
  });

  it("fails closed when the hash salt is missing", async () => {
    const { env } = makeEnv({ IP_HASH_SALT: undefined });
    expect((await submit(env, payload())).res.status).toBe(503);
  });
});

describe("report intake: Turnstile seam", () => {
  const mockVerify = (success: boolean) =>
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      expect(String(input)).toContain("challenges.cloudflare.com/turnstile/v0/siteverify");
      return new Response(JSON.stringify({ success }), { headers: { "Content-Type": "application/json" } });
    });

  it("is off without a secret key", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const { env } = makeEnv();
    expect((await submit(env, payload(), { fields: { "cf-turnstile-response": "tok" } })).res.status).toBe(201);
    expect(spy).not.toHaveBeenCalled();
  });

  it("soft mode marks verified reports and gives unverified ones a tighter cap", async () => {
    const { env, db } = makeEnv({ TURNSTILE_SECRET_KEY: "secret", DAILY_LIMIT_PER_IP_UNVERIFIED: "1" });
    mockVerify(true);
    const good = await submit(env, payload(), { fields: { "cf-turnstile-response": "tok" }, ip: "198.51.100.20" });
    expect(good.res.status).toBe(201);
    expect((db.raw.prepare("SELECT verified FROM reports WHERE id = ?").get(good.json.id) as { verified: number }).verified).toBe(1);

    vi.mocked(globalThis.fetch).mockRestore();
    mockVerify(false);
    const first = await submit(env, payload(), { fields: { "cf-turnstile-response": "bad" } });
    expect(first.res.status).toBe(201);
    expect((db.raw.prepare("SELECT verified FROM reports WHERE id = ?").get(first.json.id) as { verified: number }).verified).toBe(0);
    expect((await submit(env, payload())).res.status).toBe(429);
  });

  it("required mode rejects a failed check", async () => {
    const { env } = makeEnv({ TURNSTILE_SECRET_KEY: "secret", TURNSTILE_MODE: "required" });
    mockVerify(false);
    expect((await submit(env, payload(), { fields: { "cf-turnstile-response": "bad" } })).res.status).toBe(403);
    expect((await submit(env, payload())).res.status).toBe(403);
  });
});

describe("report intake: notification seam", () => {
  it("posts nothing when no webhook is configured", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const { env } = makeEnv();
    await submit(env, payload());
    await Promise.all(waits);
    expect(spy).not.toHaveBeenCalled();
  });

  it("posts a compact summary without contact details or identifiers", async () => {
    const sent: Array<{ url: string; body: string }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      sent.push({ url: String(input), body: String(init?.body) });
      return new Response(null, { status: 204 });
    });
    const { env } = makeEnv({ REPORT_WEBHOOK_URL: "https://discord.example/api/webhooks/1/x" });
    const { json } = await submit(
      env,
      payload({
        contact: "reddit u/secret_person",
        description:
          "Left bud AA:BB:CC:DD:EE:4F keeps dropping, serial: H3KJX2ABCD9, ping @everyone or mail me at me@example.com " +
          "x".repeat(400),
      }),
    );
    await Promise.all(waits);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://discord.example/api/webhooks/1/x");
    const body = JSON.parse(sent[0].body) as { content: string; allowed_mentions: { parse: string[] } };
    expect(body.allowed_mentions.parse).toEqual([]);
    expect(body.content).toContain(String(json.id));
    expect(body.content).toContain("Won't connect");
    expect(body.content).not.toContain("secret_person");
    expect(body.content).not.toContain("AA:BB:CC:DD:EE");
    expect(body.content).not.toContain("H3KJX2ABCD9");
    expect(body.content).not.toContain("@everyone");
    expect(body.content).not.toContain("me@example.com");
    expect(body.content.length).toBeLessThan(700);
  });
});

describe("report intake: maintainer routes", () => {
  it("rejects missing or wrong tokens and browser origins", async () => {
    const { env } = makeEnv();
    expect((await admin(env, "/admin/reports", {}, null)).status).toBe(401);
    expect((await admin(env, "/admin/reports", {}, "nope")).status).toBe(401);
    const fromBrowser = await admin(env, "/admin/reports", { headers: { Origin: ORIGIN } });
    expect(fromBrowser.status).toBe(403);
    expect(fromBrowser.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const { env: unconfigured } = makeEnv({ ADMIN_TOKEN: undefined });
    expect((await admin(unconfigured, "/admin/reports")).status).toBe(503);
  });

  it("compares tokens without leaking length", async () => {
    expect(await secretsMatch("abc", "abc")).toBe(true);
    expect(await secretsMatch("abc", "abd")).toBe(false);
    expect(await secretsMatch("abc", "abcd")).toBe(false);
  });

  it("lists, filters, updates and deletes reports", async () => {
    const { env, kv } = makeEnv();
    const a = (await submit(env, payload({ category: "connect" }), { ip: "198.51.100.1" })).json.id as string;
    const b = (await submit(env, payload({ category: "firmware", description: "Flash stuck at 40%" }), { ip: "198.51.100.2" })).json.id as string;

    const list = (await (await admin(env, "/admin/reports")).json()) as {
      reports: Array<{ id: string; excerpt: string; status: string }>;
      counts: Record<string, number>;
    };
    expect(list.reports.map((r) => r.id).sort()).toEqual([a, b].sort());
    expect(list.counts.new).toBe(2);

    const onlyFirmware = (await (await admin(env, "/admin/reports?category=firmware")).json()) as { reports: Array<{ id: string; excerpt: string }> };
    expect(onlyFirmware.reports.map((r) => r.id)).toEqual([b]);
    expect(onlyFirmware.reports[0].excerpt).toBe("Flash stuck at 40%");
    expect((await admin(env, "/admin/reports?status=bogus")).status).toBe(400);
    expect((await admin(env, "/admin/reports?since=1h&limit=1")).status).toBe(200);

    const patched = await admin(env, `/admin/reports/${a}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "triaged", issueUrl: "https://github.com/airpodsreplicas/airreps-studio/issues/123" }),
    });
    const patchedJson = (await patched.json()) as { report: { status: string; issueUrl: string } };
    expect(patchedJson.report.status).toBe("triaged");
    expect(patchedJson.report.issueUrl).toContain("/issues/123");
    const badStatus = await admin(env, `/admin/reports/${a}`, { method: "PATCH", body: JSON.stringify({ status: "wontfix" }) });
    expect(badStatus.status).toBe(400);
    const badUrl = await admin(env, `/admin/reports/${a}`, { method: "PATCH", body: JSON.stringify({ issueUrl: "https://evil.example/" }) });
    expect(badUrl.status).toBe(400);
    const triaged = (await (await admin(env, "/admin/reports?status=triaged")).json()) as { reports: Array<{ id: string }> };
    expect(triaged.reports.map((r) => r.id)).toEqual([a]);

    expect((await admin(env, `/admin/reports/${a}`, { method: "DELETE" })).status).toBe(200);
    expect(kv.map.has(`reports/${a}/report.json`)).toBe(false);
    expect((await admin(env, `/admin/reports/${a}`)).status).toBe(404);
    expect((await admin(env, "/admin/reports/not-an-id")).status).toBe(400);
    expect((await admin(env, `/admin/reports/${b}/attachments/..%2Fsecret`)).status).toBe(404);
  });
});

describe("report intake: retention", () => {
  it("sweeps reports past 90 days and expired counters", async () => {
    const { env, kv, db } = makeEnv();
    const old = (await submit(env, payload(), { ip: "198.51.100.1" })).json.id as string;
    const fresh = (await submit(env, payload(), { ip: "198.51.100.2" })).json.id as string;
    const now = Date.now();
    db.raw.prepare("UPDATE reports SET created_at = ? WHERE id = ?").run(now - (REPORT_RETENTION_DAYS + 1) * 86400_000, old);
    db.raw.prepare("UPDATE rate_counters SET expires_at = ? WHERE bucket LIKE 'global:%'").run(now - 1);

    const swept = await runRetention(env, now);
    expect(swept.deleted).toBe(1);
    expect(kv.map.has(`reports/${old}/report.json`)).toBe(false);
    expect(kv.map.has(`reports/${fresh}/report.json`)).toBe(true);
    const left = db.raw.prepare("SELECT id FROM reports").all() as Array<{ id: string }>;
    expect(left.map((r) => r.id)).toEqual([fresh]);
    const counters = db.raw.prepare("SELECT bucket FROM rate_counters").all() as Array<{ bucket: string }>;
    expect(counters.every((c) => c.bucket.startsWith("ip:"))).toBe(true);
    expect(swept.more).toBe(false);
  });

  it("keeps sweeping past one batch and reports what is left for the next run", async () => {
    const { env, kv, db } = makeEnv();
    const seed = (await submit(env, payload(), { ip: "198.51.100.1" })).json.id as string;
    const fresh = (await submit(env, payload(), { ip: "198.51.100.2" })).json.id as string;
    const now = Date.now();
    const expired = now - (REPORT_RETENTION_DAYS + 1) * 86400_000;
    db.raw.prepare("UPDATE reports SET created_at = ? WHERE id = ?").run(expired, seed);
    // A backlog bigger than one batch: clone the expired row, oldest ids last.
    const clone = db.raw.prepare(
      "INSERT INTO reports SELECT ?, ?, updated_at, status, category, locale, app_version, platform, transport, " +
        "family, model, firmware, connected, demo, has_contact, verified, excerpt, attachments, bytes, issue_url " +
        "FROM reports WHERE id = ?",
    );
    const total = 131;
    for (let i = 1; i < total; i++) {
      const id = `AR-T${String(i).padStart(5, "0")}`;
      clone.run(id, expired - i, seed);
      kv.map.set(`reports/${id}/report.json`, kv.map.get(`reports/${seed}/report.json`)!);
    }
    const count = () => (db.raw.prepare("SELECT COUNT(*) AS n FROM reports").get() as { n: number }).n;
    expect(count()).toBe(total + 1);

    const first = await runRetention(env, now, 120);
    expect(first).toEqual({ deleted: 120, more: true });
    // Oldest first: the seed row is the newest of the expired ones and is still there.
    expect(count()).toBe(12);
    expect(kv.map.has(`reports/${seed}/report.json`)).toBe(true);
    expect(kv.map.has("reports/AR-T00130/report.json")).toBe(false);

    const second = await runRetention(env, now, 120);
    expect(second).toEqual({ deleted: 11, more: false });
    const left = db.raw.prepare("SELECT id FROM reports").all() as Array<{ id: string }>;
    expect(left.map((r) => r.id)).toEqual([fresh]);
    expect([...kv.map.keys()].filter((k) => k.startsWith("reports/"))).toEqual([`reports/${fresh}/report.json`]);
  });
});
