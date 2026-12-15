/**
 * Minimal HTTP/1.1 client for the BullSuper (HR) OTA server, spoken over a raw
 * TCP socket from `cloudflare:sockets`.
 *
 * Why: the BullSuper server lives on Tencent Cloud in China. Workers `fetch()`
 * cannot target a bare IP address, so the proxy used to reach it through a
 * DNS-only hostname. Tencent now intercepts any request whose Host header is a
 * domain without an ICP licence and answers `302` to a block page. The same
 * request with `Host: <ip>` still returns the real JSON / firmware, so this
 * module connects to the IP directly and sends `Host: <ip>` itself.
 *
 * Scope is deliberately narrow:
 *   - the address is a constant (never taken from input);
 *   - only GET / HEAD, only an origin-form path, only an optional `Range`;
 *   - redirects are never followed: any non-2xx status comes back without a
 *     body and the socket is closed;
 *   - head and body sizes are capped and the whole exchange has a deadline.
 */

export const BULLSUPER_IP = "43.138.251.38";
export const BULLSUPER_PORT = 80;
export const BULLSUPER_USER_AGENT = "AirRepsStudio-OTA-Proxy/1.0";

/** Status line + headers, all lines together. */
const MAX_HEAD_BYTES = 16 * 1024;
const MAX_HEADER_LINES = 100;
const MAX_CHUNK_LINE_BYTES = 1024;
const MAX_INTERIM_RESPONSES = 5;
const BODY_READ_SIZE = 64 * 1024;

/** The subset of the Workers `Socket` this client uses (mockable in tests). */
export interface SocketLike {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
}

export type ConnectFn = (address: { hostname: string; port: number }) => SocketLike;

export class BullSuperHttpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BullSuperHttpError";
  }
}

export interface BullSuperRequestOptions {
  method: "GET" | "HEAD";
  /** Origin-form request target, e.g. `/upgrade?deviceType=X&gray=`. */
  pathAndQuery: string;
  /** Passed through only when it is a single `bytes=a-b` range. */
  range?: string | null;
  /** Deadline for the whole exchange, body included (like AbortSignal.timeout on fetch). */
  timeoutMs: number;
  /** Larger bodies are refused (Content-Length) or cut off with a stream error. */
  maxBodyBytes: number;
}

const PATH_RE = /^\/[\x21-\x7e]{0,2047}$/;
const RANGE_RE = /^bytes=\d*-\d*$/;
const STATUS_LINE_RE = /^HTTP\/1\.[01] (\d{3})(?: [^\x00-\x08\x0a-\x1f\x7f]*)?$/;
const TOKEN_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

export function buildBullSuperRequestHead(opts: Pick<BullSuperRequestOptions, "method" | "pathAndQuery" | "range">): string {
  if (opts.method !== "GET" && opts.method !== "HEAD") {
    throw new BullSuperHttpError("Unsupported method");
  }
  if (!PATH_RE.test(opts.pathAndQuery)) {
    throw new BullSuperHttpError("Invalid request path");
  }
  const lines = [
    `${opts.method} ${opts.pathAndQuery} HTTP/1.1`,
    `Host: ${BULLSUPER_IP}`,
    `User-Agent: ${BULLSUPER_USER_AGENT}`,
    "Accept: */*",
    "Connection: close",
  ];
  const range = opts.range?.trim();
  if (range && RANGE_RE.test(range)) {
    lines.push(`Range: ${range}`);
  }
  return `${lines.join("\r\n")}\r\n\r\n`;
}

/** Buffered reader over the socket with a shared deadline. */
class SocketReader {
  private buf: Uint8Array = new Uint8Array(0);
  private eof = false;

  constructor(
    private readonly reader: ReadableStreamDefaultReader<Uint8Array>,
    private readonly deadline: Promise<never>,
  ) {}

  private async fill(): Promise<boolean> {
    if (this.eof) return false;
    const { done, value } = await Promise.race([this.reader.read(), this.deadline]);
    if (done) {
      this.eof = true;
      return false;
    }
    if (!value || value.byteLength === 0) return true;
    if (this.buf.byteLength === 0) {
      this.buf = value;
    } else {
      const merged = new Uint8Array(this.buf.byteLength + value.byteLength);
      merged.set(this.buf, 0);
      merged.set(value, this.buf.byteLength);
      this.buf = merged;
    }
    return true;
  }

  /** One line without its CRLF (a bare LF is tolerated). Null on a clean EOF. */
  async readLine(maxBytes: number): Promise<string | null> {
    let scanned = 0;
    for (;;) {
      const idx = this.buf.indexOf(0x0a, scanned);
      if (idx !== -1) {
        const end = idx > 0 && this.buf[idx - 1] === 0x0d ? idx - 1 : idx;
        if (end > maxBytes) throw new BullSuperHttpError("Upstream header line too long");
        const line = bytesToLatin1(this.buf.subarray(0, end));
        this.buf = this.buf.subarray(idx + 1);
        return line;
      }
      scanned = this.buf.byteLength;
      if (scanned > maxBytes) throw new BullSuperHttpError("Upstream header line too long");
      if (!(await this.fill())) {
        if (this.buf.byteLength === 0) return null;
        throw new BullSuperHttpError("Upstream response ended mid-line");
      }
    }
  }

  /** Up to `max` bytes; null on EOF. */
  async readUpTo(max: number): Promise<Uint8Array | null> {
    while (this.buf.byteLength === 0) {
      if (!(await this.fill())) return null;
    }
    const take = Math.min(max, this.buf.byteLength);
    const out = this.buf.slice(0, take);
    this.buf = this.buf.subarray(take);
    return out;
  }
}

interface ParsedHead {
  status: number;
  headers: Headers;
  headBytes: number;
}

async function readHead(r: SocketReader): Promise<ParsedHead> {
  let headBytes = 0;
  const take = async (): Promise<string | null> => {
    const line = await r.readLine(MAX_HEAD_BYTES);
    if (line !== null) {
      headBytes += line.length + 2;
      if (headBytes > MAX_HEAD_BYTES) {
        throw new BullSuperHttpError("Upstream response head exceeds size limit");
      }
    }
    return line;
  };

  for (let interim = 0; interim <= MAX_INTERIM_RESPONSES; interim++) {
    const statusLine = await take();
    if (statusLine === null) {
      throw new BullSuperHttpError("Upstream closed the connection without a response");
    }
    const m = STATUS_LINE_RE.exec(statusLine);
    if (!m) throw new BullSuperHttpError("Malformed upstream status line");
    const status = Number.parseInt(m[1], 10);

    const headers = new Headers();
    for (let count = 0; ; count++) {
      if (count > MAX_HEADER_LINES) {
        throw new BullSuperHttpError("Too many upstream header lines");
      }
      const line = await take();
      if (line === null) throw new BullSuperHttpError("Upstream response ended inside headers");
      if (line === "") break;
      if (line[0] === " " || line[0] === "\t") {
        throw new BullSuperHttpError("Malformed upstream header (folded line)");
      }
      const colon = line.indexOf(":");
      const name = colon > 0 ? line.slice(0, colon) : "";
      if (!TOKEN_RE.test(name)) throw new BullSuperHttpError("Malformed upstream header");
      const value = line.slice(colon + 1).trim();
      try {
        headers.append(name, value);
      } catch {
        throw new BullSuperHttpError("Malformed upstream header value");
      }
    }

    if (status >= 100 && status < 200) {
      if (status === 101) throw new BullSuperHttpError("Unexpected protocol switch from upstream");
      continue; // interim response (e.g. 100 Continue); the real one follows
    }
    if (status < 200 || status > 599) {
      throw new BullSuperHttpError("Malformed upstream status code");
    }
    return { status, headers, headBytes };
  }
  throw new BullSuperHttpError("Too many interim upstream responses");
}

type Framing =
  | { kind: "length"; length: number }
  | { kind: "chunked" }
  | { kind: "close" };

function decideFraming(headers: Headers, maxBodyBytes: number): Framing {
  const te = headers.get("transfer-encoding");
  const cl = headers.get("content-length");
  if (te !== null) {
    if (cl !== null) {
      throw new BullSuperHttpError("Upstream sent both Transfer-Encoding and Content-Length");
    }
    if (te.trim().toLowerCase() !== "chunked") {
      throw new BullSuperHttpError("Unsupported upstream Transfer-Encoding");
    }
    return { kind: "chunked" };
  }
  if (cl !== null) {
    const values = cl.split(",").map((v) => v.trim());
    if (!values.every((v) => /^\d{1,15}$/.test(v)) || new Set(values).size !== 1) {
      throw new BullSuperHttpError("Malformed upstream Content-Length");
    }
    const length = Number.parseInt(values[0], 10);
    if (length > maxBodyBytes) {
      throw new BullSuperHttpError("Upstream response exceeds size limit");
    }
    return { kind: "length", length };
  }
  return { kind: "close" };
}

async function* bodyChunks(
  r: SocketReader,
  framing: Framing,
  maxBodyBytes: number,
): AsyncGenerator<Uint8Array> {
  if (framing.kind === "length") {
    let remaining = framing.length;
    while (remaining > 0) {
      const chunk = await r.readUpTo(Math.min(remaining, BODY_READ_SIZE));
      if (chunk === null) throw new BullSuperHttpError("Upstream response body was truncated");
      remaining -= chunk.byteLength;
      yield chunk;
    }
    return;
  }

  if (framing.kind === "close") {
    let total = 0;
    for (;;) {
      const chunk = await r.readUpTo(BODY_READ_SIZE);
      if (chunk === null) return;
      total += chunk.byteLength;
      if (total > maxBodyBytes) {
        throw new BullSuperHttpError("Upstream response exceeds size limit");
      }
      yield chunk;
    }
  }

  // chunked
  let total = 0;
  for (;;) {
    const sizeLine = await r.readLine(MAX_CHUNK_LINE_BYTES);
    if (sizeLine === null) throw new BullSuperHttpError("Upstream chunked body was truncated");
    const sizeText = sizeLine.split(";", 1)[0].trim();
    if (!/^[0-9A-Fa-f]{1,8}$/.test(sizeText)) {
      throw new BullSuperHttpError("Malformed upstream chunk size");
    }
    const size = Number.parseInt(sizeText, 16);
    if (size === 0) {
      // Trailer section: discard until the terminating empty line.
      for (let i = 0; ; i++) {
        if (i > MAX_HEADER_LINES) throw new BullSuperHttpError("Too many upstream trailer lines");
        const trailer = await r.readLine(MAX_HEAD_BYTES);
        if (trailer === null || trailer === "") return;
      }
    }
    total += size;
    if (total > maxBodyBytes) {
      throw new BullSuperHttpError("Upstream response exceeds size limit");
    }
    let remaining = size;
    while (remaining > 0) {
      const chunk = await r.readUpTo(Math.min(remaining, BODY_READ_SIZE));
      if (chunk === null) throw new BullSuperHttpError("Upstream chunked body was truncated");
      remaining -= chunk.byteLength;
      yield chunk;
    }
    const crlf = await r.readLine(MAX_CHUNK_LINE_BYTES);
    if (crlf !== "") throw new BullSuperHttpError("Malformed upstream chunk terminator");
  }
}

/**
 * Sends one request to the BullSuper server and returns a standard `Response`.
 *
 * Only 2xx responses carry a body (streamed, decoded from chunked if needed).
 * Any other status, 3xx included, is returned with a null body so the caller
 * can refuse it; the socket is already closed by then.
 */
export async function bullSuperRequest(
  connectFn: ConnectFn,
  opts: BullSuperRequestOptions,
): Promise<Response> {
  const head = buildBullSuperRequestHead(opts);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let socket: SocketLike | null = null;
  const closeAll = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (closed) return;
    closed = true;
    socket?.close().catch(() => {});
  };

  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new BullSuperHttpError(`Upstream timed out after ${opts.timeoutMs} ms`));
      closeAll();
    }, opts.timeoutMs);
  });
  deadline.catch(() => {});

  try {
    socket = connectFn({ hostname: BULLSUPER_IP, port: BULLSUPER_PORT });
    const writer = socket.writable.getWriter();
    await Promise.race([writer.write(new TextEncoder().encode(head)), deadline]);
    writer.releaseLock();

    const reader = new SocketReader(socket.readable.getReader(), deadline);
    const { status, headers } = await readHead(reader);

    const hasBody =
      opts.method === "GET" && status >= 200 && status < 300 && status !== 204 && status !== 205;
    if (!hasBody) {
      closeAll();
      return new Response(null, { status, headers });
    }

    const framing = decideFraming(headers, opts.maxBodyBytes);
    if (framing.kind === "chunked") headers.delete("transfer-encoding");
    if (framing.kind === "length" && framing.length === 0) {
      closeAll();
      return new Response(null, { status, headers });
    }

    const iterator = bodyChunks(reader, framing, opts.maxBodyBytes);
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await iterator.next();
          if (done) {
            closeAll();
            controller.close();
          } else {
            controller.enqueue(value);
          }
        } catch (err) {
          closeAll();
          controller.error(err);
        }
      },
      cancel() {
        closeAll();
      },
    });
    return new Response(body, { status, headers });
  } catch (err) {
    closeAll();
    throw err;
  }
}
