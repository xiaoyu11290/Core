// @effect-diagnostics-next-line nodeBuiltinImport:off -- Check the socket owner and reject symlinks with lstat before sending a code.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- This endpoint is HTTP over a private Unix socket.
import * as NodeHttp from "node:http";
import { type DesktopMobileRelayRequest, DesktopMobileRelayStateSchema } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const decodeState = Schema.decodeUnknownSync(Schema.fromJsonString(DesktopMobileRelayStateSchema));
const decodeConfig = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ origin: Schema.String })),
);
const unavailable = () => new Error("Core mobile relay is unavailable.");

function readControlSocket(socketPath: string, input: DesktopMobileRelayRequest) {
  const body = JSON.stringify({
    action: input.action,
    link: input.action === "invite" ? input.code : "",
  });
  return new Promise<string>((resolve, reject) => {
    const req = NodeHttp.request(
      {
        socketPath,
        method: "POST",
        path: "/control",
        agent: false,
        signal: AbortSignal.timeout(15500),
        headers: {
          host: "core.local",
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          data += chunk;
          if (data.length > 4096) res.destroy(unavailable());
        });
        res.once("error", reject);
        res.once("end", () => (res.statusCode === 200 ? resolve(data) : reject(unavailable())));
      },
    );
    req.once("error", reject);
    req.end(body);
  });
}

export async function requestMobileRelay(input: DesktopMobileRelayRequest, directory: string) {
  const socketPath = directory + "/control.sock";
  const configPath = directory + "/relay.json";
  try {
    const config = await NodeFSP.lstat(configPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!config) return null;
    const [root, socket] = await Promise.all([NodeFSP.lstat(directory), NodeFSP.lstat(socketPath)]);
    if (
      !root.isDirectory() ||
      !socket.isSocket() ||
      !config.isFile() ||
      [root, socket, config].some(
        (entry) => entry.uid !== process.getuid?.() || (entry.mode & 0o077) !== 0,
      )
    )
      throw unavailable();
    const { origin } = decodeConfig(await NodeFSP.readFile(configPath, "utf8"));
    const host = new URL(origin);
    if (host.protocol !== "https:" || host.origin !== origin) throw unavailable();
    const state = decodeState(await readControlSocket(socketPath, input));
    if (input.action === "invite" && !state.error) {
      if (!state.url || !state.expiresAt || state.expiresAt !== state.pending) throw unavailable();
      const invite = new URL(state.url);
      if (
        state.url !== origin + "/pair" + invite.hash ||
        !/^#token=[a-zA-Z0-9_-]{43}$/.test(invite.hash)
      )
        throw unavailable();
    } else if (state.url !== undefined || state.expiresAt !== undefined) throw unavailable();
    return state;
  } catch {
    // A malformed invite or response must never put the credential into IPC errors.
    throw unavailable();
  }
}
