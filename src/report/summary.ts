/**
 * The only view of a report that may leave private storage: a short, sanitised
 * summary used for the optional maintainer notification and for the GitHub issue
 * `reports-cli promote` opens.
 *
 * It never contains the contact field, identifiers or raw logs, and the
 * description is scrubbed again here so a report from an old or modified client
 * still cannot leak an address into a public issue.
 *
 * Pure TypeScript: shared by the Worker and the CLI.
 */

import { Redactor } from "./redact";
import { knownTransport, type ReportCategory, type ReportPayload } from "./schema";

export const CATEGORY_LABELS: Record<ReportCategory, string> = {
  connect: "Won't connect / can't find earbuds",
  firmware: "Firmware update",
  settings: "Setting or control",
  sound: "Sound or EQ",
  app: "App looks broken",
  other: "Something else",
};

export interface ReportSummary {
  id: string;
  category: ReportCategory;
  categoryLabel: string;
  family: string | null;
  model: string | null;
  firmware: string | null;
  platform: string;
  transport: string | null;
  appVersion: string;
  connected: boolean;
  demo: boolean;
  description: string;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_LIKE = /\b(?:https?:\/\/|www\.)\S+/gi;
const PHONE_LIKE = /(?<![\w.])\+?\d[\d\s().-]{8,}\d(?![\w.])/g;
/**
 * "discord: name", "my reddit username is name", "微信：name". A separator is
 * required, so "the discord server said" and words like "right" are left alone.
 */
const HANDLE_AFTER_KEYWORD =
  /(?<![A-Za-z])((?:discord|reddit|telegram|tg|wechat|weixin|qq|whatsapp|instagram|insta|ig|twitter|e-?mail|微信|微信号)(?:\s+(?:id|name|user(?:name)?|handle|tag))?(?:\s+is\s+|\s*是\s*|\s*[=:：]\s*))([^\s[]\S*)/gi;
const REDDIT_USER = /(?<![\w/])\/?u\/[A-Za-z0-9_-]{3,20}/g;
const AT_HANDLE = /(?<![\w@])@[A-Za-z0-9_.]{2,32}/g;
const DISCORD_TAG = /\b[\w.]{2,32}#\d{4}\b/g;

/**
 * Scrub free text for somewhere public: identifiers, contact details and links
 * out, mentions defused, whitespace collapsed, hard length cap.
 */
export function sanitizeForPublic(text: string, maxChars: number): string {
  let out = new Redactor().text(text ?? "");
  out = out
    .replace(EMAIL, "[email removed]")
    .replace(URL_LIKE, "[link removed]")
    .replace(HANDLE_AFTER_KEYWORD, (_m, lead: string) => `${lead}[contact removed]`)
    .replace(REDDIT_USER, "[contact removed]")
    .replace(DISCORD_TAG, "[contact removed]")
    .replace(AT_HANDLE, "[contact removed]")
    .replace(PHONE_LIKE, "[number removed]")
    // Markdown / mention control characters that could ping people or hide content.
    .replace(/[`<>|]/g, " ")
    .replace(/@/g, "(at)")
    .replace(/\s+/g, " ")
    .trim();
  if (out.length > maxChars) out = `${out.slice(0, maxChars - 1).trimEnd()}…`;
  return out;
}

/**
 * Version strings are not personal, but they still come from the client: keep
 * them to the characters a version uses so they cannot carry markup or a mention.
 */
function versionLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[^\w .:/+()-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 48);
  return clean || null;
}

function firmwareLine(payload: ReportPayload): string | null {
  const fw = payload.diagnostics.device?.firmware;
  if (!fw) return null;
  const parts: string[] = [];
  for (const key of ["primary", "partner", "reported", "ota", "caseSoftware"]) {
    const value = versionLabel(fw[key]);
    if (value) parts.push(key === "primary" || key === "reported" ? value : `${key} ${value}`);
  }
  return parts.length ? parts.join(", ").slice(0, 160) : null;
}

export function summarizeReport(
  id: string,
  payload: ReportPayload,
  descriptionChars = 200,
): ReportSummary {
  const d = payload.diagnostics;
  return {
    id,
    category: payload.category,
    categoryLabel: CATEGORY_LABELS[payload.category] ?? payload.category,
    family: d.device?.family ?? null,
    model: d.device?.model ? sanitizeForPublic(d.device.model, 80) : null,
    firmware: firmwareLine(payload),
    platform: sanitizeForPublic(`${d.platform.browser} on ${d.platform.os}`, 80),
    // Stored reports are validated, but this text ends up in public places.
    transport: knownTransport(d.connection.transport),
    appVersion: sanitizeForPublic(d.app.version, 30),
    connected: d.connection.state === "connected",
    demo: d.connection.demo === true,
    description: sanitizeForPublic(payload.description, descriptionChars),
  };
}

/** Discord-compatible webhook body. Mentions are disabled outright. */
export function buildWebhookBody(summary: ReportSummary): {
  content: string;
  allowed_mentions: { parse: never[] };
} {
  const lines = [
    `New problem report ${summary.id} (${summary.categoryLabel})`,
    `Model: ${summary.model ?? "not connected"}${summary.demo ? " (demo)" : ""}`,
    `Firmware: ${summary.firmware ?? "n/a"}`,
    `Studio ${summary.appVersion}, ${summary.platform}`,
    `> ${summary.description || "(no description)"}`,
  ];
  return {
    content: lines.join("\n").slice(0, 1800),
    allowed_mentions: { parse: [] },
  };
}

/** Title and body of the public GitHub issue for a promoted report. */
export function buildIssueDraft(summary: ReportSummary): { title: string; body: string } {
  const subject = summary.description.length > 70
    ? `${summary.description.slice(0, 69).trimEnd()}…`
    : summary.description || summary.categoryLabel;
  const row = (label: string, value: string | null) => `| ${label} | ${value ?? "n/a"} |`;
  const body = [
    `Promoted from in-app problem report \`${summary.id}\`.`,
    "",
    "### What the user reported",
    "",
    `> ${summary.description || "(no description)"}`,
    "",
    "### Environment",
    "",
    "| | |",
    "|---|---|",
    row("Problem type", summary.categoryLabel),
    row("Model", summary.model ? `${summary.model}${summary.demo ? " (demo mode)" : ""}` : "not connected"),
    row("Chipset family", summary.family),
    row("Firmware", summary.firmware),
    row("Connection", summary.transport),
    row("Platform", summary.platform),
    row("Studio version", summary.appVersion),
    row("Report ID", `\`${summary.id}\``),
    "",
    "_Diagnostics, logs and contact details stay in the private report. Maintainers: `reports-cli show " +
      summary.id +
      "`._",
  ].join("\n");
  return { title: `[report ${summary.id}] ${subject}`, body };
}
