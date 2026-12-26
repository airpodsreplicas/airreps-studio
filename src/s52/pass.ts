/**
 * The one way an update gets onto S52 earbuds. Studio refuses every other one, because it erases
 * their sounds (`updateWipesSounds` in lib/fota.ts). A pass lifts that refusal for one attempt
 * to install, and only for the two packages of the guided page. `flow.ts` issues it once the
 * check of the connected pair has passed, and takes it back when the attempt is over.
 *
 * It opens nothing else: another file, another model, a file for the other earbud, a low
 * battery and everything the update engine looks at itself are refused as before.
 */
import type { FotaPackageInfo, FotaProjectMatch } from "../lib/fota";
import { SIDES, TEST_FILES } from "./files";

/** Worth something only while it is in `valid`: a copy, or an object made up elsewhere, is not. */
export interface S52Pass {
  readonly issuedAt: number;
}

const valid = new WeakSet<S52Pass>();

export function issuePass(): S52Pass {
  const pass: S52Pass = Object.freeze({ issuedAt: Date.now() });
  valid.add(pass);
  return pass;
}

export function takeBack(pass: S52Pass | null): void {
  if (pass) valid.delete(pass);
}

/** Whether this refusal is the one the guided page may lift, for exactly this package. */
export function passLifts(
  pass: S52Pass | undefined,
  pkg: Pick<FotaPackageInfo, "sha256Valid" | "computedSha256" | "fileSize" | "version">,
  refused: FotaProjectMatch,
): boolean {
  if (!pass || !valid.has(pass)) return false;
  if (refused.text?.key !== "flash.model.wipesSounds") return false;
  if (refused.deviceProject !== "S52" || refused.pkgProject !== "S52") return false;
  return SIDES.map((side) => TEST_FILES[side]).some(
    (file) =>
      pkg.sha256Valid &&
      pkg.computedSha256 === file.payloadSha256 &&
      pkg.fileSize === file.size &&
      pkg.version === file.version,
  );
}
