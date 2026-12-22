import { readPairingAppLink, resolveRemotePairingTarget } from "@t3tools/shared/remote";
import * as Schema from "effect/Schema";

export function personalRelayOrigin(
  configured: string | undefined,
  expiry: string | undefined,
  now: number,
) {
  if (!configured || !Number.isSafeInteger(Number(expiry)) || Number(expiry) <= now)
    return undefined;
  try {
    const url = new URL(configured);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

export function personalRelayPairing(origin: string | undefined, host: string, code: string) {
  if (!origin || !host.trim()) return null;
  try {
    const entered = new URL(host.includes("://") ? host.trim() : "https://" + host.trim());
    if (entered.host !== new URL(origin).host || entered.username || entered.password) return null;
    // Mac's helper exchanges the 12-character local code for a case-sensitive, single-use QR link.
    const normalized = code.trim();
    return { host: origin, code: normalized, valid: /^[A-Za-z0-9_-]{43}$/.test(normalized) };
  } catch {
    return null;
  }
}

function isIpLiteral(host: string): boolean {
  try {
    const hostname = new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "");
    if (hostname.includes(":")) return true;

    const octets = hostname.split(".");
    return (
      octets.length === 4 &&
      octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)
    );
  } catch {
    return false;
  }
}

export class PairingQrPayloadEmptyError extends Schema.TaggedError<PairingQrPayloadEmptyError>()(
  "PairingQrPayloadEmptyError",
  {},
) {
  override get message(): string {
    return "Scanned QR code did not contain a pairing URL.";
  }
}

export function buildPairingUrl(host: string, code: string): string {
  const h = host.trim();
  const c = code.trim();
  if (!h) return "";
  if (!c) return h;

  try {
    const url = new URL(h.includes("://") ? h : `${isIpLiteral(h) ? "http" : "https"}://${h}`);
    url.hash = new URLSearchParams([["token", c]]).toString();
    return url.toString();
  } catch {
    return `${h}#token=${c}`;
  }
}

export function parsePairingUrl(url: string): { host: string; code: string } {
  const trimmed = url.trim();
  if (!trimmed) return { host: "", code: "" };

  try {
    const target = resolveRemotePairingTarget({
      pairingUrl: readPairingAppLink(trimmed) ?? trimmed,
    });
    const backend = new URL(target.httpBaseUrl);
    if (backend.username || backend.password) return { host: "", code: "" };
    return { host: backend.origin, code: target.credential };
  } catch {
    return { host: trimmed, code: "" };
  }
}

export function extractPairingUrlFromQrPayload(payload: string): string {
  const trimmed = payload.trim();
  const pairingUrl = readPairingAppLink(trimmed) ?? trimmed;
  if (!parsePairingUrl(pairingUrl).code) {
    throw new PairingQrPayloadEmptyError({});
  }
  return pairingUrl;
}
