import { useCallback, useEffect, useRef, useState } from "react";
import { closeTopDialog, onDialogChange } from "./components/useDialog";
import { S52_TEST } from "./s52test/enabled";
import { isTestPage } from "./s52test/place";

export type TabId = "home" | "controls" | "eq" | "firmware" | "identity" | "lab" | "help";

/** Every addressable tab. `?tab=lab` and `?tab=help` have no place in the tab bars. */
export const TAB_IDS: TabId[] = ["home", "controls", "eq", "firmware", "identity", "lab", "help"];

/** The five sections in the header and the phone tab bar. */
export const MAIN_TAB_IDS: TabId[] = ["home", "controls", "eq", "firmware", "identity"];

/** Where the user is: a section, and for some sections a page inside it. */
export interface Place {
  tab: TabId;
  /** Page inside a section, such as `touch` in Controls. Null is the section's first page. */
  section: string | null;
}

/** What Studio keeps in `history.state`, so Back walks through the app instead of leaving it. */
interface Entry extends Place {
  studio: true;
  /** 0 is where the visitor arrived: one more Back leaves Studio. */
  index: number;
  scrollY: number;
  /** One step back is another place. Not after a step that was only added on top of this one. */
  moved: boolean;
  /** The id of what was pressed here to get further. Back puts the focus on it again. */
  pressed?: string;
}

export function readPlace(search: string): Place | null {
  const params = new URLSearchParams(search);
  const section = params.get("section");
  // `?section=connect` is a page of Home, which is not named in the address.
  const tab = params.get("tab") ?? (section && "home");
  if (!tab || !(TAB_IDS as string[]).includes(tab)) return null;
  return { tab: tab as TabId, section: section && /^[a-z0-9-]{1,40}$/.test(section) ? section : null };
}

/** The query string for a place. Other keys (`?demo=`, `?report`) stay; Home needs none. */
export function placeSearch(place: Place, search: string): string {
  const params = new URLSearchParams(search);
  params.delete("tab");
  params.delete("section");
  if (place.tab !== "home") params.set("tab", place.tab);
  if (place.section) params.set("section", place.section);
  // `?demo` and `?demo=` mean the same; keep the short form people paste.
  const text = params.toString().replace(/=(?=&|$)/g, "");
  return text ? `?${text}` : "";
}

function entryOf(state: unknown): Entry | null {
  const s = state as Partial<Entry> | null;
  return s && s.studio === true && typeof s.index === "number" ? (s as Entry) : null;
}

const START: Place = { tab: "home", section: null };

/** How long a page may take to grow as tall as it was. */
const GROW_MS = 2000;

/**
 * Scrolls to where somebody was, once what they saw is there again. A slow phone needs more than
 * a frame for that. Whoever scrolls by hand in the meantime stays where they went.
 */
export function scrollBack(top: number): void {
  const until = performance.now() + GROW_MS;
  let left: number | null = null;
  const step = () => {
    const end = document.documentElement.scrollHeight - window.innerHeight;
    if (left !== null && Math.abs(window.scrollY - Math.min(left, end)) > 1) return;
    window.scrollTo({ top });
    left = window.scrollY;
    if (left < top - 1 && performance.now() < until) requestAnimationFrame(step);
  };
  requestAnimationFrame(() => requestAnimationFrame(step));
}

/** Where the keyboard was, unless the page that has just opened put it somewhere itself. */
function focusBack(id: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (document.activeElement?.matches("body, [data-section]")) document.getElementById(id)?.focus({ preventScroll: true });
    }),
  );
}

/** The place in the address. */
export const currentPlace = (): Place => readPlace(window.location.search) ?? START;

/**
 * The history entry on screen. The one a visitor arrives on is marked by whoever needs it first:
 * a component can open another section before `useNavigation` has run its own effect.
 */
const currentEntry = (): Entry =>
  entryOf(history.state) ?? { ...currentPlace(), studio: true, index: 0, scrollY: 0, moved: false };

/** Where the last tap was, and where and when one opened something. */
let lastTap = { x: 0, y: 0 };
let openedBy = { x: 0, y: 0, at: -Infinity };

/** The last tap has put something new in its place, which a second tap is not meant for. */
export function ignoreDoubleTap(): void {
  openedBy = { ...lastTap, at: performance.now() };
}

function push(next: Place): void {
  const current = currentEntry();
  const moved = !samePlace(next, current);
  if (moved) ignoreDoubleTap();
  const pressed = document.activeElement?.id || undefined;
  history.replaceState({ ...current, scrollY: window.scrollY, pressed }, "");
  const entry: Entry = { ...next, studio: true, index: current.index + 1, scrollY: 0, moved };
  history.pushState(entry, "", window.location.pathname + placeSearch(next, window.location.search));
}

/** One step at the same place, for something Back should undo, such as a picked goal. */
export function pushStep(): void {
  ignoreDoubleTap();
  push(currentPlace());
}

/** A second tap on the same spot this soon was not meant for what has just opened under it. */
const DOUBLE_TAP_MS = 400;
const DOUBLE_TAP_PX = 24;

function stopDoubleTap(e: MouseEvent): void {
  // The keyboard presses buttons without a place on the screen.
  if (e.detail === 0) return;
  const near = Math.hypot(e.clientX - openedBy.x, e.clientY - openedBy.y) < DOUBLE_TAP_PX;
  if (near && e.timeStamp - openedBy.at < DOUBLE_TAP_MS) {
    e.preventDefault();
    e.stopPropagation();
  } else {
    lastTap = { x: e.clientX, y: e.clientY };
  }
}

const samePlace = (a: Place, b: Place) => a.tab === b.tab && a.section === b.section;

/** Shows the question and calls `leave` once the owner agrees. */
type LeaveQuestion = (leave: () => void) => void;
let leaveQuestion: LeaveQuestion | null = null;

/** For work that leaving the section would end, such as a running read in the Lab. */
export function askBeforeLeaving(question: LeaveQuestion): () => void {
  leaveQuestion = question;
  return () => {
    if (leaveQuestion === question) leaveQuestion = null;
  };
}

/** How long "press Back again to leave" stands before Back is caught again. */
export const LEAVE_WINDOW_MS = 3000;

/**
 * Sections as browser history. Two things must never happen by accident:
 * - Back during a firmware update (it is ignored), and
 * - Back out of Studio while earbuds are connected, because that ends the link. The first
 *   Back only warns (`onLeaveWarning`); a second one within three seconds leaves.
 */
export function useNavigation(opts: {
  /** Firmware is being written: stay where the progress is. */
  isLocked: () => boolean;
  /** Real earbuds are connected. */
  isConnected: () => boolean;
  onLeaveWarning: () => void;
}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const [place, setPlace] = useState<Place>(currentPlace);
  const placeRef = useRef(place);
  /** Waits for the `popstate` we cause ourselves with `history.go(1)`: what to do once it is there. */
  const onForward = useRef<(() => void) | null>(null);

  const show = useCallback((next: Place, scrollY: number) => {
    placeRef.current = next;
    setPlace(next);
    scrollBack(scrollY);
  }, []);

  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    history.replaceState(currentEntry(), "");
    let rearm: number | undefined;
    const goForwardAgain = (then = () => {}) => {
      onForward.current = then;
      history.go(1);
    };
    const onPop = (e: PopStateEvent) => {
      if (onForward.current) {
        onForward.current();
        onForward.current = null;
        return;
      }
      openedBy.at = -Infinity;
      if (optsRef.current.isLocked()) {
        goForwardAgain();
        return;
      }
      // Back closes what lies on top first, as people know it from apps.
      if (closeTopDialog()) {
        goForwardAgain();
        return;
      }
      const entry = entryOf(e.state);
      if (!entry) return;
      if (leaveQuestion && entry.tab !== placeRef.current.tab) {
        // The question is a dialog, and dialogs count on standing at the current entry.
        goForwardAgain(() =>
          leaveQuestion?.(() => {
            leaveQuestion = null;
            history.back();
          }),
        );
        return;
      }
      const next = { tab: entry.tab, section: entry.section };
      if (entry.index === 0 && optsRef.current.isConnected()) {
        if (samePlace(next, placeRef.current)) {
          optsRef.current.onLeaveWarning();
          window.clearTimeout(rearm);
          rearm = window.setTimeout(() => {
            // Unless a section was opened from here in the meantime.
            if (currentEntry().index === 0) goForwardAgain();
          }, LEAVE_WINDOW_MS);
          return;
        }
        // Another place was on screen, so this Back only means the first one. It is shown on the
        // step above, which leaves this one for the warning. A new step would not do: browsers skip
        // those that a page adds without a tap, and Back would leave at once.
        goForwardAgain(() => {
          const search = placeSearch(next, window.location.search);
          history.replaceState({ ...entry, index: 1 }, "", window.location.pathname + search);
        });
      }
      show(next, entry.scrollY);
      if (entry.pressed) focusBack(entry.pressed);
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("click", stopDoubleTap, true);
    return () => {
      window.clearTimeout(rearm);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("click", stopDoubleTap, true);
    };
  }, [show]);

  /** Opens a section, always at its top. Leaving Firmware during an update is refused. */
  const go = useCallback(
    (tab: TabId, section: string | null = null) => {
      if (optsRef.current.isLocked() && tab !== "firmware" && !(S52_TEST && isTestPage(tab, section))) return;
      const next = { tab, section };
      const open = () => {
        if (!samePlace(next, placeRef.current)) push(next);
        show(next, 0);
      };
      if (leaveQuestion && tab !== placeRef.current.tab) leaveQuestion(open);
      else open();
    },
    [show],
  );

  /** One step back inside a section: real Back when that is where we came from. */
  const up = useCallback(() => {
    if (currentEntry().moved) history.back();
    else go(placeRef.current.tab, null);
  }, [go]);

  /**
   * Puts an entry on top of the one the visitor arrived on, so that the next Back stays in
   * Studio: it warns while earbuds are connected, or closes the open dialog.
   */
  const guardLeaving = useCallback(() => {
    if (currentEntry().index === 0) push(currentPlace());
  }, []);
  useEffect(
    () =>
      onDialogChange((isOpen) => {
        // The second tap would hit the dark area next to the dialog, or the page once it is gone.
        ignoreDoubleTap();
        if (isOpen) guardLeaving();
      }),
    [guardLeaving],
  );

  return { place, go, up, guardLeaving };
}
