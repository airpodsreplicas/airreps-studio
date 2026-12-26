/** Whether the connected S52 earbuds, or those that were here last, need the guided page. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { loadAllTexts } from "../i18n";
import { fetchPart } from "../platform/fetchPart";
import { useSession } from "../session";
import { readStore } from "../util";
import { isS52, JOURNAL_KEY } from "./place";
import type { Waiting } from "./waiting";

type Logic = typeof import("./waiting");
let loaded: Logic | null = null;

async function loadLogic(): Promise<Logic> {
  const [logic] = await Promise.all([fetchPart(() => import("./waiting")), loadAllTexts()]);
  return (loaded = logic);
}

const never = () => () => {};

export function useWaiting(): Waiting | null {
  const { session } = useSession();
  const [logic, setLogic] = useState(loaded);
  const wanted = isS52(session) || (session === null && readStore(JOURNAL_KEY) !== null);
  useEffect(() => {
    if (!wanted || logic) return;
    let gone = false;
    // Without it there is just no notice. The guided page itself says how far everything is.
    loadLogic().then(
      (l) => !gone && setLogic(l),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [wanted, logic]);
  const get = () => logic?.waitingFor(session) ?? null;
  return useSyncExternalStore(logic?.onWaiting ?? never, get, get);
}
