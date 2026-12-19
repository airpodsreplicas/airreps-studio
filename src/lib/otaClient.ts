/**
 * Official Vendor OTA Client — talks to AirReps Studio's Cloudflare Worker proxy
 * (`https://ota.airpodsreplicas.com`) to check & stream official firmware updates
 * across all three ecosystems:
 *   - TigerBuilder / FlyCC (`twsfota.198509.xyz`)
 *   - Huilian / StarFun (`ota.starfun.fun`)
 *   - HR / BullSuper (`43.138.251.38`)
 */

export const STUDIO_OTA_PROXY_URL = "https://ota.airpodsreplicas.com";

export interface OtaProxyFile {
  role: "unified" | "left" | "right" | "filesystem";
  filename: string;
  proxyPath: string;
}

export interface FlyccOtaCheckResult {
  ok: boolean;
  vendor: "flycc";
  project: string;
  chip: string;
  currentVersion: string;
  latestVersion: string | null;
  isUpdateAvailable: boolean;
  /** True when the server returned the current version's package for a forced reflash. */
  reinstallAvailable?: boolean;
  mode: "unified" | "dual-lr" | "single-rofs";
  files: OtaProxyFile[];
  releaseNotes?: string | null;
  error?: string;
}

export interface StarfunOtaCheckResult {
  ok: boolean;
  vendor: "starfun";
  model: string;
  currentVersion: string;
  latestVersion: string | null;
  isUpdateAvailable: boolean;
  comment?: string | null;
  file: { filename: string; proxyPath: string } | null;
  error?: string;
}

export interface BullsuperOtaCheckResult {
  ok: boolean;
  vendor: "bullsuper";
  deviceType: string;
  leftVersion: number | string | null;
  rightVersion: number | string | null;
  remark?: string | null;
  isUpdateAvailable: boolean;
  files: OtaProxyFile[];
  error?: string;
}

export function buildOtaDownloadUrl(
  proxyPath: string,
  baseUrl = STUDIO_OTA_PROXY_URL,
): string {
  if (/^https?:\/\//i.test(proxyPath)) {
    throw new Error("Refusing non-relative OTA proxy path.");
  }
  const clean = proxyPath.startsWith("/") ? proxyPath : `/${proxyPath}`;
  return `${baseUrl.replace(/\/+$/, "")}${clean}`;
}

/**
 * H25's FlyCC keys use `31.6.25.x` while the target folder uses `310.6.25.x`
 * for the same release. Normalize the leading major block before comparing a
 * reinstall offer with the live firmware version.
 */
export function sameFlyccReleaseVersion(a: string, b: string): boolean {
  const normalize = (value: string) =>
    value.trim().replace(/^V/i, "").replace(/^31\./, "310.");
  return normalize(a) === normalize(b);
}

export interface FlyccOtaCheckOptions {
  project?: string | null;
  company?: string | null;
  module?: string | null;
  /** Ask the proxy for the current version's package even when already up to date. */
  force?: boolean;
  baseUrl?: string;
}

export async function checkFlyccOfficialOta(
  version: string,
  chip?: string | null,
  baseUrlOrOptions: string | FlyccOtaCheckOptions = STUDIO_OTA_PROXY_URL,
): Promise<FlyccOtaCheckResult> {
  const opts: FlyccOtaCheckOptions =
    typeof baseUrlOrOptions === "string"
      ? { baseUrl: baseUrlOrOptions }
      : baseUrlOrOptions;
  const baseUrl = opts.baseUrl ?? STUDIO_OTA_PROXY_URL;
  const qs = new URLSearchParams({ version: version.trim() });
  if (chip?.trim()) qs.set("chip", chip.trim());
  if (opts.project?.trim()) qs.set("project", opts.project.trim());
  if (opts.company?.trim()) qs.set("company", opts.company.trim());
  if (opts.module?.trim()) qs.set("module", opts.module.trim());
  if (opts.force) qs.set("force", "1");
  const res = await fetch(`${baseUrl}/flycc/check?${qs.toString()}`, {
    cache: "no-store",
  });
  const json = (await res.json()) as FlyccOtaCheckResult;
  if (!res.ok || !json.ok) {
    throw new Error(
      json.error || `FlyCC OTA check failed (HTTP ${res.status}).`,
    );
  }
  return json;
}

export async function checkStarfunOfficialOta(
  model: string,
  version: string,
  mac?: string | null,
  baseUrl = STUDIO_OTA_PROXY_URL,
): Promise<StarfunOtaCheckResult> {
  const qs = new URLSearchParams({
    model: model.trim(),
    version: version.trim() || "0",
  });
  if (mac) qs.set("mac", mac.trim());
  const res = await fetch(`${baseUrl}/starfun/check?${qs.toString()}`, {
    cache: "no-store",
  });
  const json = (await res.json()) as StarfunOtaCheckResult;
  if (!res.ok || !json.ok) {
    throw new Error(
      json.error || `StarFun OTA check failed (HTTP ${res.status}).`,
    );
  }
  return json;
}

export async function checkBullsuperOfficialOta(
  otaVersion: string,
  baseUrl = STUDIO_OTA_PROXY_URL,
): Promise<BullsuperOtaCheckResult> {
  const qs = new URLSearchParams({ otaVersion: otaVersion.trim() });
  const res = await fetch(`${baseUrl}/bullsuper/check?${qs.toString()}`, {
    cache: "no-store",
  });
  const json = (await res.json()) as BullsuperOtaCheckResult;
  if (!res.ok || !json.ok) {
    throw new Error(
      json.error || `BullSuper OTA check failed (HTTP ${res.status}).`,
    );
  }
  return json;
}

export async function downloadOtaBinary(
  proxyPath: string,
  onProgress?: (loaded: number, total: number) => void,
  baseUrl = STUDIO_OTA_PROXY_URL,
): Promise<Uint8Array<ArrayBuffer>> {
  const url = buildOtaDownloadUrl(proxyPath, baseUrl);
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) {
    throw new Error(`Firmware download failed (HTTP ${res.status}).`);
  }
  const total = Number(res.headers.get("content-length")) || 0;
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress?.(buf.length, buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.length;
      onProgress?.(loaded, total);
    }
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}
