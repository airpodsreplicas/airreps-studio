/**
 * An update that is cut off while the earbuds trade places can leave a few of its own pages in
 * the middle of the chimes of an earbud, under lists that still fit. That looks like a set of
 * chimes nobody knows, which Studio never touches, so both ways on would stay closed for good.
 *
 * It counts as damaged chimes only once every single page that is not the maker's was read and
 * is either erased or from the packages of the guided page. Anything else is somebody's own set
 * and stays one.
 */
import type { RaceClient } from "../lib/race";
import type { EarbudSounds } from "../lib/soundRestore";

const SECTOR = 0x1000;
const PAGE = 0x100;

/** Proven on this connection, for exactly these sectors of this earbud. */
const proven = new WeakMap<RaceClient, Set<string>>();
const nameOf = ({ side, wrong }: Pick<EarbudSounds, "side" | "wrong">) => `${side} ${wrong.join()}`;

export const isOurDamage = (race: RaceClient, earbud: EarbudSounds): boolean =>
  earbud.found === "other" && (proven.get(race)?.has(nameOf(earbud)) ?? false);

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** `known`: the pages that our packages and the maker's chimes have at an address. Reads until one is neither. */
export async function proveOurDamage(
  race: RaceClient,
  earbud: EarbudSounds,
  readPage: (addr: number) => Promise<Uint8Array | null>,
  known: (addr: number) => Uint8Array[],
): Promise<void> {
  const area = earbud.soundPartition;
  if (earbud.found !== "other" || !area) return;
  for (const sector of earbud.wrong) {
    for (let at = 0; at < SECTOR; at += PAGE) {
      const addr = area.start + sector * SECTOR + at;
      const page = await readPage(addr);
      if (!page || !(page.every((b) => b === 0xff) || known(addr).some((k) => same(k, page)))) return;
    }
  }
  const names = proven.get(race) ?? new Set();
  proven.set(race, names.add(nameOf(earbud)));
}
