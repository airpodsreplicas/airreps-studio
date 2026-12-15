import { describe, expect, it, vi } from "vitest";
import {
  BULLSUPER_IP,
  BULLSUPER_PORT,
  BullSuperHttpError,
  buildBullSuperRequestHead,
  bullSuperRequest,
  type BullSuperRequestOptions,
} from "./bullsuperHttp";
import { concatBytes, fakeSocket, splitBytes, type FakeSocket } from "./testSocket";

const GET: BullSuperRequestOptions = {
  method: "GET",
  pathAndQuery: "/upgrade?deviceType=A5G_BY_G23_M03_EQ2&gray=",
  timeoutMs: 2_000,
  maxBodyBytes: 1024,
};

function run(fake: FakeSocket, opts: Partial<BullSuperRequestOptions> = {}) {
  const connect = vi.fn(() => fake.socket);
  return { connect, res: bullSuperRequest(connect, { ...GET, ...opts }) };
}

async function bodyBytes(res: Response): Promise<Uint8Array> {
  return new Uint8Array(await res.arrayBuffer());
}

describe("buildBullSuperRequestHead", () => {
  it("sends Host as the IP, Connection: close and a plain User-Agent", () => {
    const head = buildBullSuperRequestHead({ method: "GET", pathAndQuery: "/upgrade?x=1" });
    expect(head).toBe(
      "GET /upgrade?x=1 HTTP/1.1\r\n" +
        `Host: ${BULLSUPER_IP}\r\n` +
        "User-Agent: AirRepsStudio-OTA-Proxy/1.0\r\n" +
        "Accept: */*\r\n" +
        "Connection: close\r\n\r\n",
    );
    expect(head).not.toMatch(/airpodsreplicas/i);
  });

  it("passes a single byte range through and drops anything else", () => {
    expect(
      buildBullSuperRequestHead({ method: "GET", pathAndQuery: "/a.bin", range: "bytes=100-1099" }),
    ).toContain("\r\nRange: bytes=100-1099\r\n");
    for (const range of ["bytes=0-1,5-6", "items=0-1", "bytes=0-1\r\nX-Evil: 1"]) {
      expect(buildBullSuperRequestHead({ method: "GET", pathAndQuery: "/a.bin", range })).not.toContain(
        "Range:",
      );
    }
  });

  it("rejects request targets that could inject a second line or another host", () => {
    for (const pathAndQuery of [
      "/a b",
      "/a\r\nHost: evil",
      "http://evil.example/a",
      "a.bin",
      "",
      `/${"a".repeat(3000)}`,
    ]) {
      expect(() => buildBullSuperRequestHead({ method: "GET", pathAndQuery })).toThrow(
        BullSuperHttpError,
      );
    }
    expect(() =>
      buildBullSuperRequestHead({ method: "POST" as "GET", pathAndQuery: "/a" }),
    ).toThrow(BullSuperHttpError);
  });
});

describe("bullSuperRequest", () => {
  it("connects only to the constant BullSuper IP on port 80", async () => {
    const fake = fakeSocket(["HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"]);
    const { connect, res } = run(fake);
    await (await res).text();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith({ hostname: BULLSUPER_IP, port: BULLSUPER_PORT });
    expect(fake.written()).toMatch(/^GET \/upgrade\?deviceType=A5G_BY_G23_M03_EQ2&gray= HTTP\/1\.1\r\n/);
    expect(fake.written()).toContain(`\r\nHost: ${BULLSUPER_IP}\r\n`);
  });

  it("reads a Content-Length body split across many reads", async () => {
    const body = "x".repeat(300);
    const fake = fakeSocket(
      splitBytes(`HTTP/1.1 200 \r\nContent-Type: application/octet-stream\r\nContent-Length: 300\r\n\r\n${body}`, 7),
    );
    const res = await run(fake).res;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("300");
    expect(await res.text()).toBe(body);
    expect(fake.isClosed()).toBe(true);
  });

  it("does not read past Content-Length", async () => {
    const fake = fakeSocket(["HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabcEXTRA"]);
    expect(await (await run(fake).res).text()).toBe("abc");
  });

  it("decodes chunked bodies with extensions and trailers, byte by byte", async () => {
    const json = '{"code":0,"msg":"操作成功"}';
    const enc = new TextEncoder().encode(json);
    const first = enc.slice(0, 10);
    const second = enc.slice(10);
    const wire = concatBytes(
      "HTTP/1.1 200 \r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n",
      `${first.length.toString(16)};ext=1\r\n`,
      first,
      "\r\n",
      `${second.length.toString(16).toUpperCase()}\r\n`,
      second,
      "\r\n0\r\nX-Trailer: yes\r\n\r\n",
    );
    const fake = fakeSocket(splitBytes(wire, 1));
    const res = await run(fake).res;
    expect(res.headers.get("transfer-encoding")).toBeNull();
    expect(await res.text()).toBe(json);
    expect(fake.isClosed()).toBe(true);
  });

  it("reads a close-delimited body until EOF", async () => {
    const fake = fakeSocket(["HTTP/1.0 200 OK\r\nContent-Type: application/json\r\n\r\n{\"a\"", ":1}"]);
    const res = await run(fake).res;
    expect(await res.json()).toEqual({ a: 1 });
  });

  it("skips an interim 100 Continue response", async () => {
    const fake = fakeSocket(["HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\nz"]);
    const res = await run(fake).res;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("z");
  });

  it("returns a 3xx without a body, does not follow it, and closes the socket", async () => {
    const fake = fakeSocket([
      "HTTP/1.1 302 Found\r\nLocation: https://dnspod.qcloud.com/static/webblock.html?d=x\r\nContent-Length: 5\r\n\r\nhello",
    ]);
    const { connect, res } = run(fake);
    const r = await res;
    expect(r.status).toBe(302);
    expect(r.body).toBeNull();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(fake.isClosed()).toBe(true);
  });

  it("returns non-2xx statuses without a body", async () => {
    const fake = fakeSocket(["HTTP/1.1 404 Not Found\r\nContent-Length: 3\r\n\r\nnop"]);
    const r = await run(fake).res;
    expect(r.status).toBe(404);
    expect(r.body).toBeNull();
  });

  it("forwards Range and returns 206 with Content-Range", async () => {
    const fake = fakeSocket([
      "HTTP/1.1 206 \r\nAccept-Ranges: bytes\r\nContent-Range: bytes 2-5/10\r\nContent-Length: 4\r\n\r\n2345",
    ]);
    const res = await run(fake, { pathAndQuery: "/profile/upload/a.bin", range: "bytes=2-5" }).res;
    expect(fake.written()).toContain("\r\nRange: bytes=2-5\r\n");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await res.text()).toBe("2345");
  });

  it("does not read a body for HEAD", async () => {
    const fake = fakeSocket(["HTTP/1.1 200 OK\r\nContent-Length: 1055011\r\n\r\n"], { hang: true });
    const res = await run(fake, { method: "HEAD", maxBodyBytes: 10 }).res;
    expect(fake.written()).toMatch(/^HEAD /);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("1055011");
    expect(res.body).toBeNull();
    expect(fake.isClosed()).toBe(true);
  });

  describe("malformed responses", () => {
    const cases: Array<[string, string]> = [
      ["garbage status line", "SSH-2.0-OpenSSH\r\n\r\n"],
      ["HTTP/2 status line", "HTTP/2 200\r\n\r\n"],
      ["header without colon", "HTTP/1.1 200 OK\r\nBroken header\r\n\r\n"],
      ["folded header", "HTTP/1.1 200 OK\r\nA: b\r\n  c\r\n\r\n"],
      ["bad header name", "HTTP/1.1 200 OK\r\nBad Name: x\r\n\r\n"],
      ["empty response", ""],
      ["EOF inside headers", "HTTP/1.1 200 OK\r\nContent-Length: 1\r\n"],
      ["TE and CL together", "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Length: 3\r\n\r\n"],
      ["unsupported TE", "HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip, chunked\r\n\r\n"],
      ["bad Content-Length", "HTTP/1.1 200 OK\r\nContent-Length: 12abc\r\n\r\n"],
      ["conflicting Content-Length", "HTTP/1.1 200 OK\r\nContent-Length: 3\r\nContent-Length: 4\r\n\r\nabcd"],
      ["status out of range", "HTTP/1.1 700 Weird\r\n\r\n"],
      ["protocol switch", "HTTP/1.1 101 Switching\r\n\r\n"],
    ];
    for (const [name, wire] of cases) {
      it(`rejects ${name}`, async () => {
        const fake = fakeSocket([wire]);
        await expect(run(fake).res).rejects.toBeInstanceOf(BullSuperHttpError);
        expect(fake.isClosed()).toBe(true);
      });
    }

    it("errors the stream on a truncated Content-Length body", async () => {
      const res = await run(fakeSocket(["HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nabc"])).res;
      await expect(res.text()).rejects.toThrow(/truncated/);
    });

    it("errors the stream on a bad chunk size", async () => {
      const res = await run(
        fakeSocket(["HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\nabc\r\n0\r\n\r\n"]),
      ).res;
      await expect(res.text()).rejects.toThrow(/chunk size/);
    });

    it("errors the stream on a missing chunk terminator", async () => {
      const res = await run(
        fakeSocket(["HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabcXX\r\n0\r\n\r\n"]),
      ).res;
      await expect(res.text()).rejects.toThrow(/terminator/);
    });

    it("errors the stream on a truncated chunked body", async () => {
      const res = await run(
        fakeSocket(["HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n10\r\nabc"]),
      ).res;
      await expect(res.text()).rejects.toThrow(/truncated/);
    });
  });

  describe("size limits", () => {
    it("refuses a Content-Length over the cap before reading the body", async () => {
      const fake = fakeSocket(["HTTP/1.1 200 OK\r\nContent-Length: 1025\r\n\r\n"], { hang: true });
      await expect(run(fake).res).rejects.toThrow(/exceeds size limit/);
      expect(fake.isClosed()).toBe(true);
    });

    it("cuts off a chunked body that grows past the cap", async () => {
      const fake = fakeSocket([
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n",
        `200\r\n${"a".repeat(512)}\r\n`,
        `200\r\n${"b".repeat(512)}\r\n`,
        `1\r\nc\r\n0\r\n\r\n`,
      ]);
      const res = await run(fake).res;
      await expect(res.arrayBuffer()).rejects.toThrow(/exceeds size limit/);
      expect(fake.isClosed()).toBe(true);
    });

    it("cuts off a close-delimited body that grows past the cap", async () => {
      const fake = fakeSocket(["HTTP/1.1 200 OK\r\n\r\n", "a".repeat(1000), "b".repeat(100)]);
      const res = await run(fake).res;
      await expect(res.arrayBuffer()).rejects.toThrow(/exceeds size limit/);
    });

    it("accepts a body exactly at the cap", async () => {
      const fake = fakeSocket([`HTTP/1.1 200 OK\r\nContent-Length: 1024\r\n\r\n${"a".repeat(1024)}`]);
      expect((await bodyBytes(await run(fake).res)).byteLength).toBe(1024);
    });

    it("refuses an oversized response head", async () => {
      const fake = fakeSocket([`HTTP/1.1 200 OK\r\nX-Big: ${"a".repeat(20_000)}\r\n\r\n`]);
      await expect(run(fake).res).rejects.toThrow(/too long|exceeds size limit/);
    });

    it("refuses too many header lines", async () => {
      const fake = fakeSocket([`HTTP/1.1 200 OK\r\n${"A: b\r\n".repeat(150)}\r\n`]);
      await expect(run(fake).res).rejects.toThrow(/Too many/);
    });
  });

  describe("timeouts", () => {
    it("times out when no response head arrives", async () => {
      const fake = fakeSocket([], { hang: true });
      await expect(run(fake, { timeoutMs: 30 }).res).rejects.toThrow(/timed out after 30 ms/);
      expect(fake.isClosed()).toBe(true);
    });

    it("times out a body that stalls after the head", async () => {
      const fake = fakeSocket(["HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nabc"], { hang: true });
      const res = await run(fake, { timeoutMs: 50 }).res;
      await expect(res.text()).rejects.toThrow(/timed out/);
      expect(fake.isClosed()).toBe(true);
    });
  });

  it("closes the socket when the consumer cancels the body", async () => {
    const fake = fakeSocket(["HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nabc"], { hang: true });
    const res = await run(fake).res;
    await res.body!.cancel();
    expect(fake.isClosed()).toBe(true);
  });
});
