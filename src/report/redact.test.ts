import { describe, expect, it } from "vitest";
import { Redactor, maskAddress, maskName, maskSerial, normalizeAddress } from "./redact";

const hex = (s: string) =>
  Array.from(new TextEncoder().encode(s))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

describe("masking helpers", () => {
  it("keeps only the last octet of an address", () => {
    expect(maskAddress("AA:BB:CC:DD:EE:4F")).toBe("xx:xx:xx:xx:xx:4F");
    expect(maskAddress("aabbccddee4f")).toBe("xx:xx:xx:xx:xx:4F");
    expect(maskAddress("garbage")).toBe("xx:xx:xx:xx:xx:xx");
  });

  it("keeps only the last two characters of a serial", () => {
    expect(maskSerial("H3KJX2ABCDK7")).toBe("[serial ..K7]");
    expect(maskSerial("AB1")).toBe("[serial ..]");
  });

  it("keeps only the length of a custom name", () => {
    expect(maskName("Maria’s AirPods")).toBe("[custom name, 15 chars]");
  });

  it("normalizes every address notation to twelve hex digits", () => {
    for (const a of ["AA:BB:CC:DD:EE:4F", "aa-bb-cc-dd-ee-4f", "AABB.CCDD.EE4F", "AA%3ABB%3ACC%3ADD%3AEE%3A4F", "aabbccddee4f"]) {
      expect(normalizeAddress(a)).toBe("AABBCCDDEE4F");
    }
    expect(normalizeAddress("AA:BB:CC")).toBeNull();
  });
});

describe("Redactor.text: Bluetooth addresses inside free-form log lines", () => {
  const cases: Array<[string, string]> = [
    ["colon separated", "Connecting to AA:BB:CC:DD:EE:4F failed (timeout)"],
    ["lower case", "gatt connect aa:bb:cc:dd:ee:4f -> NetworkError"],
    ["dash separated", "device AA-BB-CC-DD-EE-4F not found"],
    ["underscore separated", "port bt_AA_BB_CC_DD_EE_4F opened"],
    ["url encoded", "GET /devices/AA%3ABB%3ACC%3ADD%3AEE%3A4F/open 500"],
    ["cisco dotted", "peer aabb.ccdd.ee4f rejected"],
    ["bare twelve hex digits", "bridge id=AABBCCDDEE4F channel 3"],
    ["inside brackets and quotes", 'opened {"address":"AA:BB:CC:DD:EE:4F"} [AA:BB:CC:DD:EE:4F]'],
    ["space separated after a keyword", "BD_ADDR: AA BB CC DD EE 4F"],
    ["comma separated after a keyword", "mac=AA,BB,CC,DD,EE,4F"],
    ["trailing punctuation", "Lost link to AA:BB:CC:DD:EE:4F."],
  ];
  for (const [name, line] of cases) {
    it(`masks ${name}`, () => {
      const r = new Redactor();
      const out = r.text(line);
      expect(out.toUpperCase()).not.toMatch(/AA.{0,3}BB.{0,3}CC.{0,3}DD.{0,3}EE/);
      expect(out).toContain("4F");
      expect(r.masked).toBeGreaterThan(0);
    });
  }

  it("masks several addresses in one line and keeps their tails apart", () => {
    const out = new Redactor().text("L=11:22:33:44:55:A1 R=11:22:33:44:55:B2");
    expect(out).toBe("L=xx:xx:xx:xx:xx:A1 R=xx:xx:xx:xx:xx:B2");
  });

  it("masks a known address in reversed byte order and odd spellings", () => {
    const r = new Redactor({ addresses: ["AA:BB:CC:DD:EE:4F"] });
    expect(r.text("raw le bytes 4f ee dd cc bb aa")).not.toMatch(/ee dd cc bb aa/i);
    expect(r.text("addr AA.BB.CC.DD.EE.4F")).not.toMatch(/AA\.BB\.CC/);
    expect(r.text("handle 4FEEDDCCBBAA")).toContain("xx:xx:xx:xx:xx:4F");
  });

  it("leaves ordinary numbers, versions and hex dumps alone", () => {
    const r = new Redactor();
    for (const line of [
      "V310.1.865.10 flashed in 123456789012 ms",
      "Flash read failed at 0x7e0000 (status 0xFD)",
      "055a06000a0001fb0000",
      "AB1571AM · IoT_SDK_for_BT_Audio_V3.10.0",
      "page 12:34:56 of 1024",
      "2026-12-14T10:22:33.000Z",
    ]) {
      expect(r.text(line)).toBe(line);
    }
    expect(r.masked).toBe(0);
  });
});

describe("Redactor.text: serial numbers and other identifiers", () => {
  it("masks serials after a keyword, in several phrasings", () => {
    const r = new Redactor();
    expect(r.text("Serial number: H3KJX2ABCDK7")).toBe("Serial number: [serial ..K7]");
    expect(r.text("my serial is h3kjx2abcd99 btw")).toBe("my serial is [serial ..99] btw");
    expect(r.text("S/N GX7Y2ABCD1")).toBe("S/N [serial ..D1]");
    expect(r.text("AT+SN=CUSTOM1234")).toBe("AT+SN=[serial ..34]");
    expect(r.text("SNL=LEFT00012")).toBe("SNL=[serial ..12]");
    expect(r.text("serial_no=AB12-CD34-EF56")).toBe("serial_no=[serial ..56]");
  });

  it("masks the values a failed read-back quotes, but not file-format words", () => {
    const r = new Redactor();
    expect(r.text('Verify failed: expected "GMPHK302SKG0000UHZ", got "empty".')).toBe(
      'Verify failed: expected "[serial ..HZ]", got "empty".',
    );
    expect(r.text("expected 'ab12cd34ef56gh78', got 'zz98yy76'")).toBe(
      "expected '[serial ..78]', got '[serial ..76]'",
    );
    for (const line of [
      'Invalid Huilian .up header magic (expected "CONFIG", got "HLKJ").',
      "Latency must be a 5 ms multiple; got 12 ms",
      'Unsupported backup format (expected "settings" v1).',
    ]) {
      expect(r.text(line)).toBe(line);
    }
  });

  it("masks both values of a read-back mismatch, whatever they contain", () => {
    const masked = 'Read-back mismatch: expected "[serial ..]", got "[serial ..]".';
    for (const [expected, got] of [
      ["LONGNEWSERIAL", "Abc12"], // short, mixed case
      ["abcd", "My Buds"], // letters only, a space
      ["NEWSERIAL", 'x"PRIVATEVALUE'], // a quote of its own
      ["NEWSERIAL", "[PRIVATEVALUE]"], // looks like a placeholder
      ['a", got "empty', "PRIVATEVALUE"], // tries to pass as the app's "empty"
    ]) {
      const r = new Redactor();
      const line = `Read-back mismatch: expected "${expected}", got "${got}".`;
      expect(r.text(line), line).toBe(masked);
      expect(r.masked).toBe(2);
    }
    // "empty" is the app's own word for no value, and is kept.
    const r = new Redactor();
    expect(r.text('Write failed: Read-back mismatch: expected "abcd", got "empty".')).toBe(
      'Write failed: Read-back mismatch: expected "[serial ..]", got "empty".',
    );
    expect(r.masked).toBe(1);
  });

  it("recognises a read-back mismatch even when a known identifier would rewrite the phrase", () => {
    // A Bluetooth name of "Read" must not turn the phrase into something the rule misses.
    const r = new Redactor({ names: ["Read"], serials: ["back"] });
    const out = r.text('Read-back mismatch: expected "LONGNEWSERIAL", got "Abc12".');
    expect(out).not.toContain("Abc12");
    expect(out).not.toContain("LONGNEWSERIAL");
    expect(out).toContain('expected "[serial ..]", got "[serial ..]".');
  });

  it("only rewrites the mismatch detail, not the lines around it", () => {
    const r = new Redactor();
    const text = 'It said read-back mismatch twice.\nRead-back mismatch: expected "A1B2", got "C3D4".\nThen the "Connect" button stopped working.';
    expect(r.text(text)).toBe(
      'It said read-back mismatch twice.\nRead-back mismatch: expected "[serial ..]", got "[serial ..]".\nThen the "Connect" button stopped working.',
    );
  });

  it("masks Apple-style serials that stand alone", () => {
    const out = new Redactor().text("popup shows H3KJX2ABCDK7 instead of mine");
    expect(out).toBe("popup shows [serial ..K7] instead of mine");
  });

  it("does not shred ordinary sentences about serials", () => {
    const r = new Redactor();
    for (const line of [
      "Serial write rejected by the earbuds",
      "The serial number was not saved",
      "Serial must be printable ASCII (1–30 characters).",
      "Chrome's Bluetooth Serial picker is empty",
    ]) {
      expect(r.text(line)).toBe(line);
    }
  });

  it("masks every identifier the session already knows, case-insensitively", () => {
    const r = new Redactor({
      serials: ["MyBuds-0042", "left-7"],
      names: ["Maria's AirPods"],
      addresses: ["11:22:33:44:55:66"],
    });
    const out = r.text("name=maria's airpods sn mybuds-0042 l=LEFT-7 at 112233445566");
    expect(out).not.toMatch(/maria/i);
    expect(out).not.toMatch(/mybuds/i);
    expect(out).not.toMatch(/left-7/i);
    expect(out).not.toContain("112233445566");
    expect(out).toContain("[custom name, 15 chars]");
  });

  it("masks the user name in home-directory paths", () => {
    const r = new Redactor();
    expect(r.text("ENOENT /Users/somebody/Downloads/fw.bin")).toBe("ENOENT /Users/[user]/Downloads/fw.bin");
    expect(r.text("at /home/somebody/app.js:1")).toBe("at /home/[user]/app.js:1");
    expect(r.text("C:\\Users\\Some Body\\fw.bin")).toBe("C:\\Users\\[user] Body\\fw.bin");
  });

  it("handles empty input and counts what it masked", () => {
    const r = new Redactor();
    expect(r.text("")).toBe("");
    r.text("AA:BB:CC:DD:EE:01 and AA:BB:CC:DD:EE:02");
    expect(r.masked).toBe(2);
    expect(r.serial("")).toBeNull();
    expect(r.address(null)).toBeNull();
  });
});

describe("Redactor.hex: identifiers inside protocol frames", () => {
  it("masks a known address as raw bytes in both byte orders", () => {
    const r = new Redactor({ addresses: ["AA:BB:CC:DD:EE:4F"] });
    expect(r.hex("c00606aabbccddee4f")).toBe("c00606xxxxxxxxxx4f");
    expect(r.hex("055b08000cd54feeddccbbaa")).toBe("055b08000cd54fxxxxxxxxxx");
    expect(r.masked).toBe(2);
  });

  it("masks a known serial stored as ASCII, keeping the frame length", () => {
    const r = new Redactor({ serials: ["H3KJX2ABCDK7"] });
    const frame = `055b10000a000c00${hex("H3KJX2ABCDK7")}`;
    const out = r.hex(frame);
    expect(out).toHaveLength(frame.length);
    expect(out).not.toContain(hex("H3KJX2ABCD"));
    expect(out.endsWith(hex("K7"))).toBe(true);
    expect(out.startsWith("055b10000a000c00")).toBe(true);
  });

  it("masks identifiers spelled out as text even when the session never saw them", () => {
    const r = new Redactor();
    const serialLine = r.hex(hex("SN=GX7Y2ABCD1\r\n"));
    expect(serialLine).not.toContain(hex("GX7Y2ABC"));
    expect(serialLine.startsWith(hex("SN="))).toBe(true);
    const macLine = r.hex(`c0${hex("peer AA:BB:CC:DD:EE:4F ok")}`);
    expect(macLine).not.toContain(hex("AA:BB:CC:DD:EE"));
    const standalone = r.hex(`0001${hex("H3KJX2ABCDK7")}00`);
    expect(standalone).not.toContain(hex("H3KJX2ABCD"));
  });

  it("masks a known custom name completely", () => {
    const r = new Redactor({ names: ["Maria's AirPods"] });
    expect(r.hex(`c0540f${hex("Maria's AirPods")}`)).toBe(`c0540f${"xx".repeat(15)}`);
  });

  it("returns frames without identifiers untouched", () => {
    const r = new Redactor({ addresses: ["AA:BB:CC:DD:EE:4F"], serials: ["H3KJX2ABCDK7"] });
    for (const frame of ["055a0600000a06fc0000", "c00903645a32", "", "zz"]) {
      expect(r.hex(frame)).toBe(frame);
    }
    expect(r.masked).toBe(0);
  });
});
