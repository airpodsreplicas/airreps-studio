/**
 * Pure helpers for FlyCC manifest target selection.
 *
 * Kept outside the Worker entrypoint so the branch/version logic can be tested
 * without Cloudflare bindings.
 */

export function extractLatestVersionFromFolder(folderName: string): string {
  const shortName = folderName.endsWith("_fota")
    ? folderName.slice(0, -"_fota".length)
    : folderName;
  const match = shortName.match(/(V\d+(?:\.\d+){2,3})$/i);
  return match ? match[1] : shortName;
}

/** Compare V-prefixed version strings numerically (V310.6.25.13 > V310.6.25.12). */
export function compareFlyccVersions(a: string, b: string): number {
  const parse = (value: string) =>
    value
      .replace(/^V/i, "")
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * H25's FlyCC manifest keys use `31.6.25.x` while the target folder uses
 * `310.6.25.x` for the same release. Normalize the leading major block so the
 * reinstall gate accepts both representations.
 */
export function normalizeFlyccReleaseVersion(version: string): string {
  return version.trim().replace(/^V/i, "").replace(/^31\./, "310.");
}

/** True when both strings describe the same FlyCC release, including H25's 31/310 form. */
export function sameFlyccRelease(a: string, b: string): boolean {
  return normalizeFlyccReleaseVersion(a) === normalizeFlyccReleaseVersion(b);
}

/**
 * Extract the module segment from a manifest key: `company_module_V1.2.3.4`.
 * Used for exact branch matching; substring matching can confuse modules that
 * share a shortened prefix (e.g. `AB1562AE_ENC+` vs `AB1562AE_ENC+_L2`).
 */
export function flyccKeyModule(key: string, company: string): string | null {
  const prefix = `${company}_`;
  if (!key.startsWith(prefix)) return null;
  const rest = key.slice(prefix.length);
  const versionMatch = rest.match(/_V\d+(?:\.\d+){2,3}(?:\.CC)?$/i);
  if (!versionMatch || versionMatch.index === undefined) return null;
  return rest.slice(0, versionMatch.index);
}

/**
 * When the device already runs the newest build there is no manifest key for
 * that version. Resolve the newest target folder so `force=1` can still return
 * the official package for a reinstall.
 *
 * `company`/`module` identify the hardware branch reported by the device. A
 * forced lookup must never cross branches (e.g. S505 build 153 vs another S505
 * build 200), so an unresolved branch returns null instead of a guess.
 */
export function pickLatestFlyccTarget(
  entries: Array<{ key: string; value: string }>,
  company: string,
  module: string,
): { key: string; value: string } | null {
  if (!company) return null;
  let scoped = entries.filter((entry) => entry.key.startsWith(`${company}_`));
  if (scoped.length === 0) return null;
  if (module) {
    // Only strip a real side suffix (`_L`, `_R`, `_L2`…). Stripping `_ENC+`
    // would turn `AB1562AE_ENC+` into the much broader `AB1562AE`.
    const lastUnderscore = module.lastIndexOf("_");
    const suffix = lastUnderscore >= 0 ? module.slice(lastUnderscore + 1) : "";
    const modShort = /^[LR]\d*$/i.test(suffix)
      ? module.slice(0, lastUnderscore)
      : module;
    const withModule = scoped.filter((entry) => {
      const keyModule = flyccKeyModule(entry.key, company);
      return keyModule === module || keyModule === modShort;
    });
    if (withModule.length === 0) return null;
    scoped = withModule;
  } else {
    // Without a module we can only proceed when the company maps to one target.
    const targets = new Set(scoped.map((entry) => entry.value));
    if (targets.size !== 1) return null;
  }

  const byTarget = new Map<string, string>();
  for (const entry of scoped) {
    if (!byTarget.has(entry.value)) byTarget.set(entry.value, entry.key);
  }
  let best: { key: string; value: string } | null = null;
  let bestVersion = "";
  let tied = false;
  for (const [value, key] of byTarget) {
    const version = extractLatestVersionFromFolder(value);
    const cmp = compareFlyccVersions(version, bestVersion);
    if (!best || cmp > 0) {
      best = { key, value };
      bestVersion = version;
      tied = false;
    } else if (cmp === 0 && value !== best.value) {
      // Defer the ambiguity decision until the whole list is scanned: a later
      // higher version must clear a tie between two older targets.
      tied = true;
    }
  }
  return tied ? null : best;
}
