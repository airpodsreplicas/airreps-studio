import { REPORT_SCHEMA, type ReportPayload } from "./schema";

/** A minimal valid report, as sent by someone who could not connect. */
export function sampleReport(overrides: Partial<ReportPayload> = {}): ReportPayload {
  return {
    schema: REPORT_SCHEMA,
    createdAt: "2026-12-14T10:00:00.000Z",
    locale: "en",
    category: "connect",
    description: "Chrome never lists my earbuds in the picker.",
    diagnostics: {
      app: { version: "1.10.4", commit: null, mode: "production", path: "/", tab: "controls" },
      platform: {
        userAgent: "Mozilla/5.0 (Macintosh) Chrome/143.0 Safari/537.36",
        browser: "Chrome 143",
        os: "macOS 15",
        language: "en-US",
        viewport: "1280x800@2",
        touch: false,
        online: true,
        secureContext: true,
        webSerial: true,
        webBluetooth: true,
      },
      connection: {
        state: "disconnected",
        transport: null,
        transportName: null,
        demo: false,
        connectedForSec: null,
        lastError: "No port selected",
        lastFamily: null,
        bridge: null,
        firmwareUpdateInProgress: false,
      },
      device: null,
      settings: null,
      log: [],
      errors: [],
      redaction: { version: 1, masked: 0 },
    },
    attachments: [],
    ...overrides,
  };
}

/** The same report from a connected TigerBuilder pair. */
export function sampleConnectedReport(overrides: Partial<ReportPayload> = {}): ReportPayload {
  const base = sampleReport();
  return sampleReport({
    category: "firmware",
    description: "The update stops at 42% every time and the right bud drops out.",
    diagnostics: {
      ...base.diagnostics,
      connection: {
        ...base.diagnostics.connection,
        state: "connected",
        transport: "webserial",
        transportName: "Bluetooth RFCOMM · Airoha RACE",
        connectedForSec: 120,
        lastError: null,
        lastFamily: "yfy",
      },
      device: {
        family: "yfy",
        model: "Pro 3 V6 TB",
        modelId: "pro3-v6-tb",
        modelNumber: "A3063",
        chip: "AB1571AM",
        firmware: { primary: "V310.1.865.8", partner: "V310.1.865.7", sdk: "IoT_SDK_V3.10.0" },
        bluetoothName: "AirPods Pro",
        identifiers: { serial: "[serial ..K7]" },
        battery: { left: 80, right: 75, case: 60 },
        linked: true,
        flags: {},
      },
    },
    ...overrides,
  });
}
