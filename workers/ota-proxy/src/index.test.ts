import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSocket, splitBytes, type FakeSocket } from "./testSocket";

const connectMock = vi.hoisted(() => vi.fn());
vi.mock("cloudflare:sockets", () => ({ connect: connectMock }));

import worker from "./index";

const ORIGIN = "https://studio.airpodsreplicas.com";
const IP = "43.138.251.38";
const LEFT_PATH =
  "/profile/upload/2025/07/17/A5G_BY_G23_M03_EQ2_012_20250715_L_FotaPackage_20250717190956A050.bin";
const RIGHT_PATH =
  "/profile/upload/2025/07/17/A5G_BY_G23_M03_EQ2_012_20250715_R_FotaPackage_20250717190947A049.bin";

/** Byte-for-byte shape of the live /upgrade answer (chunked, empty reason phrase). */
function upgradeReply(host = IP): string {
  const json = JSON.stringify({
    msg: "操作成功",
    code: 0,
    data: {
      rightVersion: "012",
      rightUrl: `http://${host}${RIGHT_PATH}`,
      gray: "",
      leftVersion: "012",
      leftRul: `http://${host}${LEFT_PATH}`,
      remark: "更新说明：优化了一些bug。",
    },
  });
  const len = new TextEncoder().encode(json).byteLength;
  return (
    "HTTP/1.1 200 \r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n" +
    "Date: Tue, 15 Dec 2026 03:53:27 GMT\r\nConnection: close\r\n\r\n" +
    `${len.toString(16)}\r\n${json}\r\n0\r\n\r\n`
  );
}

const BLOCK_302 =
  "HTTP/1.1 302 Found\r\nLocation: https://dnspod.qcloud.com/static/webblock.html?d=bs-ota.airpodsreplicas.com\r\n" +
  "Content-Length: 0\r\nConnection: close\r\n\r\n";

function serve(...fakes: FakeSocket[]) {
  for (const f of fakes) connectMock.mockImplementationOnce(() => f.socket);
}

function call(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Origin", ORIGIN);
  return worker.fetch(
    new Request(`https://ota.airpodsreplicas.com${path}`, { ...init, headers }),
    {} as never,
    {} as ExecutionContext,
  );
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  connectMock.mockReset();
  fetchSpy = vi.fn(async () => new Response("unexpected fetch", { status: 599 }));
  vi.stubGlobal("fetch", fetchSpy);
  // Workers global; a pass-through is enough to observe what the handler streams.
  vi.stubGlobal(
    "FixedLengthStream",
    class extends TransformStream<Uint8Array, Uint8Array> {
      constructor(readonly expectedLength: number) {
        super();
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("/bullsuper/check over the socket", () => {
  it("returns left/right proxy files from the IP-addressed server", async () => {
    const fake = fakeSocket(splitBytes(upgradeReply(), 37));
    serve(fake);
    const res = await call("/bullsuper/check?otaVersion=VER=A5G_BY_G23_M03_EQ2_011");
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      vendor: "bullsuper",
      deviceType: "A5G_BY_G23_M03_EQ2",
      currentVersion: 11,
      leftVersion: 12,
      rightVersion: 12,
      isUpdateAvailable: true,
      files: [
        { role: "left", filename: LEFT_PATH.split("/").pop(), proxyPath: `/download?vendor=bullsuper&path=${encodeURIComponent(LEFT_PATH)}` },
        { role: "right", filename: RIGHT_PATH.split("/").pop(), proxyPath: `/download?vendor=bullsuper&path=${encodeURIComponent(RIGHT_PATH)}` },
      ],
    });
    expect(connectMock).toHaveBeenCalledWith({ hostname: IP, port: 80 });
    expect(fake.written()).toMatch(
      /^GET \/upgrade\?deviceType=A5G_BY_G23_M03_EQ2&gray= HTTP\/1\.1\r\nHost: 43\.138\.251\.38\r\n/,
    );
    expect(fake.written()).toContain("\r\nConnection: close\r\n");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("still accepts URLs that name the old alias host in upstream JSON", async () => {
    serve(fakeSocket([upgradeReply("bs-ota.airpodsreplicas.com")]));
    const body = (await (await call("/bullsuper/check?otaVersion=A5G_BY_G23_M03_EQ2_011")).json()) as {
      files: unknown[];
    };
    expect(body.files).toHaveLength(2);
  });

  it("refuses an upstream 302 instead of following it", async () => {
    serve(fakeSocket([BLOCK_302]));
    const res = await call("/bullsuper/check?otaVersion=A5G_BY_G23_M03_EQ2_011");
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, error: "BullSuper server returned HTTP 302" });
    expect(connectMock).toHaveBeenCalledTimes(1);
  });

  it("reports parser failures as a 502", async () => {
    serve(fakeSocket(["not http at all\r\n\r\n"]));
    const res = await call("/bullsuper/check?otaVersion=A5G_BY_G23_M03_EQ2_011");
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toMatch(/^BullSuper check failed: Malformed/);
  });

  it("rejects bad input without opening a socket", async () => {
    const res = await call("/bullsuper/check?otaVersion=A5G_BY");
    expect(res.status).toBe(400);
    expect(connectMock).not.toHaveBeenCalled();
  });
});

describe("/download?vendor=bullsuper over the socket", () => {
  const firmware = new Uint8Array(4096).map((_, i) => (i * 31 + 7) & 0xff);
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  const head = (status: string, extra: string) =>
    `HTTP/1.1 ${status}\r\nAccept-Ranges: bytes\r\nContent-Type: application/octet-stream\r\n${extra}\r\n`;

  it("streams the full file with its Content-Length", async () => {
    const fake = fakeSocket([head("200 ", `Content-Length: ${firmware.length}\r\n`), ...splitBytes(firmware, 1000)]);
    serve(fake);
    const res = await call(`/download?vendor=bullsuper&path=${encodeURIComponent(LEFT_PATH)}`);
    const got = new Uint8Array(await res.arrayBuffer());

    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe(String(firmware.length));
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="${LEFT_PATH.split("/").pop()}"`,
    );
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(sha(got)).toBe(sha(firmware));
    expect(fake.written()).toMatch(new RegExp(`^GET ${LEFT_PATH} HTTP/1\\.1\\r\\nHost: 43\\.138\\.251\\.38\\r\\n`));
    expect(fake.written()).not.toContain("Range:");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("passes Range through and returns 206 with Content-Range", async () => {
    const part = firmware.slice(100, 1100);
    const fake = fakeSocket([
      head("206 ", `Content-Range: bytes 100-1099/${firmware.length}\r\nContent-Length: 1000\r\n`),
      part,
    ]);
    serve(fake);
    const res = await call(`/download?vendor=bullsuper&path=${encodeURIComponent(LEFT_PATH)}`, {
      headers: { Range: "bytes=100-1099" },
    });
    expect(fake.written()).toContain("\r\nRange: bytes=100-1099\r\n");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 100-1099/${firmware.length}`);
    expect(res.headers.get("content-length")).toBe("1000");
    expect(sha(new Uint8Array(await res.arrayBuffer()))).toBe(sha(part));
  });

  it("answers HEAD without a body", async () => {
    serve(fakeSocket([head("200 ", `Content-Length: ${firmware.length}\r\n`)], { hang: true }));
    const res = await call(`/download?vendor=bullsuper&path=${encodeURIComponent(LEFT_PATH)}`, {
      method: "HEAD",
    });
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
  });

  it("refuses upstream redirects", async () => {
    serve(fakeSocket([BLOCK_302]));
    const res = await call(`/download?vendor=bullsuper&path=${encodeURIComponent(LEFT_PATH)}`);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: "Upstream redirects are not permitted" });
  });

  it("maps upstream 404 to 404", async () => {
    serve(fakeSocket(["HTTP/1.1 404 \r\nContent-Length: 0\r\n\r\n"]));
    const res = await call(`/download?vendor=bullsuper&path=${encodeURIComponent(LEFT_PATH)}`);
    expect(res.status).toBe(404);
  });

  it("refuses files over the firmware size cap", async () => {
    serve(fakeSocket([head("200 ", `Content-Length: ${64 * 1024 * 1024}\r\n`)], { hang: true }));
    const res = await call(`/download?vendor=bullsuper&path=${encodeURIComponent(LEFT_PATH)}`);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toMatch(/exceeds size limit/);
  });

  it("rejects paths outside /profile/upload/ and non-firmware files without connecting", async () => {
    for (const path of [
      "/etc/passwd.bin",
      "/profile/upload/../../x.bin",
      "/profile/upload/2025/a.txt",
      "/profile/upload/a.bin?x=1",
      "//evil.example/profile/upload/a.bin",
      "/profile/upload/a\r\nHost: evil/b.bin",
    ]) {
      const res = await call(`/download?vendor=bullsuper&path=${encodeURIComponent(path)}`);
      expect(res.status, path).toBe(400);
    }
    expect(connectMock).not.toHaveBeenCalled();
  });

  it("keeps fetch for the other vendors", async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Length": "3" } }),
    );
    const res = await call(
      `/download?vendor=flycc&path=${encodeURIComponent("/tws_fota_bin/S505/AB1562AE/x/x_left_FotaPackage.bin")}`,
    );
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/^http:\/\/twsfota\.198509\.xyz\//);
    expect(connectMock).not.toHaveBeenCalled();
  });
});

describe("/flycc/check force=1 same-version reinstall", () => {
  const H25_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<properties>
  <entry key="H25_cc ultra max_AB1562AE_V31.6.25.12">H25_cc ultra max_AB1562AE_V310.6.25.13_fota</entry>
  <entry key="H25_other_AB1562AE_V31.6.25.12">H25_other_AB1562AE_V310.6.25.15_fota</entry>
</properties>`;

  function stubManifest(xml: string) {
    fetchSpy.mockImplementation(async (url: string) => {
      if (url.endsWith("/fota")) {
        return new Response(xml, { status: 200 });
      }
      return new Response("", { status: 404 });
    });
  }

  it("returns the L+R pair for force=1 when the installed H25 build matches (31.6.25.13 and 310.6.25.13)", async () => {
    stubManifest(H25_MANIFEST);
    for (const ver of ["31.6.25.13", "V310.6.25.13"]) {
      const res = await call(
        `/flycc/check?version=${encodeURIComponent(ver)}&chip=AB1562AE&project=H25&company=${encodeURIComponent("H25_cc ultra max")}&module=AB1562AE&force=1`,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        isUpdateAvailable: boolean;
        reinstallAvailable?: boolean;
        latestVersion: string;
        files: Array<{ role: string; filename: string }>;
      };
      expect(body.ok).toBe(true);
      expect(body.isUpdateAvailable).toBe(false);
      expect(body.reinstallAvailable).toBe(true);
      expect(body.latestVersion).toBe("V310.6.25.13");
      expect(body.files.map((f) => f.role)).toEqual(["left", "right"]);
    }
  });

  it("returns no files under force=1 when the device runs an older version", async () => {
    stubManifest(H25_MANIFEST);
    const res = await call(
      `/flycc/check?version=31.6.25.12&chip=AB1562AE&project=H25&company=${encodeURIComponent("H25_cc ultra max")}&module=AB1562AE&force=1`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isUpdateAvailable: boolean;
      reinstallAvailable?: boolean;
      files: unknown[];
    };
    expect(body.isUpdateAvailable).toBe(false);
    expect(body.reinstallAvailable).toBeUndefined();
    expect(body.files).toEqual([]);
  });

  it("refuses force=1 when company is missing or does not match a branch", async () => {
    stubManifest(H25_MANIFEST);
    const noCompany = await call(
      "/flycc/check?version=31.6.25.13&chip=AB1562AE&project=H25&force=1",
    );
    expect(((await noCompany.json()) as { files: unknown[] }).files).toEqual([]);

    const wrongBranch = await call(
      `/flycc/check?version=31.6.25.13&chip=AB1562AE&project=H25&company=${encodeURIComponent("H25_unknown")}&module=AB1562AE&force=1`,
    );
    expect(((await wrongBranch.json()) as { files: unknown[] }).files).toEqual([]);
  });
});
