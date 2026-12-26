import { canCheckSounds } from "../device/pages";
import type { MessageKey } from "../i18n";
import type { Place } from "../navigation";
import type { Session } from "../session";
import type { GoalId } from "./goals";

/** Where an answer leads: a place in Studio, a goal that may need a connection first, or the report form. */
export type Action = { label: MessageKey } & ({ place: Place } | { goal: GoalId } | { report: true });

export interface Entry {
  /** Also the `section` of a link that opens this one: `?tab=help&section=android`. */
  id: string;
  title: MessageKey;
  answer: MessageKey;
  /** Where an iPhone or iPad needs other advice. */
  answerIos?: MessageKey;
  action?: Action;
  /**
   * Not for an earbud that has only half an update: it must stay out of the case and get the rest
   * first. "ios": only the advice for an iPhone or iPad would send it there.
   */
  notHalfWritten?: "all" | "ios";
  /** Something only some earbuds have. Shown when such a pair is connected. */
  onlyFor?: (session: Session | null) => boolean;
}

const page = (section: string): Place => ({ tab: "help", section });
const LOOK_UP: Action = { label: "help.do.check", place: page("iphone") };
const REPORT: Action = { label: "report.open", report: true };
export const FINISH_UPDATE: Action = { label: "common.openFirmware", goal: "update" };
const UNKNOWN: Entry = {
  id: "unknown",
  title: "help.q.unknown",
  answer: "help.q.unknownA",
  action: { label: "help.do.iphoneCheck", place: { tab: "identity", section: "iphone" } },
};

const POPUP: Entry = {
  id: "popup",
  title: "help.p.popup",
  answer: "help.p.popupA",
  answerIos: "help.p.popupIosA",
  notHalfWritten: "all",
  action: { label: "common.openControls", goal: "popup" },
};

/**
 * What people ask most in the AirReps community, most asked first. "Which AirReps do I
 * have?" is one of them too, but it has a page of its own right next to this list.
 */
export const QUESTIONS: readonly Entry[] = [
  { id: "wont-pair", title: "help.q.pair", answer: "help.q.pairA", action: LOOK_UP },
  { id: "ios27", title: "help.q.ios27", answer: "help.q.ios27A", action: LOOK_UP },
  POPUP,
  { id: "one-side", title: "help.q.side", answer: "help.q.sideA", action: { label: "help.do.problems", place: page("problems") } },
  { id: "android", title: "help.q.android", answer: "help.q.androidA" },
  { id: "only-iphone", title: "help.q.iphone", answer: "help.q.iphoneA" },
  { id: "sound", title: "help.q.sound", answer: "help.q.soundA", action: { label: "help.do.sound", place: { tab: "eq", section: null } } },
  UNKNOWN,
  {
    id: "case-sounds",
    title: "help.q.case",
    answer: "help.q.caseA",
    action: { label: "common.openControls", place: { tab: "controls", section: "wear" } },
  },
  { id: "name", title: "help.q.name", answer: "help.q.nameA" },
  { id: "app", title: "help.q.app", answer: "help.q.appA", answerIos: "help.q.appIosA", action: { label: "help.do.which", place: page("which") } },
  { id: "stay", title: "help.q.stay", answer: "help.q.stayA" },
];

/** "Something is wrong": the same shape, sorted by what people notice. */
export const PROBLEMS: readonly Entry[] = [
  { id: "wont-pair", title: "help.goal.pair", answer: "help.q.pairA", action: LOOK_UP },
  {
    id: "connect",
    title: "help.p.connect",
    answer: "help.p.connectA",
    answerIos: "help.p.connectIosA",
    action: { label: "help.do.connectHelp", place: { tab: "home", section: "connect" } },
    notHalfWritten: "ios",
  },
  {
    id: "side",
    title: "help.p.side",
    answer: "help.p.sideA",
    action: { label: "help.do.soundCheck", goal: "broken" },
    notHalfWritten: "all",
  },
  {
    id: "chimes",
    title: "sounds.check.help",
    answer: "sounds.check.helpAnswer",
    action: { label: "sounds.check.open", place: { tab: "identity", section: "chimes" } },
    onlyFor: canCheckSounds,
  },
  {
    id: "battery",
    title: "help.p.battery",
    answer: "help.p.batteryA",
    action: { label: "help.do.battery", place: { tab: "identity", section: "battery" } },
  },
  {
    id: "hiss",
    title: "help.p.hiss",
    answer: "help.p.hissA",
    action: { label: "common.openControls", place: { tab: "controls", section: "expert" } },
  },
  {
    id: "update",
    title: "help.p.update",
    answer: "help.p.updateA",
    answerIos: "help.p.updateIosA",
    action: FINISH_UPDATE,
    notHalfWritten: "all",
  },
  POPUP,
  UNKNOWN,
  { id: "other", title: "help.p.other", answer: "help.p.otherA", action: REPORT },
];

/** What can be wrong with this pair. Without one, only what can be wrong with any. */
export const problemsFor = (session: Session | null): readonly Entry[] =>
  PROBLEMS.filter(({ onlyFor }) => !onlyFor || onlyFor(session));
