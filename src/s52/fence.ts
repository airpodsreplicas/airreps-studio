/**
 * A fence around the one place a test package may go. The update engine asks each earbud where
 * to put the update and believes the answer. On this board the settings lie right in front of
 * that place and the notes of the start-up program right behind it, so the answer is checked
 * beforehand, and then nothing on this connection can erase or write anywhere else. It changes
 * no command: one that does not belong here is never sent, and the update stops.
 */
import { RACE_CMD, type RaceClient } from "../lib/race";

const PAGE = 0x100;
const SECTOR = 0x1000;
const HEADER = 6;

/** Commands around 0x04xx that change nothing in flash. */
const HARMLESS: readonly number[] = [
  RACE_CMD.STORAGE_PAGE_READ,
  RACE_CMD.STORAGE_LOCK_UNLOCK,
  RACE_CMD.STORAGE_PARTITION_SHA256,
  RACE_CMD.STORAGE_ERASE_STATUS,
];

interface Command {
  cmd: number;
  payload: Uint8Array;
  /** For the earbud that is not connected itself. */
  passedOn: boolean;
}

function commandIn(frame: Uint8Array, passedOn = false): Command {
  const cmd = frame[4] | (frame[5] << 8);
  const payload = frame.subarray(HEADER);
  // [type, number of the other earbud, the command for it]
  return cmd === RACE_CMD.RELAY_PASS_TO_DST ? commandIn(payload.subarray(2), true) : { cmd, payload, passedOn };
}

/** The command in this frame. Throws when it changes flash outside of `from` to `to`, on either earbud. */
export function requireInside(frame: Uint8Array, from: number, to: number): Command {
  const command = commandIn(frame);
  const { cmd, payload: p } = command;
  if (cmd >> 8 !== 0x04 || HARMLESS.includes(cmd)) return command;
  const at = p.length >= 7 ? new DataView(p.buffer, p.byteOffset, p.byteLength).getUint32(3, true) : NaN;
  const [count, storage, size, fits] =
    cmd === RACE_CMD.STORAGE_PARTITION_ERASE
      ? [p[0], p[2], SECTOR, p.length === 11 && new DataView(p.buffer, p.byteOffset).getUint32(7, true) === SECTOR]
      : cmd === RACE_CMD.STORAGE_PAGE_PROGRAM
        ? [p[1], p[0], PAGE, p.length === 7 + PAGE]
        : [0, 0, 1, false];
  if (!fits || count !== 1 || storage !== 0 || at % size !== 0 || at < from || at + size > to) {
    throw new RangeError(`Refused to change flash outside the space of the update: 0x${cmd.toString(16)} at ${at}`);
  }
  return command;
}

interface Watch {
  /** What the earbuds are told, right before it is sent. */
  onCommand: (cmd: number, passedOn: boolean) => void;
  /** The fence has held a command back. To the update that looks like an earbud without an answer. */
  onRefused: (why: Error) => void;
}

/** Puts the fence up on a connection. Returns the function that takes it away. */
export function fence(race: RaceClient, from: number, to: number, { onCommand, onRefused }: Watch): () => void {
  const send = race.sendRaw;
  race.sendRaw = async (frame) => {
    let command: Command;
    try {
      command = requireInside(frame, from, to);
    } catch (why) {
      onRefused(why as Error);
      throw why;
    }
    onCommand(command.cmd, command.passedOn);
    return send.call(race, frame);
  };
  return () => {
    race.sendRaw = send;
  };
}
