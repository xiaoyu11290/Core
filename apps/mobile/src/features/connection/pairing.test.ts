import { describe, expect, it } from "vite-plus/test";

import {
  personalRelayOrigin,
  personalRelayPairing,
  buildPairingUrl,
  extractPairingUrlFromQrPayload,
  parsePairingUrl,
} from "./pairing";

describe("buildPairingUrl", () => {
  it("keeps the personal relay HTTPS-only and accepts only its own short-lived codes", () => {
    const origin = "https://192.0.2.7";
    expect(personalRelayOrigin(origin, "200", 100)).toBe(origin);
    expect(personalRelayOrigin("http://192.0.2.7", "200", 100)).toBeUndefined();
    expect(personalRelayOrigin("https://user:pass@example.org", "200", 100)).toBeUndefined();
    expect(personalRelayOrigin(origin, "200", 200)).toBeUndefined();
    expect(personalRelayOrigin(origin + "/updates/", "200", 100)).toBeUndefined();
    const external = "Az_7-".repeat(8) + "abc";
    expect(personalRelayPairing(origin, "192.0.2.7", external)).toEqual({
      host: origin,
      code: external,
      valid: true,
    });
    expect(personalRelayPairing(origin, origin, "ABCDEFGHJK23")?.valid).toBe(false);
    expect(personalRelayPairing(origin, "http://192.0.2.7", external)?.host).toBe(origin);
    expect(personalRelayPairing(origin, "192.168.1.2:3773", "local")).toBeNull();
    expect(personalRelayPairing(origin, "https://192.0.2.7.example.com", "local")).toBeNull();
  });
  it("uses HTTP for a schemeless IP address", () => {
    expect(buildPairingUrl("192.168.1.100:3773", "pairing-token")).toBe(
      "http://192.168.1.100:3773/#token=pairing-token",
    );
  });

  it("keeps HTTPS as the default for a schemeless hostname", () => {
    expect(buildPairingUrl("remote.example.com", "pairing-token")).toBe(
      "https://remote.example.com/#token=pairing-token",
    );
  });

  it("preserves an explicit scheme for an IP address", () => {
    expect(buildPairingUrl("https://192.168.1.100:3773", "pairing-token")).toBe(
      "https://192.168.1.100:3773/#token=pairing-token",
    );
  });
});

describe("extractPairingUrlFromQrPayload", () => {
  it.each([
    "WIFI:T:WPA;S:network;;",
    "https://example.com",
    "ftp://example.com/#token=no",
    "https://bad@other.example/#token=no",
  ])("rejects non-pairing QR content %j", (payload) => {
    expect(() => extractPairingUrlFromQrPayload(payload)).toThrow();
  });

  it("unwraps mobile deep links that carry an encoded pairing url", () => {
    expect(
      extractPairingUrlFromQrPayload(
        "t3code://pair?pairingUrl=https%3A%2F%2Fremote.example.com%2Fpair%23token%3Dpairing-token",
      ),
    ).toBe("https://remote.example.com/pair#token=pairing-token");
  });
});

describe("parsePairingUrl", () => {
  it.each([
    "http://192.168.1.12:3773/pair#token=one%2Btime",
    "http://192.168.1.12:3773/?token=one%2Btime",
    "t3code://pair?pairingUrl=http%3A%2F%2F192.168.1.12%3A3773%2F%23token%3Done%252Btime",
    "t3code-dev://pair?pairingUrl=http%3A%2F%2F192.168.1.12%3A3773%2F%23token%3Done%252Btime",
  ])("extracts the address and code when a desktop link is pasted: %s", (link) => {
    const fields = parsePairingUrl(link);
    expect(fields).toEqual({ host: "http://192.168.1.12:3773", code: "one+time" });
    expect(buildPairingUrl(fields.host, fields.code)).toBe(
      "http://192.168.1.12:3773/#token=one%2Btime",
    );
  });

  it("reads hosted pairing links into backend host fields", () => {
    expect(
      parsePairingUrl(
        "https://app.t3.codes/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%2F#token=pairing-token",
      ),
    ).toEqual({
      host: "https://desktop.tailnet.ts.net",
      code: "pairing-token",
    });
  });
});
