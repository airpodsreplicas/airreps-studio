/** Test-only fake for the `cloudflare:sockets` Socket used by the BullSuper client. */
import type { SocketLike } from "./bullsuperHttp";

const encoder = new TextEncoder();

export interface FakeSocket {
  socket: SocketLike;
  /** Everything the client wrote, decoded as UTF-8. */
  written(): string;
  isClosed(): boolean;
}

/**
 * Serves `parts` in order on the readable side, then EOF (unless `hang`).
 * Strings are UTF-8 encoded; each part becomes one TCP-like read.
 */
export function fakeSocket(
  parts: Array<string | Uint8Array>,
  opts: { hang?: boolean } = {},
): FakeSocket {
  const writes: Uint8Array[] = [];
  let closed = false;
  const queue = parts.map((p) => (typeof p === "string" ? encoder.encode(p) : p));
  const readable = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = queue.shift();
      if (next) {
        controller.enqueue(next);
      } else if (!opts.hang) {
        controller.close();
      }
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      writes.push(chunk);
    },
  });
  return {
    socket: {
      readable,
      writable,
      close: async () => {
        closed = true;
      },
    },
    written: () => {
      const total = writes.reduce((n, w) => n + w.byteLength, 0);
      const all = new Uint8Array(total);
      let off = 0;
      for (const w of writes) {
        all.set(w, off);
        off += w.byteLength;
      }
      return new TextDecoder().decode(all);
    },
    isClosed: () => closed,
  };
}

/** Splits bytes into pieces of `size` to exercise parsing across read boundaries. */
export function splitBytes(data: string | Uint8Array, size: number): Uint8Array[] {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
  return out;
}

export function concatBytes(...parts: Array<string | Uint8Array>): Uint8Array {
  const arrays = parts.map((p) => (typeof p === "string" ? encoder.encode(p) : p));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.byteLength, 0));
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.byteLength;
  }
  return out;
}
