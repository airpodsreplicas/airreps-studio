import { reportedVersion } from "../deviceView";
import { stableDeviceKey } from "../lib/deviceKey";
import { shownVersionAfterUpdate, type CommunityFirmwareEntry } from "../lib/models";
import { useSession, type Session } from "../session";
import { buildLabel, recommendFor, sameVersion, shortVersion, type Recommendation } from "./builds";
import { buildsForPair, modelUnread } from "./compatible";
import { useInstalledCheck, type InstalledCheck } from "./installedCheck";
import { useInstall, type Installed } from "./installs";

/** What the Home screen shows about the firmware. Filled by the Firmware section. */
export interface FirmwareSummary {
  /** Short name of what is installed, e.g. "ULTRA v1.7.0" or "865.8". */
  installed: string | null;
  /** The build recommended for this exact pair, when it is not installed. */
  recommended: string | null;
  /** `latest` only when the recommended build is known to be installed. */
  state: "update" | "latest" | "none" | "unknown";
}

export interface FirmwareStatus {
  /** The version as the earbuds report it. */
  reported: string | null;
  /** Who made what is installed, when the version leaves no doubt. */
  channel: CommunityFirmwareEntry["channel"] | null;
  /** Every build made for this pair. */
  builds: CommunityFirmwareEntry[];
  recommendation: Recommendation;
  /** What Studio installed or found here before. A note, not a reading. */
  noted: Installed | null;
  check: InstalledCheck | null;
}

/** Whose build this is. Several builds can report the same number, and then nobody can tell. */
function channelOf(
  session: Session,
  builds: CommunityFirmwareEntry[],
  reported: string | null,
  verified: CommunityFirmwareEntry | null,
): FirmwareStatus["channel"] {
  if (verified) return verified.channel;
  // Early builds of the community kept the number of the official one.
  if (session.chipset === "yfy" && session.info.isUnpatched86510) return null;
  const matching = builds.filter((b) =>
    // A test build goes on earbuds that show this number already, so it says nothing about them.
    [b.version, b.tester ? null : shownVersionAfterUpdate(b.version)].some((v) => sameVersion(reported, v)),
  );
  const channels = new Set(matching.map((b) => b.channel));
  return channels.size === 1 ? matching[0].channel : null;
}

export function firmwareStatus(
  session: Session,
  check: InstalledCheck | null,
  noted: FirmwareStatus["noted"],
): FirmwareStatus {
  const reported = reportedVersion(session);
  const builds = buildsForPair(session);
  const verified = check?.result?.matchedEntry ?? null;
  return {
    reported,
    channel: channelOf(session, builds, reported, verified),
    builds,
    recommendation: modelUnread(session)
      ? { state: "unread", build: null }
      : recommendFor(builds, reported, verified?.id ?? null, noted?.build ?? null),
    // What the memory of the earbuds says beats what Studio remembers.
    noted: verified ? null : noted,
    check,
  };
}

export function useFirmwareStatus(session: Session | null): FirmwareStatus | null {
  const check = useInstalledCheck(session);
  const reported = session ? reportedVersion(session) : null;
  const noted = useInstall(session ? stableDeviceKey(session) : null, reported);
  return session ? firmwareStatus(session, check, noted) : null;
}

export function summaryOf({ reported, recommendation, noted }: FirmwareStatus): FirmwareSummary {
  const installed = reported && shortVersion(reported);
  const { state, build } = recommendation;
  if (state === "installed") return { installed, recommended: null, state: "latest" };
  if (state === "none" || state === "unread") return { installed, recommended: null, state: "none" };
  // Installed by Studio before, older than a test build, or made from older firmware: nothing to push.
  if (state !== "update" || noted?.build.id === build.id) return { installed, recommended: null, state: "unknown" };
  return { installed, recommended: buildLabel(build), state: "update" };
}

export function useFirmwareSummary(): FirmwareSummary | null {
  const status = useFirmwareStatus(useSession().session);
  return status && summaryOf(status);
}
