import { describe, expect, it, vi } from "vitest";
import { PeqController } from "./peq";
import { RaceClient } from "./race";
import { DemoTransport } from "./transport";
import {
  buildWebMcpTools,
  getWebMcpModelContext,
  registerWebMcpTools,
  type WebMcpHostAdapter,
  type WebMcpModelContext,
  type WebMcpToolDefinition,
} from "./webmcp";
import { YfyDevice, type YfySettings } from "./yfy";
import { HuilianClient, HuilianDemoTransport } from "./huilian";
import type { HuilianSession, YfySession } from "../session";

async function makeYfyAdapter(opts?: {
  fotaLocked?: boolean;
  profile?: "865.8" | "865.10";
  chipFamily?: "ab157x" | "ab1562";
}) {
  const transport = new DemoTransport(opts?.profile ?? "865.8");
  const race = new RaceClient(transport);
  const yfy = new YfyDevice(race);
  const peq = new PeqController(race, opts?.chipFamily ?? "ab157x");
  const { info, settings } = await yfy.handshakeAndRead();

  let currentSession: YfySession | null = {
    id: 1,
    kind: "demo",
    transportName: transport.name,
    demoProfile: opts?.profile ?? "865.8",
    connectedAt: Date.now(),
    chipset: "yfy",
    race,
    yfy,
    peq,
    info: { ...info, nameMismatch: true },
    settings,
  };
  let fotaLocked = Boolean(opts?.fotaLocked);

  const adapter: WebMcpHostAdapter = {
    getSession: () => currentSession,
    isFotaLocked: () => fotaLocked,
    setYfySettings: (next: YfySettings) => {
      if (currentSession) currentSession = { ...currentSession, settings: next };
    },
    patchHlSettings: vi.fn(),
    patchHrSettings: vi.fn(),
    patchYfyInfo: (patch) => {
      if (currentSession) {
        currentSession = {
          ...currentSession,
          info: { ...currentSession.info, ...patch },
        };
      }
    },
  };

  return {
    adapter,
    getSession: () => currentSession,
    swapSessionId: (nextId: number) => {
      if (currentSession) currentSession = { ...currentSession, id: nextId };
    },
    setFotaLocked: (v: boolean) => {
      fotaLocked = v;
    },
    close: () => race.close(),
  };
}

function parseJsonResult(res: { content: Array<{ text: string }> }) {
  return JSON.parse(res.content[0].text) as Record<string, unknown>;
}

describe("Optional WebMCP agent tool surface", () => {
  it("feature-detects document.modelContext first, falls back to navigator.modelContext, and no-ops when absent", () => {
    const docCtx: WebMcpModelContext = { registerTool: vi.fn() };
    const navCtx: WebMcpModelContext = { registerTool: vi.fn() };

    expect(
      getWebMcpModelContext({
        document: { modelContext: docCtx },
        navigator: { modelContext: navCtx },
      }),
    ).toBe(docCtx);
    expect(
      getWebMcpModelContext({ document: {}, navigator: { modelContext: navCtx } }),
    ).toBe(navCtx);
    expect(getWebMcpModelContext({ document: {}, navigator: {} })).toBeNull();

    const noop = registerWebMcpTools(
      {
        getSession: () => null,
        isFotaLocked: () => false,
        setYfySettings: () => {},
        patchHlSettings: () => {},
        patchHrSettings: () => {},
        patchYfyInfo: () => {},
      },
      null,
    );
    expect(noop.active).toBe(false);
    expect(noop.toolNames).toEqual([]);
  });

  it("never exposes pairing, FOTA flashing, serial writes, or arbitrary NVKEY write tools", () => {
    const tools = buildWebMcpTools({
      getSession: () => null,
      isFotaLocked: () => false,
      setYfySettings: () => {},
      patchHlSettings: () => {},
      patchHrSettings: () => {},
      patchYfyInfo: () => {},
    });

    const names = tools.map((t) => t.name);
    expect(names).toEqual([
      "airreps_get_device_status",
      "airreps_get_dsp_tuning",
      "airreps_set_controls",
      "airreps_set_dsp_tuning",
      "airreps_apply_eq",
      "airreps_sync_bluetooth_name",
    ]);
    for (const tool of tools) {
      expect(tool.name).not.toMatch(/flash|fota|connect|pair|serial|nvkey|commit|erase/i);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
  });

  it("registers via registerTool with AbortSignal and cleans up cleanly on unmount", () => {
    const registered: Array<{ tool: WebMcpToolDefinition; signal?: AbortSignal }> = [];
    const unregistered: string[] = [];
    const mockCtx: WebMcpModelContext = {
      registerTool: (tool, opts) => {
        registered.push({ tool, signal: opts?.signal });
      },
      unregisterTool: (name) => {
        unregistered.push(name);
      },
    };

    const reg = registerWebMcpTools(
      {
        getSession: () => null,
        isFotaLocked: () => false,
        setYfySettings: () => {},
        patchHlSettings: () => {},
        patchHrSettings: () => {},
        patchYfyInfo: () => {},
      },
      mockCtx,
    );

    expect(reg.active).toBe(true);
    expect(registered).toHaveLength(6);
    expect(registered.every((r) => r.signal && !r.signal.aborted)).toBe(true);

    reg.cleanup();
    expect(registered.every((r) => r.signal?.aborted)).toBe(true);
    expect(unregistered).toEqual(reg.toolNames);
  });

  it("reads status, updates controls + DSP + permanent EQ, clears nameMismatch, and locks all hardware tools during FOTA", async () => {
    const ctx = await makeYfyAdapter();
    const tools = new Map(
      buildWebMcpTools(ctx.adapter).map((t) => [t.name, t]),
    );

    // 1. Read status
    const status = parseJsonResult(
      await tools.get("airreps_get_device_status")!.execute({}),
    );
    expect(status.connected).toBe(true);
    expect(status.chipset).toBe("yfy");
    expect((status.settings as Record<string, unknown>).raw).toBeUndefined();

    // 2. Update safe controls with verified read-back
    const ctrl = parseJsonResult(
      await tools.get("airreps_set_controls")!.execute({
        caseChime: false,
        gameMode: true,
        pressSpeed: 1,
        holdDuration: 2,
      }),
    );
    expect(ctrl.ok).toBe(true);
    expect(ctrl.unconfirmed).toEqual([]);
    expect((ctrl.settings as YfySettings).caseChime).toBe(false);
    expect((ctrl.settings as YfySettings).gameMode).toBe(true);
    expect(ctx.getSession()?.settings.caseChime).toBe(false);

    // 3. Tune DSP NVKEYs within safe bounds
    const dsp = parseJsonResult(
      await tools.get("airreps_set_dsp_tuning")!.execute({
        normalLatencyMs: 120,
        gameLatencyMs: 80,
        chimeVolumeLevel: 9,
      }),
    );
    expect(dsp.ok).toBe(true);
    expect(dsp.a2dpLatency).toEqual({ normalMs: 120, gameMs: 80 });
    expect(dsp.chimeVolume).toMatchObject({ level: 9 });

    // 4. Save & activate curated EQ permanently
    const eq = parseJsonResult(
      await tools.get("airreps_apply_eq")!.execute({
        presetId: "airpods-target",
        saveToSlot: 1,
      }),
    );
    expect(eq.ok).toBe(true);
    expect(eq.mode).toBe("saved");
    expect(eq.activated).toBe(true);
    expect(eq.eqPresetIndex).toBe(1);

    // 5. Sync Bluetooth name clears nameMismatch flag
    const renamed = parseJsonResult(
      await tools.get("airreps_sync_bluetooth_name")!.execute({
        name: "Shad’s AirPods Pro",
      }),
    );
    expect(renamed.ok).toBe(true);
    expect(ctx.getSession()?.info.bluetoothName).toBe("Shad’s AirPods Pro");
    expect(ctx.getSession()?.info.nameMismatch).toBe(false);

    // 6. Hard safety gate: ALL hardware tools (including DSP reads) must refuse when fotaLock is active
    ctx.setFotaLocked(true);
    for (const hwTool of [
      "airreps_get_dsp_tuning",
      "airreps_set_controls",
      "airreps_set_dsp_tuning",
      "airreps_apply_eq",
      "airreps_sync_bluetooth_name",
    ]) {
      const blocked = await tools.get(hwTool)!.execute({});
      expect(blocked.isError).toBe(true);
      expect(parseJsonResult(blocked).code).toBe("FOTA_LOCKED");
    }

    await ctx.close();
  });

  it("enforces strict runtime bounds, reports unconfirmed writes honestly, and serializes concurrent calls", async () => {
    const ctx = await makeYfyAdapter({ profile: "865.10" });
    const tools = new Map(
      buildWebMcpTools(ctx.adapter).map((t) => [t.name, t]),
    );

    // Out-of-range / NaN / unknown / invalid band inputs must fail with INVALID_INPUT
    const badSensitivity = await tools
      .get("airreps_set_controls")!
      .execute({ pressSensitivityL: 0 });
    expect(badSensitivity.isError).toBe(true);
    expect(parseJsonResult(badSensitivity).code).toBe("INVALID_INPUT");

    const badUnknown = await tools
      .get("airreps_set_controls")!
      .execute({ bogusFlag: true });
    expect(badUnknown.isError).toBe(true);
    expect(parseJsonResult(badUnknown).code).toBe("INVALID_INPUT");

    const badChime = await tools
      .get("airreps_set_dsp_tuning")!
      .execute({ chimeVolumeLevel: Number.NaN });
    expect(badChime.isError).toBe(true);
    expect(parseJsonResult(badChime).code).toBe("INVALID_INPUT");

    const badBands = await tools
      .get("airreps_apply_eq")!
      .execute({ bands: [null] });
    expect(badBands.isError).toBe(true);
    expect(parseJsonResult(badBands).code).toBe("INVALID_INPUT");

    // Unpatched 865.10 ignores popup writes: must report unconfirmed, not applied
    const popupRes = parseJsonResult(
      await tools.get("airreps_set_controls")!.execute({ popupEnabled: false }),
    );
    expect(popupRes.ok).toBe(false);
    expect(popupRes.applied).toEqual([]);
    expect(popupRes.unconfirmed).toEqual(["popupEnabled"]);

    // Concurrent calls run serialized without corrupting state
    const [r1, r2] = await Promise.all([
      tools.get("airreps_set_controls")!.execute({ caseChime: false }),
      tools.get("airreps_set_controls")!.execute({ gameMode: true }),
    ]);
    expect(parseJsonResult(r1).ok).toBe(true);
    expect(parseJsonResult(r2).ok).toBe(true);
    expect(ctx.getSession()?.settings.caseChime).toBe(false);
    expect(ctx.getSession()?.settings.gameMode).toBe(true);

    // Strict validation on apply_eq & sync_bluetooth_name (unknown keys, blank name, oversized shareCode, aborted signal)
    const badEqKey = await tools
      .get("airreps_apply_eq")!
      .execute({ presetId: "flat", extra: 1 });
    expect(badEqKey.isError).toBe(true);
    expect(parseJsonResult(badEqKey).code).toBe("INVALID_INPUT");

    const hugeShare = await tools
      .get("airreps_apply_eq")!
      .execute({ shareCode: "AIRREPS-EQ1:" + "A".repeat(9000) });
    expect(hugeShare.isError).toBe(true);
    expect(parseJsonResult(hugeShare).code).toBe("INVALID_INPUT");

    const blankName = await tools
      .get("airreps_sync_bluetooth_name")!
      .execute({ name: "   " });
    expect(blankName.isError).toBe(true);
    expect(parseJsonResult(blankName).code).toBe("INVALID_INPUT");

    const ac = new AbortController();
    ac.abort();
    const abortedName = await tools
      .get("airreps_sync_bluetooth_name")!
      .execute({ name: "Valid Name" }, { signal: ac.signal });
    expect(abortedName.isError).toBe(true);
    expect(parseJsonResult(abortedName).code).toBe("NAME_SYNC_FAILED");

    await ctx.close();
  });

  it("gates Pro DSP NVKEY tools to ab157x and blocks AB1562 TigerBuilder units", async () => {
    const ctx = await makeYfyAdapter({ chipFamily: "ab1562" });
    const tools = new Map(
      buildWebMcpTools(ctx.adapter).map((t) => [t.name, t]),
    );

    const readRes = await tools.get("airreps_get_dsp_tuning")!.execute({});
    expect(readRes.isError).toBe(true);
    expect(parseJsonResult(readRes).code).toBe("UNSUPPORTED_CHIPSET");

    const writeRes = await tools
      .get("airreps_set_dsp_tuning")!
      .execute({ chimeVolumeLevel: 9 });
    expect(writeRes.isError).toBe(true);
    expect(parseJsonResult(writeRes).code).toBe("UNSUPPORTED_CHIPSET");

    await ctx.close();
  });

  it("applies custom EQ on Huilian only when the earbuds report one", async () => {
    async function huilianTools(customEq: boolean) {
      const transport = new HuilianDemoTransport({ customEq });
      const hl = new HuilianClient(transport);
      const { info, settings } = await hl.handshakeAndRead();
      const session: HuilianSession = {
        id: 1,
        kind: "demo",
        transportName: transport.name,
        demoProfile: customEq ? "huilian-377h3" : "huilian-presets-only",
        connectedAt: Date.now(),
        chipset: "huilian",
        hl,
        info,
        settings,
      };
      const eqWrites: number[] = [];
      const write = transport.write.bind(transport);
      transport.write = async (data: Uint8Array) => {
        if (data[1] === 0xa3) eqWrites.push(data.length);
        await write(data);
      };
      const adapter: WebMcpHostAdapter = {
        getSession: () => session,
        isFotaLocked: () => false,
        setYfySettings: vi.fn(),
        patchHlSettings: vi.fn(),
        patchHrSettings: vi.fn(),
        patchYfyInfo: vi.fn(),
      };
      const tools = new Map(buildWebMcpTools(adapter).map((t) => [t.name, t]));
      return { apply: tools.get("airreps_apply_eq")!, eqWrites, hl, session };
    }
    const gains = [3, 2, 1, 0, 0, 0, 0, 1, 2, 3];
    const bands = gains.map((gain, i) => ({ freq: 32 * 2 ** i, gain, q: 1.4 }));

    const full = await huilianTools(true);
    const ok = await full.apply.execute({ bands });
    expect(ok.isError).toBeFalsy();
    expect(parseJsonResult(ok)).toMatchObject({ ok: true, mode: "live", bands: 10 });
    expect(full.eqWrites).toHaveLength(5);
    await full.hl.close();

    // Presets-only firmware: C0 17 still says "has EQ", so only the C0 92 read can tell.
    const presetsOnly = await huilianTools(false);
    expect(presetsOnly.session.info.supportsEq).toBe(true);
    const refused = await presetsOnly.apply.execute({ bands });
    expect(refused.isError).toBe(true);
    expect(parseJsonResult(refused).code).toBe("UNSUPPORTED_FEATURE");
    expect(presetsOnly.eqWrites).toHaveLength(0);
    await presetsOnly.hl.close();
  }, 15_000);
});
