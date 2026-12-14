/**
 * AirReps Studio problem-report intake (Cloudflare Worker).
 *
 * A separate Worker from the firmware OTA proxy on purpose: the two share no
 * code path, no bindings and no deploy, so intake changes can never break
 * firmware downloads.
 *
 * Public surface
 *   POST /reports                         multipart report from the Studio web app
 *   GET  /health
 *
 * Maintainer surface (Bearer token = the ADMIN_TOKEN secret, no CORS)
 *   GET    /admin/reports                 list, newest first (?status=&category=&since=&before=&limit=)
 *   GET    /admin/reports/:id             index row + full report JSON
 *   GET    /admin/reports/:id/attachments/:name
 *   PATCH  /admin/reports/:id             { status?, issueUrl? }
 *   DELETE /admin/reports/:id
 *
 * Storage
 *   - report JSON + attachments: private blob store (R2 when bound, otherwise KV)
 *   - index: D1 `reports` table, one row per report
 *   - everything is deleted after REPORT_RETENTION_DAYS (hourly cron + store expiry)
 *
 * Abuse controls for an unauthenticated endpoint
 *   - Origin allowlist, POST only, multipart only
 *   - hard caps per part and for the whole body (enforced while reading, not
 *     trusting Content-Length), strict schema validation, image magic bytes
 *   - honeypot field
 *   - per-IP burst limit (Workers rate limiting binding) and per-IP + global
 *     daily caps in D1; the IP is only ever used as a salted, day-scoped hash
 *   - optional Turnstile check (TURNSTILE_SECRET_KEY)
 */

import {
  ATTACHMENT_FIELD_PREFIX,
  ATTACHMENT_KINDS,
  HONEYPOT_FIELD,
  REPORT_CATEGORIES,
  REPORT_ID_PATTERN,
  REPORT_LIMITS,
  REPORT_RETENTION_DAYS,
  REPORT_STATUSES,
  TURNSTILE_FIELD,
  reportIdFromBytes,
  sniffImageType,
  validateReportPayload,
  type AttachmentKind,
  type AttachmentKindSpec,
  type ReportPayload,
  type ReportStatus,
} from "../../../src/report/schema";
import { buildWebhookBody, summarizeReport } from "../../../src/report/summary";
import { createBlobStore } from "./storage";

export interface ReportsEnv {
  REPORTS_DB: D1Database;
  /** Blob store used until R2 is enabled on the account. */
  REPORTS_KV?: KVNamespace;
  /** Preferred blob store. Bind it and new reports go here; old ones stay readable. */
  REPORTS_BUCKET?: R2Bucket;
  SUBMIT_LIMITER?: RateLimit;
  ADMIN_TOKEN?: string;
  IP_HASH_SALT?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** "off" | "soft" | "required". Defaults to "soft" when a secret key is set. */
  TURNSTILE_MODE?: string;
  REPORT_WEBHOOK_URL?: string;
  /** Daily caps, overridable per deploy. */
  DAILY_LIMIT_PER_IP?: string;
  DAILY_LIMIT_PER_IP_UNVERIFIED?: string;
  DAILY_LIMIT_GLOBAL?: string;
}

export const ALLOWED_ORIGINS = new Set<string>([
  "https://studio.airpodsreplicas.com",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_MS = REPORT_RETENTION_DAYS * DAY_MS;
/**
 * One sweep deletes at most this many reports, in batches, so a single run stays
 * well inside the per-invocation limit on storage calls (a report is up to five
 * of them). The sweep runs hourly, which clears far more than a day's intake cap.
 */
const RETENTION_BATCH = 50;
const RETENTION_MAX_PER_RUN = 150;
const DEFAULT_DAILY_PER_IP = 10;
const DEFAULT_DAILY_PER_IP_UNVERIFIED = 4;
const DEFAULT_DAILY_GLOBAL = 250;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const ALLOWED_FIELDS = new Set<string>([
  "report",
  HONEYPOT_FIELD,
  TURNSTILE_FIELD,
  ...Object.keys(ATTACHMENT_KINDS).map((k) => `${ATTACHMENT_FIELD_PREFIX}${k}`),
]);

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers();
  headers.set("Vary", "Origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.set("Access-Control-Expose-Headers", "Retry-After");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return headers;
}

function json(
  body: unknown,
  status: number,
  origin: string | null,
  extraHeaders: Record<string, string> = {},
): Response {
  const headers = corsHeaders(origin);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  return new Response(JSON.stringify(body), { status, headers });
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/**
 * Day-scoped, salted hash of the client IP. The raw address is never stored or
 * logged, and yesterday's hash cannot be linked to today's.
 */
export async function hashIp(salt: string, ip: string, day: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(salt),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`${day}|${ip}`));
  return toHex(new Uint8Array(mac).subarray(0, 16));
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** Constant-time comparison of two secrets (compares fixed-length digests). */
export async function secretsMatch(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < da.length; i++) diff |= da[i] ^ db[i];
  return diff === 0;
}

/** Read the request body, refusing to buffer more than `maxBytes`. */
async function readBodyCapped(request: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = request.headers.get("Content-Length");
  if (declared !== null) {
    const n = Number(declared);
    if (!Number.isFinite(n) || n < 0) throw new HttpError(400, "bad_request", "Bad Content-Length");
    if (n > maxBytes) throw new HttpError(413, "too_large", "Report is too large");
  }
  if (!request.body) throw new HttpError(400, "bad_request", "Empty body");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, "too_large", "Report is too large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

interface ParsedSubmission {
  payload: ReportPayload;
  reportJson: string;
  attachments: Array<{
    kind: AttachmentKind;
    name: string;
    contentType: string;
    bytes: ArrayBuffer;
  }>;
  turnstileToken: string | null;
  totalBytes: number;
}

function isFile(value: unknown): value is File {
  return typeof value === "object" && value !== null && typeof (value as File).arrayBuffer === "function";
}

/** Parse and validate the multipart body. Throws HttpError for anything off-spec. */
export async function parseSubmission(request: Request): Promise<ParsedSubmission> {
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!/^multipart\/form-data\s*;\s*boundary=/i.test(contentType)) {
    throw new HttpError(415, "unsupported_media_type", "Expected multipart/form-data");
  }
  const body = await readBodyCapped(request, REPORT_LIMITS.totalMaxBytes);
  let form: FormData;
  try {
    form = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
  } catch {
    throw new HttpError(400, "bad_request", "Malformed multipart body");
  }

  const seen = new Set<string>();
  for (const [name] of form.entries()) {
    if (!ALLOWED_FIELDS.has(name)) {
      throw new HttpError(422, "invalid", "Unknown form field", { errors: [`form.${name.slice(0, 40)}: unknown field`] });
    }
    if (seen.has(name)) {
      throw new HttpError(422, "invalid", "Duplicate form field", { errors: [`form.${name}: sent twice`] });
    }
    seen.add(name);
  }

  // Bots fill every input they find; people never see this one.
  const honeypot = form.get(HONEYPOT_FIELD);
  if (honeypot !== null && (typeof honeypot !== "string" || honeypot.trim() !== "")) {
    throw new HttpError(422, "rejected", "Report rejected");
  }

  const reportPart = form.get("report");
  if (!isFile(reportPart)) {
    throw new HttpError(422, "invalid", "Missing report", { errors: ["form.report: expected a JSON file part"] });
  }
  if (!/^application\/json\b/i.test(reportPart.type)) {
    throw new HttpError(415, "unsupported_media_type", "Report part must be application/json");
  }
  if (reportPart.size > REPORT_LIMITS.jsonMaxBytes) {
    throw new HttpError(413, "too_large", "Report details are too large");
  }
  const reportJson = await reportPart.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(reportJson);
  } catch {
    throw new HttpError(422, "invalid", "Report is not valid JSON", { errors: ["form.report: not valid JSON"] });
  }
  const validation = validateReportPayload(parsed);
  if (!validation.ok) {
    throw new HttpError(422, "invalid", "Report failed validation", { errors: validation.errors });
  }
  const payload = validation.value;

  const attachments: ParsedSubmission["attachments"] = [];
  const kinds = Object.keys(ATTACHMENT_KINDS) as AttachmentKind[];
  for (const kind of kinds) {
    const part = form.get(`${ATTACHMENT_FIELD_PREFIX}${kind}`);
    const listed = payload.attachments.find((a) => a.kind === kind);
    if (part === null) {
      if (listed) {
        throw new HttpError(422, "invalid", "Attachment missing", { errors: [`attachment.${kind}: listed but not sent`] });
      }
      continue;
    }
    const spec: AttachmentKindSpec = ATTACHMENT_KINDS[kind];
    if (!isFile(part)) {
      throw new HttpError(422, "invalid", "Attachment malformed", { errors: [`attachment.${kind}: expected a file part`] });
    }
    if (!listed) {
      throw new HttpError(422, "invalid", "Attachment not listed", { errors: [`attachment.${kind}: sent but not listed`] });
    }
    if (part.size === 0 || part.size > spec.maxBytes) {
      throw new HttpError(413, "too_large", `Attachment "${kind}" is too large`);
    }
    if (!spec.contentTypes.includes(part.type) || part.type !== listed.contentType) {
      throw new HttpError(415, "unsupported_media_type", `Attachment "${kind}" has an unsupported type`);
    }
    if (part.size !== listed.size) {
      throw new HttpError(422, "invalid", "Attachment size mismatch", { errors: [`attachment.${kind}: size differs from the manifest`] });
    }
    const bytes = await part.arrayBuffer();
    if (part.type.startsWith("image/")) {
      const sniffed = sniffImageType(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
      if (sniffed !== part.type) {
        throw new HttpError(415, "unsupported_media_type", `Attachment "${kind}" is not a valid image`);
      }
    }
    attachments.push({ kind, name: spec.storedName(part.type), contentType: part.type, bytes });
  }

  const token = form.get(TURNSTILE_FIELD);
  return {
    payload,
    reportJson,
    attachments,
    turnstileToken: typeof token === "string" && token.length > 0 && token.length <= 2048 ? token : null,
    totalBytes: body.byteLength,
  };
}

function turnstileMode(env: ReportsEnv): "off" | "soft" | "required" {
  if (!env.TURNSTILE_SECRET_KEY) return "off";
  const mode = (env.TURNSTILE_MODE ?? "soft").toLowerCase();
  return mode === "required" || mode === "off" ? mode : "soft";
}

async function verifyTurnstile(env: ReportsEnv, token: string | null, ip: string): Promise<boolean> {
  if (!token || !env.TURNSTILE_SECRET_KEY) return false;
  try {
    const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token });
    if (ip) body.set("remoteip", ip);
    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

function intVar(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Atomically bump a counter and return its new value. */
async function bumpCounter(db: D1Database, bucket: string, expiresAt: number): Promise<number> {
  const row = await db
    .prepare(
      "INSERT INTO rate_counters (bucket, count, expires_at) VALUES (?1, 1, ?2) " +
        "ON CONFLICT(bucket) DO UPDATE SET count = count + 1 RETURNING count",
    )
    .bind(bucket, expiresAt)
    .first<{ count: number }>();
  return row?.count ?? 1;
}

function secondsUntilUtcMidnight(now: number): number {
  return Math.max(60, Math.ceil((Math.floor(now / DAY_MS) * DAY_MS + DAY_MS - now) / 1000));
}

function blobKey(id: string, name: string): string {
  return `reports/${id}/${name}`;
}

interface ReportRow {
  id: string;
  created_at: number;
  updated_at: number;
  status: ReportStatus;
  category: string;
  locale: string;
  app_version: string | null;
  platform: string | null;
  transport: string | null;
  family: string | null;
  model: string | null;
  firmware: string | null;
  connected: number;
  demo: number;
  has_contact: number;
  verified: number;
  excerpt: string;
  attachments: string;
  bytes: number;
  issue_url: string | null;
}

function publicRow(row: ReportRow): Record<string, unknown> {
  let attachments: unknown = [];
  try {
    attachments = JSON.parse(row.attachments);
  } catch {
    // keep []
  }
  return {
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    expiresAt: new Date(row.created_at + RETENTION_MS).toISOString(),
    status: row.status,
    category: row.category,
    locale: row.locale,
    appVersion: row.app_version,
    platform: row.platform,
    transport: row.transport,
    family: row.family,
    model: row.model,
    firmware: row.firmware,
    connected: row.connected === 1,
    demo: row.demo === 1,
    hasContact: row.has_contact === 1,
    verified: row.verified === 1,
    excerpt: row.excerpt,
    attachments,
    bytes: row.bytes,
    issueUrl: row.issue_url,
  };
}

async function notifyWebhook(env: ReportsEnv, id: string, payload: ReportPayload): Promise<void> {
  const url = env.REPORT_WEBHOOK_URL;
  if (!url || !/^https:\/\//i.test(url)) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildWebhookBody(summarizeReport(id, payload))),
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    console.error(JSON.stringify({ event: "webhook_failed", id, message: err instanceof Error ? err.message : "error" }));
  }
}

async function handleSubmit(
  request: Request,
  env: ReportsEnv,
  ctx: ExecutionContext,
  origin: string,
): Promise<Response> {
  if (!env.IP_HASH_SALT) {
    throw new HttpError(503, "unavailable", "Report intake is not configured");
  }
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  const ipHash = await hashIp(env.IP_HASH_SALT, ip || "unknown", day);

  // 1. Burst limit before any body is read.
  if (env.SUBMIT_LIMITER) {
    const { success } = await env.SUBMIT_LIMITER.limit({ key: ipHash });
    if (!success) {
      throw new HttpError(429, "rate_limited", "Too many reports, try again in a minute", {}, { "Retry-After": "60" });
    }
  }

  // 2. Size caps, multipart parse, honeypot, schema.
  const submission = await parseSubmission(request);

  // 3. Turnstile (when configured).
  const mode = turnstileMode(env);
  const verified = mode === "off" ? false : await verifyTurnstile(env, submission.turnstileToken, ip);
  if (mode === "required" && !verified) {
    throw new HttpError(403, "challenge_failed", "Could not confirm you are human, try again");
  }

  // 4. Daily caps: per IP hash (tighter when unverified in soft mode) and global.
  const retryAfter = String(secondsUntilUtcMidnight(now));
  const expiresAt = now + 2 * DAY_MS;
  const perIpLimit =
    mode === "soft" && !verified
      ? intVar(env.DAILY_LIMIT_PER_IP_UNVERIFIED, DEFAULT_DAILY_PER_IP_UNVERIFIED)
      : intVar(env.DAILY_LIMIT_PER_IP, DEFAULT_DAILY_PER_IP);
  const ipCount = await bumpCounter(env.REPORTS_DB, `ip:${day}:${ipHash}`, expiresAt);
  if (ipCount > perIpLimit) {
    throw new HttpError(429, "rate_limited", "Daily report limit reached", {}, { "Retry-After": retryAfter });
  }
  const globalCount = await bumpCounter(env.REPORTS_DB, `global:${day}`, expiresAt);
  if (globalCount > intVar(env.DAILY_LIMIT_GLOBAL, DEFAULT_DAILY_GLOBAL)) {
    console.error(JSON.stringify({ event: "global_daily_cap_hit", day }));
    throw new HttpError(429, "rate_limited", "Report intake is busy, try again tomorrow", {}, { "Retry-After": retryAfter });
  }

  // 5. Claim an ID in the index, then write the blobs.
  const { payload } = submission;
  const summary = summarizeReport("", payload);
  const manifest = submission.attachments.map((a) => {
    const note = payload.attachments.find((entry) => entry.kind === a.kind)?.note;
    return {
      kind: a.kind,
      name: a.name,
      contentType: a.contentType,
      size: a.bytes.byteLength,
      ...(note ? { note } : {}),
    };
  });
  let id: string | null = null;
  for (let attempt = 0; attempt < 4 && !id; attempt++) {
    const candidate = reportIdFromBytes(crypto.getRandomValues(new Uint8Array(16)));
    if (!candidate) continue;
    const result = await env.REPORTS_DB.prepare(
      "INSERT OR IGNORE INTO reports (id, created_at, updated_at, status, category, locale, app_version, platform, " +
        "transport, family, model, firmware, connected, demo, has_contact, verified, excerpt, attachments, bytes) " +
        "VALUES (?1, ?2, ?2, 'new', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
    )
      .bind(
        candidate,
        now,
        payload.category,
        payload.locale,
        summary.appVersion,
        summary.platform,
        summary.transport,
        summary.family,
        summary.model,
        summary.firmware,
        summary.connected ? 1 : 0,
        summary.demo ? 1 : 0,
        payload.contact && payload.contact.trim() ? 1 : 0,
        verified ? 1 : 0,
        summary.description,
        JSON.stringify(manifest),
        submission.totalBytes,
      )
      .run();
    if (result.meta.changes === 1) id = candidate;
  }
  if (!id) throw new HttpError(500, "server_error", "Could not allocate a report ID");

  const store = createBlobStore(env);
  try {
    await store.put(blobKey(id, "report.json"), submission.reportJson, "application/json");
    for (const a of submission.attachments) {
      await store.put(blobKey(id, a.name), a.bytes, a.contentType);
    }
  } catch (err) {
    await env.REPORTS_DB.prepare("DELETE FROM reports WHERE id = ?1").bind(id).run();
    await store.delete([blobKey(id, "report.json"), ...submission.attachments.map((a) => blobKey(id!, a.name))]).catch(() => {});
    console.error(JSON.stringify({ event: "store_failed", message: err instanceof Error ? err.message : "error" }));
    throw new HttpError(500, "server_error", "Could not store the report");
  }

  console.log(
    JSON.stringify({
      event: "report_stored",
      id,
      category: payload.category,
      family: summary.family,
      attachments: manifest.map((m) => m.kind),
      bytes: submission.totalBytes,
      verified,
    }),
  );
  ctx.waitUntil(notifyWebhook(env, id, payload));
  return json({ ok: true, id, retentionDays: REPORT_RETENTION_DAYS }, 201, origin);
}

async function requireAdmin(request: Request, env: ReportsEnv): Promise<void> {
  if (!env.ADMIN_TOKEN) throw new HttpError(503, "unavailable", "Admin access is not configured");
  const header = request.headers.get("Authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(header);
  if (!m || !(await secretsMatch(m[1], env.ADMIN_TOKEN))) {
    throw new HttpError(401, "unauthorized", "Unauthorized", {}, { "WWW-Authenticate": "Bearer" });
  }
}

function parseSince(raw: string | null): number | null {
  if (!raw) return null;
  const rel = /^(\d{1,4})([hdw])$/.exec(raw);
  if (rel) {
    const unit = rel[2] === "h" ? DAY_MS / 24 : rel[2] === "d" ? DAY_MS : 7 * DAY_MS;
    return Date.now() - Number(rel[1]) * unit;
  }
  const n = /^\d{10,13}$/.test(raw) ? Number(raw) : Date.parse(raw);
  if (!Number.isFinite(n)) throw new HttpError(400, "bad_request", "Bad 'since' value");
  return n;
}

async function loadRow(env: ReportsEnv, id: string): Promise<ReportRow> {
  const row = await env.REPORTS_DB.prepare("SELECT * FROM reports WHERE id = ?1").bind(id).first<ReportRow>();
  if (!row) throw new HttpError(404, "not_found", "No such report");
  return row;
}

function blobNames(row: ReportRow): string[] {
  const names = ["report.json"];
  try {
    for (const a of JSON.parse(row.attachments) as Array<{ name?: unknown }>) {
      if (typeof a.name === "string" && /^[A-Za-z0-9._-]{1,80}$/.test(a.name)) names.push(a.name);
    }
  } catch {
    // index row without a readable manifest: report.json only
  }
  return names;
}

async function deleteReport(env: ReportsEnv, row: ReportRow): Promise<void> {
  await createBlobStore(env).delete(blobNames(row).map((n) => blobKey(row.id, n)));
  await env.REPORTS_DB.prepare("DELETE FROM reports WHERE id = ?1").bind(row.id).run();
}

async function handleAdmin(request: Request, env: ReportsEnv, url: URL): Promise<Response> {
  await requireAdmin(request, env);
  const parts = url.pathname.split("/").filter(Boolean); // ["admin", "reports", id?, "attachments"?, name?]
  if (parts[1] !== "reports") throw new HttpError(404, "not_found", "Not found");

  if (parts.length === 2) {
    if (request.method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed");
    const where: string[] = [];
    const binds: unknown[] = [];
    const status = url.searchParams.get("status");
    if (status) {
      if (!(REPORT_STATUSES as readonly string[]).includes(status)) throw new HttpError(400, "bad_request", "Bad 'status' value");
      binds.push(status);
      where.push(`status = ?${binds.length}`);
    }
    const category = url.searchParams.get("category");
    if (category) {
      if (!(REPORT_CATEGORIES as readonly string[]).includes(category)) throw new HttpError(400, "bad_request", "Bad 'category' value");
      binds.push(category);
      where.push(`category = ?${binds.length}`);
    }
    const since = parseSince(url.searchParams.get("since"));
    if (since !== null) {
      binds.push(since);
      where.push(`created_at >= ?${binds.length}`);
    }
    const before = parseSince(url.searchParams.get("before"));
    if (before !== null) {
      binds.push(before);
      where.push(`created_at < ?${binds.length}`);
    }
    const limit = Math.min(200, intVar(url.searchParams.get("limit") ?? undefined, 50));
    binds.push(limit);
    const sql =
      `SELECT * FROM reports ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ` +
      `ORDER BY created_at DESC LIMIT ?${binds.length}`;
    const { results } = await env.REPORTS_DB.prepare(sql).bind(...binds).all<ReportRow>();
    const counts = await env.REPORTS_DB.prepare("SELECT status, COUNT(*) AS n FROM reports GROUP BY status").all<{ status: string; n: number }>();
    return json(
      {
        ok: true,
        reports: results.map(publicRow),
        counts: Object.fromEntries(counts.results.map((r) => [r.status, r.n])),
        nextBefore: results.length === limit ? results[results.length - 1].created_at : null,
      },
      200,
      null,
    );
  }

  const id = parts[2];
  if (!REPORT_ID_PATTERN.test(id)) throw new HttpError(400, "bad_request", "Bad report ID");
  const row = await loadRow(env, id);

  if (parts.length === 5 && parts[3] === "attachments") {
    if (request.method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed");
    const name = parts[4];
    if (!blobNames(row).includes(name)) throw new HttpError(404, "not_found", "No such attachment");
    const blob = await createBlobStore(env).get(blobKey(id, name));
    if (!blob) throw new HttpError(404, "not_found", "Attachment is gone");
    return new Response(blob.body, {
      status: 200,
      headers: {
        "Content-Type": blob.contentType,
        "Content-Disposition": `attachment; filename="${id}-${name}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  if (parts.length !== 3) throw new HttpError(404, "not_found", "Not found");

  if (request.method === "GET") {
    const blob = await createBlobStore(env).get(blobKey(id, "report.json"));
    let payload: unknown = null;
    if (blob) {
      try {
        payload = JSON.parse(new TextDecoder().decode(blob.body));
      } catch {
        payload = null;
      }
    }
    return json({ ok: true, report: publicRow(row), payload }, 200, null);
  }

  if (request.method === "PATCH") {
    let body: { status?: unknown; issueUrl?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      throw new HttpError(400, "bad_request", "Expected a JSON body");
    }
    let status = row.status;
    let issueUrl = row.issue_url;
    if (body.status !== undefined) {
      if (typeof body.status !== "string" || !(REPORT_STATUSES as readonly string[]).includes(body.status)) {
        throw new HttpError(400, "bad_request", `status must be one of ${REPORT_STATUSES.join(", ")}`);
      }
      status = body.status as ReportStatus;
    }
    if (body.issueUrl !== undefined) {
      if (body.issueUrl !== null && (typeof body.issueUrl !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$/.test(body.issueUrl))) {
        throw new HttpError(400, "bad_request", "issueUrl must be a GitHub issue URL or null");
      }
      issueUrl = body.issueUrl as string | null;
    }
    await env.REPORTS_DB.prepare("UPDATE reports SET status = ?1, issue_url = ?2, updated_at = ?3 WHERE id = ?4")
      .bind(status, issueUrl, Date.now(), id)
      .run();
    return json({ ok: true, report: publicRow(await loadRow(env, id)) }, 200, null);
  }

  if (request.method === "DELETE") {
    await deleteReport(env, row);
    return json({ ok: true, deleted: id }, 200, null);
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed");
}

/**
 * Retention sweep: reports past their 90 days, and expired rate counters.
 * Oldest first, batch after batch until none are left or the per-run budget is
 * spent; `more` says whether the next run still has work.
 */
export async function runRetention(
  env: ReportsEnv,
  now = Date.now(),
  maxPerRun = RETENTION_MAX_PER_RUN,
): Promise<{ deleted: number; more: boolean }> {
  const cutoff = now - RETENTION_MS;
  let deleted = 0;
  let more = false;
  while (true) {
    const room = Math.min(RETENTION_BATCH, maxPerRun - deleted);
    // One row past the batch tells us whether anything is left without another query.
    const { results } = await env.REPORTS_DB.prepare(
      "SELECT * FROM reports WHERE created_at < ?1 ORDER BY created_at ASC LIMIT ?2",
    )
      .bind(cutoff, room + 1)
      .all<ReportRow>();
    for (const row of results.slice(0, room)) {
      await deleteReport(env, row);
      deleted++;
    }
    more = results.length > room;
    if (!more || deleted >= maxPerRun) break;
  }
  await env.REPORTS_DB.prepare("DELETE FROM rate_counters WHERE expires_at < ?1").bind(now).run();
  return { deleted, more };
}

export async function handleRequest(
  request: Request,
  env: ReportsEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const isAdmin = url.pathname === "/admin" || url.pathname.startsWith("/admin/");
  // Admin responses never carry CORS headers: they are for the CLI, not for browsers.
  const errorOrigin = isAdmin ? null : origin;
  try {
    if (isAdmin) {
      if (origin !== null) throw new HttpError(403, "forbidden", "Admin routes are not available to browsers");
      return await handleAdmin(request, env, url);
    }
    if (origin !== null && !ALLOWED_ORIGINS.has(origin)) {
      return json({ ok: false, error: "forbidden", message: "Origin not allowed" }, 403, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (url.pathname === "/" || url.pathname === "/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        throw new HttpError(405, "method_not_allowed", "Method not allowed");
      }
      return json(
        {
          ok: true,
          service: "airreps-studio-reports",
          retentionDays: REPORT_RETENTION_DAYS,
          turnstile: turnstileMode(env),
        },
        200,
        origin,
      );
    }
    if (url.pathname === "/reports") {
      if (request.method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed", {}, { Allow: "POST, OPTIONS" });
      // Reports come from the Studio web app only: an allowed Origin is mandatory.
      if (origin === null) throw new HttpError(403, "forbidden", "Origin required");
      return await handleSubmit(request, env, ctx, origin);
    }
    throw new HttpError(404, "not_found", "Not found");
  } catch (err) {
    if (err instanceof HttpError) {
      return json({ ok: false, error: err.code, message: err.message, ...err.extra }, err.status, errorOrigin, err.headers);
    }
    console.error(
      JSON.stringify({
        event: "unhandled_error",
        path: url.pathname,
        message: err instanceof Error ? err.message : "Internal error",
      }),
    );
    return json({ ok: false, error: "server_error", message: "Internal error" }, 500, errorOrigin);
  }
}

export default {
  fetch: handleRequest,
  async scheduled(_controller: ScheduledController, env: ReportsEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runRetention(env).then((r) => {
        console.log(JSON.stringify({ event: "retention_sweep", deleted: r.deleted, more: r.more }));
      }),
    );
  },
} satisfies ExportedHandler<ReportsEnv>;
