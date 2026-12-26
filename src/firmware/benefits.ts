import type { MessageKey } from "../i18n/en";
import type { FirmwareBenefit } from "../lib/models";

/** "What you get", in the owner's words. */
export const BENEFIT_TEXT: Record<FirmwareBenefit, MessageKey> = {
  icloud: "fw.benefit.icloud",
  popup: "fw.benefit.popup",
  chimesQuieter: "fw.benefit.chimesQuieter",
  chimesRingOut: "fw.benefit.chimesRingOut",
  chimesLonger: "fw.benefit.chimesLonger",
  chimesAirPods: "fw.benefit.chimesAirPods",
  chimesAirPodsPro: "fw.benefit.chimesAirPodsPro",
  chimesUnchanged: "fw.benefit.chimesUnchanged",
  retroSounds: "fw.benefit.retroSounds",
  volumeTicks: "fw.benefit.volumeTicks",
  ticksSofter: "fw.benefit.ticksSofter",
  namePro: "fw.benefit.namePro",
  nameAirPods: "fw.benefit.nameAirPods",
  nameMax: "fw.benefit.nameMax",
  tuningUnchanged: "fw.benefit.tuningUnchanged",
  calibrationKept: "fw.benefit.calibrationKept",
  appleModeRepair: "fw.benefit.appleModeRepair",
  twoAppleDevices: "fw.benefit.twoAppleDevices",
  conversationInStep: "fw.benefit.conversationInStep",
  appleTvVolume: "fw.benefit.appleTvVolume",
  recordsAtOnce: "fw.benefit.recordsAtOnce",
  musicPlaysOn: "fw.benefit.musicPlaysOn",
  playTakesOver: "fw.benefit.playTakesOver",
  nodCorrection: "fw.benefit.nodCorrection",
  iosPairing: "fw.benefit.iosPairing",
  newerIphonesTest: "fw.benefit.newerIphonesTest",
  previousUltra: "fw.benefit.previousUltra",
  makersOwn: "fw.benefit.makersOwn",
};

const NEW_SOUNDS: ReadonlySet<FirmwareBenefit> = new Set<FirmwareBenefit>([
  "chimesQuieter",
  "chimesRingOut",
  "chimesLonger",
  "chimesAirPods",
  "chimesAirPodsPro",
  "retroSounds",
]);

/** Whether someone can hear that this build is on the earbuds. */
export function bringsNewSounds(benefits: readonly FirmwareBenefit[] | undefined): boolean {
  return benefits?.some((b) => NEW_SOUNDS.has(b)) ?? false;
}
