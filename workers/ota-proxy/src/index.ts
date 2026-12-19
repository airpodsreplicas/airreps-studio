/**
 * AirReps Studio Official OTA Proxy (Cloudflare Worker)
 *
 * Provides HTTPS + strict CORS access to official OTA update feeds and binary
 * firmware packages for:
 *   - FlyCC / TigerBuilder (Airoha AB157x, AB1562/AB1563 TWS, AB1561M headsets)
 *   - StarFun / Huilian (H2S / A10 / etc.)
 *   - BullSuper / HR (Airoha HR dual-bud L/R packages)
 *
 * Security:
 *   - Strict Origin CORS allowlist (no wildcard *)
 *   - Strict upstream host + path-prefix allowlist (no open proxy / SSRF)
 *   - Exact FlyCC manifest entry matching for multi-branch safety (S505, H20)
 *   - StarFun credentials stored exclusively as Wrangler secrets
 *   - BullSuper is reached over a raw socket to one constant IP:port (see bullsuperHttp.ts)
 */

import { connect } from "cloudflare:sockets";
import { BULLSUPER_IP, bullSuperRequest, type ConnectFn } from "./bullsuperHttp";
import {
  extractLatestVersionFromFolder,
  flyccKeyModule,
  pickLatestFlyccTarget,
  sameFlyccRelease,
} from "./flyccTarget";

interface WorkerEnv extends Env {
  STARFUN_AUTH_BODY?: string;
  STARFUN_USER?: string;
  STARFUN_PASS?: string;
}

const ALLOWED_ORIGINS = new Set<string>([
  "https://studio.airpodsreplicas.com",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
]);

const UPSTREAM_TIMEOUT_MS = 12_000;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_METADATA_BYTES = 256 * 1024;
/**
 * Firmware packages are about 1 MiB (HR L/R FotaPackage files). The fetch-based
 * vendors are streamed as-is; the socket-based BullSuper path enforces this cap
 * itself because it parses the HTTP framing.
 */
const MAX_FIRMWARE_BYTES = 16 * 1024 * 1024;

/** `connect` from cloudflare:sockets, narrowed to what the BullSuper client needs. */
const bullSuperConnect: ConnectFn = (address) => connect(address);

type Vendor = "flycc" | "starfun" | "bullsuper";
type FlyccMode = "unified" | "dual-lr" | "single-rofs";
type FileRole = "unified" | "left" | "right" | "filesystem";

interface ProxyFileEntry {
  role: FileRole;
  filename: string;
  proxyPath: string;
}

interface FlyccProjectSpec {
  project: string;
  chip: string;
  baseDir: "tws_fota_bin/AB157x" | "tws_fota_bin" | "headset_fota_bin";
  mode: FlyccMode;
  needsFilesystem: boolean;
}

/**
 * Verified FlyCC project -> chip / server directory / FOTA mode table.
 * Matches YFY157xTwsFotaFragment, YFY1562TwsFotaFragment, YFY1562SingleFotaFragment
 * and live twsfota.198509.xyz manifests.
 */
const FLYCC_PROJECTS: Readonly<Record<string, FlyccProjectSpec>> = {
  S865: {
    project: "S865",
    chip: "AB1571AM",
    baseDir: "tws_fota_bin/AB157x",
    mode: "unified",
    needsFilesystem: false,
  },
  S705: {
    project: "S705",
    chip: "AB1571AM",
    baseDir: "tws_fota_bin/AB157x",
    mode: "unified",
    needsFilesystem: false,
  },
  S605: {
    project: "S605",
    chip: "AB1571AM",
    baseDir: "tws_fota_bin/AB157x",
    mode: "unified",
    needsFilesystem: false,
  },
  F01: {
    project: "F01",
    chip: "AB1571",
    baseDir: "tws_fota_bin/AB157x",
    mode: "unified",
    needsFilesystem: false,
  },
  S505: {
    project: "S505",
    chip: "AB1562AE",
    baseDir: "tws_fota_bin",
    mode: "dual-lr",
    needsFilesystem: false,
  },
  S82: {
    project: "S82",
    chip: "AB1563E",
    baseDir: "tws_fota_bin",
    mode: "dual-lr",
    needsFilesystem: false,
  },
  S62: {
    project: "S62",
    chip: "AB1563E",
    baseDir: "tws_fota_bin",
    mode: "dual-lr",
    needsFilesystem: false,
  },
  S65: {
    project: "S65",
    chip: "AB1562E",
    baseDir: "tws_fota_bin",
    mode: "dual-lr",
    needsFilesystem: false,
  },
  H25: {
    project: "H25",
    chip: "AB1562AE",
    baseDir: "tws_fota_bin",
    mode: "dual-lr",
    needsFilesystem: false,
  },
  S400: {
    project: "S400",
    chip: "AB1562U",
    baseDir: "tws_fota_bin",
    mode: "dual-lr",
    needsFilesystem: false,
  },
  S305: {
    project: "S305",
    chip: "AB1562AE",
    baseDir: "tws_fota_bin",
    mode: "dual-lr",
    needsFilesystem: false,
  },
  S45: {
    project: "S45",
    chip: "AB1562E",
    baseDir: "tws_fota_bin",
    mode: "dual-lr",
    needsFilesystem: false,
  },
  S235: {
    project: "S235",
    chip: "AB1562E",
    baseDir: "tws_fota_bin",
    mode: "dual-lr",
    needsFilesystem: false,
  },
  H230: {
    project: "H230",
    chip: "AB1561M",
    baseDir: "headset_fota_bin",
    mode: "single-rofs",
    needsFilesystem: true,
  },
  H23: {
    project: "H23",
    chip: "AB1561M",
    baseDir: "headset_fota_bin",
    mode: "single-rofs",
    needsFilesystem: true,
  },
  H22: {
    project: "H22",
    chip: "AB1561M",
    baseDir: "headset_fota_bin",
    mode: "single-rofs",
    needsFilesystem: true,
  },
  H21: {
    project: "H21",
    chip: "AB1561M",
    baseDir: "headset_fota_bin",
    mode: "single-rofs",
    needsFilesystem: true,
  },
  H20: {
    project: "H20",
    chip: "AB1561M",
    baseDir: "headset_fota_bin",
    mode: "single-rofs",
    needsFilesystem: true,
  },
};

function chipOmitsFilesystem(chip: string): boolean {
  const u = chip.toUpperCase();
  return (
    u.includes("AB1562E") ||
    u.includes("AB1562AE") ||
    u.includes("AB1562FE") ||
    u.includes("AB1563E") ||
    u.startsWith("AB157") ||
    u.startsWith("AB158")
  );
}

function buildCorsHeaders(origin: string | null): Headers {
  const headers = new Headers();
  headers.set("Vary", "Origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Range");
    headers.set(
      "Access-Control-Expose-Headers",
      "Content-Length, Content-Range, Accept-Ranges, Content-Type",
    );
    headers.set("Access-Control-Max-Age", "86400");
  }
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  origin: string | null,
  cacheControl = "no-store",
): Response {
  const headers = buildCorsHeaders(origin);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", cacheControl);
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(body), { status, headers });
}

async function readBoundedText(
  response: Response,
  maxBytes = MAX_METADATA_BYTES,
): Promise<string> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const parsed = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      throw new Error("Upstream metadata response exceeds size limit");
    }
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Upstream metadata response exceeds size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

function encodePathSegments(relPath: string): string {
  return relPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parsePropertiesXml(xml: string): Array<{ key: string; value: string }> {
  const entries: Array<{ key: string; value: string }> = [];
  const regex = /<entry\s+key="([^"]+)">([\s\S]*?)<\/entry>/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    entries.push({
      key: decodeXmlEntities(match[1]).trim(),
      value: decodeXmlEntities(match[2]).trim(),
    });
  }
  return entries;
}

function buildProxyDownloadPath(vendor: Vendor, upstreamPathname: string): string {
  return `/download?vendor=${vendor}&path=${encodeURIComponent(upstreamPathname)}`;
}

function extractFlyccVersionNumber(input: string): string | null {
  const fullKeyMatch = input.match(/_V(\d+(?:\.\d+){2,3})(?:\.CC)?$/i);
  if (fullKeyMatch) return fullKeyMatch[1];
  const bareMatch = input.match(/^V?(\d+(?:\.\d+){2,3})(?:\.CC)?$/i);
  if (bareMatch) return bareMatch[1];
  const prefixedMatch = input.match(/^V?(\d+\.\d+\.\d+\.\d+)/i);
  if (prefixedMatch) return prefixedMatch[1];
  return null;
}

function resolveFlyccSpec(
  rawVersion: string,
  chipParam: string | null,
  projectParam: string | null,
): FlyccProjectSpec | null {
  let project: string | null = null;
  let embeddedChip: string | null = null;
  let major: string | null = null;
  let minor: string | null = null;

  if (projectParam && /^[A-Za-z][0-9]{1,5}$/.test(projectParam.trim())) {
    project = projectParam.trim().toUpperCase();
  }

  const keyPrefixMatch = rawVersion.match(/^([A-Za-z]\d+)_/);
  if (keyPrefixMatch && !project) {
    project = keyPrefixMatch[1].toUpperCase();
  }

  const chipInKeyMatch = rawVersion.match(/_(AB15\d{2}[A-Z0-9]*)(?:_|$)/i);
  if (chipInKeyMatch) {
    embeddedChip = chipInKeyMatch[1].toUpperCase();
  }

  const numVer = extractFlyccVersionNumber(rawVersion);
  if (numVer) {
    const parts = numVer.split(".");
    if (parts.length >= 4) {
      major = parts[0];
      minor = parts[1];
      const projNum = parts[2];
      if (!project) {
        if (projNum === "1") {
          project = "F01";
        } else if (
          major === "152" ||
          projNum === "20" ||
          projNum === "230" ||
          (projNum === "25" && (major === "31" || major === "310"))
        ) {
          project = `H${projNum}`;
        } else {
          project = `S${projNum}`;
        }
      }
    }
  }

  if (!project) return null;

  const known = FLYCC_PROJECTS[project];
  let chip: string;
  let baseDir: FlyccProjectSpec["baseDir"];
  let mode: FlyccMode;

  if (known) {
    chip = known.chip;
    baseDir = known.baseDir;
    mode = known.mode;
  } else if (
    (embeddedChip && /^AB15[78]/.test(embeddedChip)) ||
    (major === "310" && minor === "1") ||
    (minor !== null && minor.startsWith("77"))
  ) {
    chip = embeddedChip ?? (minor?.startsWith("77") ? "AB1577S" : "AB1571AM");
    baseDir = "tws_fota_bin/AB157x";
    mode = "unified";
  } else if (
    (embeddedChip && embeddedChip.startsWith("AB1561")) ||
    major === "152" ||
    project.startsWith("H")
  ) {
    chip = embeddedChip ?? "AB1561M";
    baseDir = "headset_fota_bin";
    mode = "single-rofs";
  } else {
    chip = embeddedChip ?? "AB1562AE";
    baseDir = "tws_fota_bin";
    mode = "dual-lr";
  }

  if (chipParam && /^AB15\d{2}[A-Z0-9]*$/i.test(chipParam.trim())) {
    chip = chipParam.trim().toUpperCase();
    if (/^AB15[78]/.test(chip)) {
      baseDir = "tws_fota_bin/AB157x";
      mode = "unified";
    } else if (chip.startsWith("AB1561")) {
      baseDir = "headset_fota_bin";
      mode = "single-rofs";
    } else if (baseDir === "tws_fota_bin/AB157x") {
      baseDir = "tws_fota_bin";
      mode = "dual-lr";
    }
  }

  return {
    project,
    chip,
    baseDir,
    mode,
    needsFilesystem: !chipOmitsFilesystem(chip),
  };
}

async function fetchFlyccReleaseNotes(
  relBase: string,
  targetFolder: string,
): Promise<string | null> {
  const candidates = ["update_info_eng", "update_info"];
  for (const name of candidates) {
    try {
      const upstreamUrl = `http://twsfota.198509.xyz${encodePathSegments(relBase + name)}`;
      const res = await fetch(upstreamUrl, {
        redirect: "manual",
        signal: AbortSignal.timeout(6_000),
      });
      if (!res.ok) continue;
      const xml = await readBoundedText(res);
      const entries = parsePropertiesXml(xml);
      const found = entries.find((e) => e.key === targetFolder);
      if (found && found.value.length > 0) {
        return found.value;
      }
    } catch {
      // Optional release notes file; ignore errors and try fallback
    }
  }
  return null;
}

async function handleFlyccCheck(
  url: URL,
  origin: string | null,
): Promise<Response> {
  const rawVersion = url.searchParams.get("version")?.trim() ?? "";
  if (!rawVersion || rawVersion.length > 128) {
    return jsonResponse(
      { ok: false, vendor: "flycc", error: "Missing or invalid 'version' parameter" },
      400,
      origin,
    );
  }

  const chipParam = url.searchParams.get("chip");
  const projectParam = url.searchParams.get("project");
  const companyParam = url.searchParams.get("company")?.trim() ?? "";
  const moduleParam = url.searchParams.get("module")?.trim() ?? "";
  const flashSize = url.searchParams.get("flashSize")?.trim().toUpperCase() ?? "4M";
  const force = url.searchParams.get("force") === "1";

  const companyProjectMatch = companyParam.match(/^([A-Za-z]\d{2,4})(?:[_\s-]|$)/);
  const effectiveProjectParam =
    projectParam?.trim() || (companyProjectMatch ? companyProjectMatch[1].toUpperCase() : null);

  const spec = resolveFlyccSpec(rawVersion, chipParam, effectiveProjectParam);
  if (!spec) {
    return jsonResponse(
      {
        ok: false,
        vendor: "flycc",
        currentVersion: rawVersion,
        error: "Unable to resolve FlyCC project/chip from version string",
      },
      400,
      origin,
    );
  }

  const relBase = `/${spec.baseDir}/${spec.project}/${spec.chip}/`;
  const manifestUrl = `http://twsfota.198509.xyz${encodePathSegments(relBase + "fota")}`;

  let manifestXml: string;
  try {
    const res = await fetch(manifestUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (res.status === 404) {
      return jsonResponse(
        {
          ok: false,
          vendor: "flycc",
          project: spec.project,
          chip: spec.chip,
          currentVersion: rawVersion,
          error: `No official FlyCC FOTA manifest found for ${spec.project}/${spec.chip}`,
        },
        404,
        origin,
      );
    }
    if (!res.ok) {
      return jsonResponse(
        {
          ok: false,
          vendor: "flycc",
          project: spec.project,
          chip: spec.chip,
          currentVersion: rawVersion,
          error: `Upstream FlyCC manifest returned HTTP ${res.status}`,
        },
        502,
        origin,
      );
    }
    manifestXml = await readBoundedText(res);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upstream fetch failed";
    return jsonResponse(
      {
        ok: false,
        vendor: "flycc",
        project: spec.project,
        chip: spec.chip,
        currentVersion: rawVersion,
        error: `Failed to fetch FlyCC manifest: ${message}`,
      },
      502,
      origin,
    );
  }

  const entries = parsePropertiesXml(manifestXml);

  // Exact matching logic (critical for S505 & H20 multi-branch safety!)
  let matchedTarget: string | null = null;
  let matchedKey: string | null = null;

  // 1. Exact full key match
  const exact = entries.find((e) => e.key === rawVersion);
  if (exact) {
    matchedKey = exact.key;
    matchedTarget = exact.value;
  }

  // 2. Canonical V-prefixed match (e.g. "310.1.865.8" or "V310.1.605.20.CC" -> "V310.1.605.20")
  if (!matchedTarget) {
    const bareMatch = rawVersion.match(/^V?(\d+\.\d+\.\d+\.\d+)(?:\.CC)?$/i);
    if (bareMatch) {
      const canonicalV = `V${bareMatch[1]}`;
      const vExact = entries.find((e) => e.key === canonicalV);
      if (vExact) {
        matchedKey = vExact.key;
        matchedTarget = vExact.value;
      } else if (companyParam && moduleParam) {
        const modShort = moduleParam.includes("_")
          ? moduleParam.slice(0, moduleParam.lastIndexOf("_"))
          : moduleParam;
        const candidateKeys = [
          `${companyParam}_${moduleParam}_${canonicalV}`,
          `${companyParam}_${modShort}_${canonicalV}`,
        ];
        const compExact = entries.find((e) => candidateKeys.includes(e.key));
        if (compExact) {
          matchedKey = compExact.key;
          matchedTarget = compExact.value;
        }
      } else {
        // Exact trailing _V<major>.<minor>.<proj>.<build> suffix match (only if unambiguous!)
        const suffix = `_${canonicalV}`;
        const suffixMatches = entries.filter((e) => e.key.endsWith(suffix));
        if (suffixMatches.length > 0) {
          const distinctTargets = new Set(suffixMatches.map((e) => e.value));
          if (distinctTargets.size === 1) {
            matchedKey = suffixMatches[0].key;
            matchedTarget = suffixMatches[0].value;
          } else {
            return jsonResponse(
              {
                ok: true,
                vendor: "flycc",
                project: spec.project,
                chip: spec.chip,
                currentVersion: rawVersion,
                latestVersion: null,
                isUpdateAvailable: false,
                ambiguous: true,
                mode: spec.mode,
                files: [],
                releaseNotes: null,
                error:
                  "Multiple hardware branches match this version; provide full firmware key (company + module + version).",
              },
              200,
              origin,
              "public, max-age=120",
            );
          }
        }
      }
    }
  }

  // Forced reinstall: an up-to-date device has no manifest key for its own
  // version, so resolve the newest target folder for the requested branch.
  // The same-version gate below is applied to every forced response, including
  // an ordinary update mapping that appeared between the two checks.
  let forcedReinstall = false;
  if (force && matchedKey && companyParam) {
    // The inherited exact-key lookup also tries a shortened module. For a
    // forced reinstall, never advertise a row from a broader branch: verify
    // the matched key's module or fall through to the strict selector.
    const keyModule = flyccKeyModule(matchedKey, companyParam);
    const lastUnderscore = moduleParam.lastIndexOf("_");
    const suffix =
      lastUnderscore >= 0 ? moduleParam.slice(lastUnderscore + 1) : "";
    const modShort = /^[LR]\d*$/i.test(suffix)
      ? moduleParam.slice(0, lastUnderscore)
      : moduleParam;
    if (keyModule !== moduleParam && keyModule !== modShort) {
      matchedKey = null;
      matchedTarget = null;
    }
  }
  if (!matchedTarget && force) {
    const latest = pickLatestFlyccTarget(entries, companyParam, moduleParam);
    if (latest) {
      matchedKey = latest.key;
      matchedTarget = latest.value;
    }
  }

  if (!matchedTarget) {
    return jsonResponse(
      {
        ok: true,
        vendor: "flycc",
        project: spec.project,
        chip: spec.chip,
        currentVersion: rawVersion,
        latestVersion: rawVersion,
        isUpdateAvailable: false,
        mode: spec.mode,
        files: [],
        releaseNotes: null,
      },
      200,
      origin,
      "public, max-age=120",
    );
  }

  // Validate target folder string is safe before building proxy download paths
  if (
    matchedTarget.includes("..") ||
    matchedTarget.includes("/") ||
    matchedTarget.includes("\\") ||
    /[\x00-\x1f\x7f?#%:@]/.test(matchedTarget)
  ) {
    return jsonResponse(
      {
        ok: false,
        vendor: "flycc",
        project: spec.project,
        chip: spec.chip,
        currentVersion: rawVersion,
        error: "Upstream FlyCC manifest contained an invalid target folder name",
      },
      502,
      origin,
    );
  }

  const shortName = matchedTarget.endsWith("_fota")
    ? matchedTarget.slice(0, -"_fota".length)
    : matchedTarget;
  const latestVersion = extractLatestVersionFromFolder(matchedTarget);
  if (force) {
    const requestedVersion = extractFlyccVersionNumber(rawVersion);
    const sameVersion = Boolean(
      requestedVersion && sameFlyccRelease(latestVersion, requestedVersion),
    );
    if (!sameVersion) {
      // A forced request must never hand back a different build. A non-force
      // check keeps the normal update behavior.
      return jsonResponse(
        {
          ok: true,
          vendor: "flycc",
          project: spec.project,
          chip: spec.chip,
          matchedKey,
          currentVersion: rawVersion,
          latestVersion,
          isUpdateAvailable: false,
          mode: spec.mode,
          files: [],
          releaseNotes: null,
        },
        200,
        origin,
        "public, max-age=120",
      );
    }
    forcedReinstall = true;
  }
  const folderPath = `${relBase}${matchedTarget}/`;

  const files: ProxyFileEntry[] = [];
  if (spec.mode === "unified") {
    const filename = `${shortName}_fota.bin`;
    files.push({
      role: "unified",
      filename,
      proxyPath: buildProxyDownloadPath("flycc", `${folderPath}${filename}`),
    });
  } else if (spec.mode === "dual-lr") {
    const leftName = `${shortName}_left_FotaPackage.bin`;
    const rightName = `${shortName}_right_FotaPackage.bin`;
    files.push(
      {
        role: "left",
        filename: leftName,
        proxyPath: buildProxyDownloadPath("flycc", `${folderPath}${leftName}`),
      },
      {
        role: "right",
        filename: rightName,
        proxyPath: buildProxyDownloadPath("flycc", `${folderPath}${rightName}`),
      },
    );
    if (spec.needsFilesystem) {
      const fsName =
        flashSize === "2M"
          ? `${shortName}_FileSystemImage.bin`
          : `${shortName}_FileSystemPackage.bin`;
      files.push({
        role: "filesystem",
        filename: fsName,
        proxyPath: buildProxyDownloadPath("flycc", `${folderPath}${fsName}`),
      });
    }
  } else {
    // single-rofs (AB1561M headsets like H20 / H230)
    const osName = `${shortName}_FotaPackage.bin`;
    files.push({
      role: "unified",
      filename: osName,
      proxyPath: buildProxyDownloadPath("flycc", `${folderPath}${osName}`),
    });
    if (spec.needsFilesystem) {
      const fsName =
        flashSize === "2M"
          ? `${shortName}_FileSystemImage.bin`
          : `${shortName}_FileSystemPackage.bin`;
      files.push({
        role: "filesystem",
        filename: fsName,
        proxyPath: buildProxyDownloadPath("flycc", `${folderPath}${fsName}`),
      });
    }
  }

  const releaseNotes = await fetchFlyccReleaseNotes(relBase, matchedTarget);

  return jsonResponse(
    {
      ok: true,
      vendor: "flycc",
      project: spec.project,
      chip: spec.chip,
      matchedKey,
      currentVersion: rawVersion,
      latestVersion,
      isUpdateAvailable: !forcedReinstall,
      ...(forcedReinstall ? { reinstallAvailable: true } : {}),
      mode: spec.mode,
      files,
      releaseNotes,
    },
    200,
    origin,
    "public, max-age=120",
  );
}

interface StarfunTokenResponse {
  tokenId?: unknown;
}

interface StarfunUpdateResponse {
  version?: unknown;
  url?: unknown;
  comment?: unknown;
  packagename?: unknown;
}

function getStarfunAuthBody(env: WorkerEnv): string | null {
  if (env.STARFUN_AUTH_BODY && env.STARFUN_AUTH_BODY.trim().length > 0) {
    return env.STARFUN_AUTH_BODY.trim();
  }
  if (env.STARFUN_USER && env.STARFUN_PASS) {
    return JSON.stringify({
      username: env.STARFUN_USER,
      password: env.STARFUN_PASS,
    });
  }
  return null;
}

async function handleStarfunCheck(
  url: URL,
  env: WorkerEnv,
  origin: string | null,
): Promise<Response> {
  const rawModel = url.searchParams.get("model")?.trim() ?? "";
  const normalizedModel = rawModel.replace(/\s+/g, "").toLowerCase();
  if (!normalizedModel || !/^[a-z0-9._-]{1,64}$/.test(normalizedModel)) {
    return jsonResponse(
      { ok: false, vendor: "starfun", error: "Missing or invalid 'model' parameter" },
      400,
      origin,
    );
  }

  const version = url.searchParams.get("version")?.trim() ?? "";
  if (version.length > 64 || (version.length > 0 && !/^[A-Za-z0-9._-]+$/.test(version))) {
    return jsonResponse(
      { ok: false, vendor: "starfun", error: "Invalid 'version' parameter" },
      400,
      origin,
    );
  }

  const mac = url.searchParams.get("mac")?.trim() || "00:00:00:00:00:00";
  if (!/^[0-9A-Fa-f:_-]{1,32}$/.test(mac)) {
    return jsonResponse(
      { ok: false, vendor: "starfun", error: "Invalid 'mac' parameter" },
      400,
      origin,
    );
  }

  const authBody = getStarfunAuthBody(env);
  if (!authBody) {
    return jsonResponse(
      { ok: false, vendor: "starfun", error: "StarFun auth secret is not configured" },
      500,
      origin,
    );
  }

  let tokenId: string;
  try {
    const authRes = await fetch(
      "https://ota.starfun.fun/api/v1/authentication/user",
      {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: authBody,
        redirect: "manual",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      },
    );
    if (!authRes.ok) {
      return jsonResponse(
        {
          ok: false,
          vendor: "starfun",
          model: normalizedModel,
          error: `StarFun authentication failed with HTTP ${authRes.status}`,
        },
        502,
        origin,
      );
    }
    const authText = await readBoundedText(authRes);
    const parsed = JSON.parse(authText) as StarfunTokenResponse;
    if (typeof parsed.tokenId !== "string" || parsed.tokenId.length === 0) {
      return jsonResponse(
        {
          ok: false,
          vendor: "starfun",
          model: normalizedModel,
          error: "StarFun authentication response missing token",
        },
        502,
        origin,
      );
    }
    tokenId = parsed.tokenId;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Auth request failed";
    return jsonResponse(
      {
        ok: false,
        vendor: "starfun",
        model: normalizedModel,
        error: `StarFun authentication error: ${message}`,
      },
      502,
      origin,
    );
  }

  const queryParams = new URLSearchParams();
  queryParams.set("package", normalizedModel);
  if (version.length > 0) {
    queryParams.set("version", version);
  }
  queryParams.set("deviceid", mac);

  const updateUrl = `https://ota.starfun.fun/api/v1/_/appversions/update?${queryParams.toString()}`;

  try {
    const updateRes = await fetch(updateUrl, {
      method: "GET",
      headers: { Authorization: tokenId },
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (updateRes.status === 404 || updateRes.status === 204) {
      return jsonResponse(
        {
          ok: true,
          vendor: "starfun",
          model: normalizedModel,
          currentVersion: version || null,
          latestVersion: version || null,
          isUpdateAvailable: false,
          comment: null,
          file: null,
        },
        200,
        origin,
        "public, max-age=120",
      );
    }

    if (!updateRes.ok) {
      return jsonResponse(
        {
          ok: false,
          vendor: "starfun",
          model: normalizedModel,
          error: `StarFun update query returned HTTP ${updateRes.status}`,
        },
        502,
        origin,
      );
    }

    const text = await readBoundedText(updateRes);
    if (!text.trim()) {
      return jsonResponse(
        {
          ok: true,
          vendor: "starfun",
          model: normalizedModel,
          currentVersion: version || null,
          latestVersion: version || null,
          isUpdateAvailable: false,
          comment: null,
          file: null,
        },
        200,
        origin,
        "public, max-age=120",
      );
    }

    const data = JSON.parse(text) as StarfunUpdateResponse;
    const latestVersion =
      typeof data.version === "string" && data.version.trim().length > 0
        ? data.version.trim()
        : null;
    const comment =
      typeof data.comment === "string" && data.comment.trim().length > 0
        ? data.comment.trim()
        : null;

    let file: { filename: string; proxyPath: string } | null = null;
    if (typeof data.url === "string" && data.url.trim().length > 0) {
      const parsedUrl = new URL(data.url.trim());
      if (
        parsedUrl.hostname === "ota.starfun.fun" &&
        validateVendorPath("starfun", decodeURIComponent(parsedUrl.pathname))
      ) {
        const cleanPath = decodeURIComponent(parsedUrl.pathname);
        const filename = cleanPath.slice(cleanPath.lastIndexOf("/") + 1);
        file = {
          filename,
          proxyPath: buildProxyDownloadPath("starfun", cleanPath),
        };
      }
    }

    const isUpdateAvailable = Boolean(
      file && latestVersion && (!version || latestVersion !== version),
    );

    return jsonResponse(
      {
        ok: true,
        vendor: "starfun",
        model: normalizedModel,
        currentVersion: version || null,
        latestVersion: latestVersion ?? (version || null),
        isUpdateAvailable,
        comment,
        file: isUpdateAvailable ? file : null,
      },
      200,
      origin,
      "public, max-age=120",
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Update query failed";
    return jsonResponse(
      {
        ok: false,
        vendor: "starfun",
        model: normalizedModel,
        error: `StarFun update query error: ${message}`,
      },
      502,
      origin,
    );
  }
}

interface BullSuperApiResponse {
  code?: unknown;
  msg?: unknown;
  data?: {
    leftVersion?: unknown;
    rightVersion?: unknown;
    leftRul?: unknown;
    leftUrl?: unknown;
    rightUrl?: unknown;
    remark?: unknown;
    gray?: unknown;
  } | null;
}

function parseIntOrNull(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return Math.trunc(val);
  if (typeof val === "string" && /^\d+$/.test(val.trim())) {
    return Number.parseInt(val.trim(), 10);
  }
  return null;
}

/**
 * The BullSuper server is addressed by IP (Host header included). Tencent Cloud
 * answers requests carrying a non-ICP-registered domain in Host with a 302 to a
 * block page, so the old DNS-only alias can no longer be used upstream.
 */
const BULLSUPER_UPSTREAM_ORIGIN = `http://${BULLSUPER_IP}`;

function parseBullSuperFileUrl(rawUrl: unknown): { filename: string; proxyPath: string } | null {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.hostname !== BULLSUPER_IP &&
      parsed.hostname !== "bs-ota.airpodsreplicas.com"
    ) {
      return null;
    }
    const cleanPath = decodeURIComponent(parsed.pathname);
    if (!validateVendorPath("bullsuper", cleanPath)) return null;
    const filename = cleanPath.slice(cleanPath.lastIndexOf("/") + 1);
    return {
      filename,
      proxyPath: buildProxyDownloadPath("bullsuper", cleanPath),
    };
  } catch {
    return null;
  }
}

async function handleBullSuperCheck(
  url: URL,
  origin: string | null,
): Promise<Response> {
  const rawOta = url.searchParams.get("otaVersion")?.trim() ?? "";
  const cleaned = rawOta.replace(/^VER=/i, "").trim();
  if (!cleaned || cleaned.length > 128) {
    return jsonResponse(
      { ok: false, vendor: "bullsuper", error: "Missing or invalid 'otaVersion' parameter" },
      400,
      origin,
    );
  }

  const segments = cleaned.split("_").filter((s) => s.length > 0);
  if (segments.length < 5) {
    return jsonResponse(
      {
        ok: false,
        vendor: "bullsuper",
        error: "otaVersion must contain at least 5 underscore-separated segments",
      },
      400,
      origin,
    );
  }

  const deviceType = segments.slice(0, 5).join("_");
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(deviceType)) {
    return jsonResponse(
      { ok: false, vendor: "bullsuper", error: "Invalid BullSuper deviceType format" },
      400,
      origin,
    );
  }

  const currentBuild =
    segments.length >= 6 && /^\d+$/.test(segments[5])
      ? Number.parseInt(segments[5], 10)
      : null;

  const pathAndQuery = `/upgrade?deviceType=${encodeURIComponent(deviceType)}&gray=`;

  try {
    const res = await bullSuperRequest(bullSuperConnect, {
      method: "GET",
      pathAndQuery,
      timeoutMs: UPSTREAM_TIMEOUT_MS,
      maxBodyBytes: MAX_METADATA_BYTES,
    });
    if (!res.ok) {
      await res.body?.cancel();
      return jsonResponse(
        {
          ok: false,
          vendor: "bullsuper",
          deviceType,
          error: `BullSuper server returned HTTP ${res.status}`,
        },
        502,
        origin,
      );
    }

    const text = await readBoundedText(res);
    const parsed = JSON.parse(text) as BullSuperApiResponse;
    const data = parsed.data ?? null;

    if (!data) {
      return jsonResponse(
        {
          ok: true,
          vendor: "bullsuper",
          deviceType,
          currentVersion: currentBuild,
          leftVersion: null,
          rightVersion: null,
          remark: null,
          isUpdateAvailable: false,
          files: [],
        },
        200,
        origin,
        "public, max-age=120",
      );
    }

    const leftVersion = parseIntOrNull(data.leftVersion);
    const rightVersion = parseIntOrNull(data.rightVersion);
    const remark =
      typeof data.remark === "string" && data.remark.trim().length > 0
        ? data.remark.trim()
        : null;

    const leftFile = parseBullSuperFileUrl(data.leftRul ?? data.leftUrl);
    const rightFile = parseBullSuperFileUrl(data.rightUrl);

    const files: ProxyFileEntry[] = [];
    if (leftFile) {
      files.push({ role: "left", ...leftFile });
    }
    if (rightFile) {
      files.push({ role: "right", ...rightFile });
    }

    const targetVersion = Math.max(leftVersion ?? -1, rightVersion ?? -1);
    const isUpdateAvailable =
      files.length > 0 &&
      targetVersion >= 0 &&
      (currentBuild === null ||
        currentBuild === 100000 ||
        currentBuild < targetVersion);

    return jsonResponse(
      {
        ok: true,
        vendor: "bullsuper",
        deviceType,
        currentVersion: currentBuild,
        leftVersion,
        rightVersion,
        remark,
        isUpdateAvailable,
        files,
      },
      200,
      origin,
      "public, max-age=120",
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upstream fetch failed";
    return jsonResponse(
      {
        ok: false,
        vendor: "bullsuper",
        deviceType,
        error: `BullSuper check failed: ${message}`,
      },
      502,
      origin,
    );
  }
}

const VENDOR_PREFIXES: Readonly<Record<Vendor, readonly string[]>> = {
  flycc: ["/tws_fota_bin/", "/headset_fota_bin/"],
  starfun: ["/api/data/update/"],
  bullsuper: ["/profile/upload/"],
};

const VENDOR_ORIGINS: Readonly<Record<Vendor, string>> = {
  flycc: "http://twsfota.198509.xyz",
  starfun: "https://ota.starfun.fun",
  bullsuper: BULLSUPER_UPSTREAM_ORIGIN,
};

function isVendor(val: string): val is Vendor {
  return val === "flycc" || val === "starfun" || val === "bullsuper";
}

function validateVendorPath(vendor: Vendor, relPath: string): boolean {
  if (!relPath || relPath.length > 512) return false;
  if (!relPath.startsWith("/")) return false;
  if (
    relPath.includes("..") ||
    relPath.includes("//") ||
    relPath.includes("\\") ||
    /[\x00-\x1f\x7f?#%:@]/.test(relPath)
  ) {
    return false;
  }

  const allowedPrefixes = VENDOR_PREFIXES[vendor];
  if (!allowedPrefixes.some((prefix) => relPath.startsWith(prefix))) {
    return false;
  }

  const segments = relPath.slice(1).split("/");
  if (segments.length < 2) return false;
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") return false;
    if (!/^[A-Za-z0-9._ +()[\]-]+$/.test(seg)) return false;
  }

  const filename = segments[segments.length - 1];
  if (!/\.(bin|up|zip|ota|img|ufw|fw)$/i.test(filename)) {
    return false;
  }

  return true;
}

async function handleDownload(
  request: Request,
  url: URL,
  origin: string | null,
): Promise<Response> {
  const vendorParam = url.searchParams.get("vendor")?.trim().toLowerCase() ?? "";
  if (!isVendor(vendorParam)) {
    return jsonResponse(
      { ok: false, error: "Invalid 'vendor' parameter (expected flycc, starfun, or bullsuper)" },
      400,
      origin,
    );
  }

  const rawPath = url.searchParams.get("path") ?? "";
  if (!validateVendorPath(vendorParam, rawPath)) {
    return jsonResponse(
      { ok: false, error: "Rejected disallowed or malformed download path" },
      400,
      origin,
    );
  }

  const expectedOrigin = VENDOR_ORIGINS[vendorParam];
  const upstreamUrl = new URL(encodePathSegments(rawPath), expectedOrigin);
  if (upstreamUrl.origin !== expectedOrigin) {
    return jsonResponse(
      { ok: false, error: "Upstream origin mismatch" },
      400,
      origin,
    );
  }

  const upstreamHeaders = new Headers();
  const rangeHeader = request.headers.get("Range")?.trim();
  if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
    upstreamHeaders.set("Range", rangeHeader);
  }

  const upstreamMethod = request.method === "HEAD" ? "HEAD" : "GET";
  let upstreamRes: Response;
  try {
    upstreamRes =
      vendorParam === "bullsuper"
        ? await bullSuperRequest(bullSuperConnect, {
            method: upstreamMethod,
            pathAndQuery: upstreamUrl.pathname,
            range: upstreamHeaders.get("Range"),
            timeoutMs: DOWNLOAD_TIMEOUT_MS,
            maxBodyBytes: MAX_FIRMWARE_BYTES,
          })
        : await fetch(upstreamUrl.toString(), {
            method: upstreamMethod,
            headers: upstreamHeaders,
            redirect: "manual",
            signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
          });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upstream fetch failed";
    return jsonResponse(
      { ok: false, error: `Upstream download failed: ${message}` },
      502,
      origin,
    );
  }

  if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
    await upstreamRes.body?.cancel();
    return jsonResponse(
      { ok: false, error: "Upstream redirects are not permitted" },
      502,
      origin,
    );
  }

  if (upstreamRes.status !== 200 && upstreamRes.status !== 206) {
    await upstreamRes.body?.cancel();
    return jsonResponse(
      { ok: false, error: `Upstream returned HTTP ${upstreamRes.status}` },
      upstreamRes.status === 404 ? 404 : 502,
      origin,
    );
  }

  const headers = buildCorsHeaders(origin);
  headers.set("Content-Type", "application/octet-stream");
  headers.set("Cache-Control", "public, max-age=3600");
  headers.set("X-Content-Type-Options", "nosniff");

  const contentLength = upstreamRes.headers.get("Content-Length");
  if (contentLength) headers.set("Content-Length", contentLength);

  const contentRange = upstreamRes.headers.get("Content-Range");
  if (contentRange) headers.set("Content-Range", contentRange);

  const acceptRanges = upstreamRes.headers.get("Accept-Ranges");
  if (acceptRanges) headers.set("Accept-Ranges", acceptRanges);

  const filename = rawPath.slice(rawPath.lastIndexOf("/") + 1).replace(/["\\]/g, "");
  headers.set("Content-Disposition", `attachment; filename="${filename}"`);

  let body: ReadableStream | null = request.method === "HEAD" ? null : upstreamRes.body;
  if (body && vendorParam === "bullsuper" && contentLength && /^\d+$/.test(contentLength)) {
    // The socket body is a plain ReadableStream; a FixedLengthStream makes the
    // runtime send the real Content-Length instead of chunked encoding.
    const fixed = new FixedLengthStream(Number.parseInt(contentLength, 10));
    body.pipeTo(fixed.writable).catch(() => {});
    body = fixed.readable;
  }

  return new Response(body, {
    status: upstreamRes.status,
    headers,
  });
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    _ctx: ExecutionContext,
  ): Promise<Response> {
    const origin = request.headers.get("Origin");
    if (origin !== null && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ ok: false, error: "Origin not allowed" }, 403, null);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(origin),
      });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse({ ok: false, error: "Method not allowed" }, 405, origin);
    }

    const url = new URL(request.url);
    try {
      switch (url.pathname) {
        case "/":
        case "/health":
          return jsonResponse(
            {
              ok: true,
              service: "airreps-studio-ota",
              endpoints: [
                "/flycc/check",
                "/starfun/check",
                "/bullsuper/check",
                "/download",
              ],
            },
            200,
            origin,
            "public, max-age=60",
          );
        case "/flycc/check":
          return await handleFlyccCheck(url, origin);
        case "/starfun/check":
          return await handleStarfunCheck(url, env, origin);
        case "/bullsuper/check":
          return await handleBullSuperCheck(url, origin);
        case "/download":
          return await handleDownload(request, url, origin);
        default:
          return jsonResponse({ ok: false, error: "Not found" }, 404, origin);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal error";
      console.error(JSON.stringify({ event: "unhandled_error", path: url.pathname, message }));
      return jsonResponse({ ok: false, error: "Internal proxy error" }, 500, origin);
    }
  },
} satisfies ExportedHandler<WorkerEnv>;
