import {
  Archive,
  BellOff,
  Cpu,
  Fingerprint,
  History,
  ListChecks,
  Share2,
  Smartphone,
  Stethoscope,
  Tag,
} from "lucide-react";
import type { IconType } from "../components/ui";
import { describeSession } from "../deviceView";
import type { MessageKey } from "../i18n";
import { iphoneIdentityCheckApplies } from "../lib/appleModeBuilds";
import { isS52 } from "../s52/place";
import type { Session } from "../session";

/** The pages inside Device, as they appear in the address (`?tab=identity&section=serial`). */
export type DevicePageId =
  | "name"
  | "serial"
  | "iphone"
  | "check"
  | "chimes"
  | "backup"
  | "battery"
  | "card"
  | "supports"
  | "details";

interface DevicePage {
  icon: IconType;
  title: MessageKey;
  sub: MessageKey;
  /** Said once under the page title, where the page itself does not explain what it is for. */
  intro?: MessageKey;
}

export const DEVICE_PAGES: Record<DevicePageId, DevicePage> = {
  name: { icon: Tag, title: "device.name.title", sub: "device.name.sub" },
  serial: { icon: Fingerprint, title: "device.serial.title", sub: "device.serial.sub" },
  iphone: { icon: Smartphone, title: "device.iphone.title", sub: "device.iphone.sub" },
  check: { icon: Stethoscope, title: "device.check.title", sub: "device.check.sub" },
  chimes: { icon: BellOff, title: "sounds.check.title", sub: "sounds.check.sub", intro: "sounds.check.intro" },
  backup: { icon: Archive, title: "device.backup.title", sub: "device.backup.sub" },
  battery: { icon: History, title: "device.battery.title", sub: "device.battery.sub" },
  card: { icon: Share2, title: "device.card.title", sub: "device.card.sub", intro: "device.card.intro" },
  supports: { icon: ListChecks, title: "device.supports.title", sub: "device.supports.sub" },
  details: { icon: Cpu, title: "device.details.title", sub: "device.details.sub" },
};

/**
 * The pages this pair has, in the groups the list shows them in. A page that could only say
 * "not possible" is left out: Bluetrum earbuds tell no name, serial number or battery level.
 */
export function devicePageGroups(session: Session): DevicePageId[][] {
  const { chipset } = session;
  const iphone: DevicePageId[] = [];
  if (chipset !== "bluetrum") iphone.push("name", "serial");
  if (iphoneCheckProject(session)) iphone.push("iphone");
  const care: DevicePageId[] = ["check"];
  if (canCheckSounds(session)) care.push("chimes");
  if (chipset === "yfy") care.push("backup");
  if (chipset !== "bluetrum") care.push("battery");
  care.push("card");
  return [iphone, care, ["supports", "details"]].filter((group) => group.length > 0) as DevicePageId[][];
}

/** The project the iPhone check is verified on, or null when it does not apply to this pair. */
export function iphoneCheckProject(session: Session): string | null {
  const project = session.chipset === "yfy" ? describeSession(session).model?.yfyProject : null;
  return project && iphoneIdentityCheckApplies(project) ? project : null;
}

/**
 * Earbuds that can lose their chimes to an update, on the one board Studio has the original
 * sounds of. The other boards with that problem are refused by the check itself.
 */
export const canCheckSounds = isS52;

/** The page the address names, when this pair has it. */
export function readDevicePage(session: Session, section: string | null): DevicePageId | null {
  return devicePageGroups(session).flat().find((id) => id === section) ?? null;
}
