// @effect-diagnostics nodeBuiltinImport:off -- Native Unix control socket with private directory and explicit ownership modes.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { DesktopMobileRelayRequestSchema } from "@t3tools/contracts";
import { requestMobileRelay } from "./MobileRelay.ts";

const isRelayRequest = Schema.is(DesktopMobileRelayRequestSchema);

describe.runIf(HostProcess.Platform.defaultValue() !== "win32")("private mobile relay", () => {
  it("uses only the local control socket and accepts invites for the configured HTTPS origin", async () => {
    const path = await NodeFSP.mkdtemp(NodeOS.tmpdir() + "/core-pair-");
    const code = "2345ABCDEFGH";
    const input = { action: "invite", code } as const;
    const socket = path + "/control.sock";
    const origin = "https://relay.example.test";
    const url = origin + "/pair#token=" + "a".repeat(43);
    const state = {
      connected: true,
      local: true,
      enabled: true,
      devices: 1,
      expires: 2_000_000_000_000,
      pending: 1_900_000_000_000,
      error: "",
    };
    const response = { ...state, url, expiresAt: state.pending };
    let reply: unknown = response;
    const received: unknown[] = [];
    const server = NodeHttp.createServer((request, res) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => {
        body += chunk;
      });
      request.on("end", () => {
        received.push({
          host: request.headers.host,
          path: request.url,
          method: request.method,
          body: JSON.parse(body),
        });
        res.end(JSON.stringify(reply));
      });
    });
    try {
      expect(await requestMobileRelay({ action: "status" }, path)).toBeNull();
      expect(isRelayRequest({ action: "invite", code: url })).toBe(false);
      expect(isRelayRequest({ action: "forget" })).toBe(false);
      await NodeFSP.writeFile(path + "/relay.json", JSON.stringify({ origin }), { mode: 0o600 });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(socket, resolve);
      });
      await NodeFSP.chmod(socket, 0o600);
      expect(await requestMobileRelay(input, path)).toEqual(response);
      expect(received).toEqual([
        {
          host: "core.local",
          path: "/control",
          method: "POST",
          body: { action: "invite", link: code },
        },
      ]);
      for (const unsafe of [
        url.replace("https:", "http:"),
        url.replace("relay.", "other."),
        url + "?extra",
        url.replace("/pair", "/login"),
      ]) {
        reply = { ...response, url: unsafe };
        await expect(requestMobileRelay(input, path)).rejects.toThrow("Core mobile relay");
      }
      reply = { ...state, privateValue: "hidden" };
      expect(await requestMobileRelay({ action: "status" }, path)).toEqual(state);
      await NodeFSP.chmod(socket, 0o666);
      await expect(requestMobileRelay(input, path)).rejects.toThrow("Core mobile relay");
    } finally {
      if (server.listening) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      await NodeFSP.rm(path, { recursive: true, force: true });
    }
  });
});
