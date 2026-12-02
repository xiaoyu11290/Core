// @effect-diagnostics globalJsonInEffect:off
// @effect-diagnostics globalFetchInEffect:off - responsePayloads consumes the native streaming Response.
import type { ProjectMcpProbeInput, ProjectMcpProbeResult } from "@t3tools/contracts";
import { discardResponseBody, responsePayloads } from "@t3tools/shared/mcpResponsePayloads";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const initialize = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "Core", version: "1" },
  },
});
const parseLine = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const isReply = (value: unknown): value is { id: 1; result?: unknown } =>
  typeof value === "object" && value !== null && "id" in value && value.id === 1;
const isInitialized = (value: unknown) =>
  isReply(value) &&
  typeof value.result === "object" &&
  value.result !== null &&
  "protocolVersion" in value.result &&
  typeof value.result.protocolVersion === "string";

const checkHttp = Effect.fn("WorkspaceMcpProbe.checkHttp")(function* (endpoint: string) {
  const url = URL.parse(endpoint);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    return "invalid-response" as const;
  }
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      fetch(url, {
        signal,
        method: "POST",
        redirect: "error",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        body: initialize,
      }),
    catch: () => "unreachable" as const,
  });
  if (!response.ok) {
    yield* discardResponseBody(response);
    return response.status === 401 || response.status === 403
      ? ("authentication-required" as const)
      : ("unreachable" as const);
  }
  const reply = yield* responsePayloads(response, () => "invalid-response" as const).pipe(
    Stream.filter(isReply),
    Stream.runHead,
    Effect.option,
  );
  const success = Option.exists(Option.flatten(reply), isInitialized);
  const sessionId = response.headers.get("mcp-session-id");
  if (success && sessionId) {
    yield* Effect.tryPromise({
      try: (signal) =>
        fetch(url, {
          signal,
          method: "DELETE",
          redirect: "error",
          headers: { "mcp-session-id": sessionId },
        }),
      catch: () => "unreachable" as const,
    }).pipe(Effect.flatMap(discardResponseBody), Effect.ignore, Effect.timeoutOption("1 second"));
  }
  return success ? ("connected" as const) : ("invalid-response" as const);
});

const checkStdio = Effect.fn("WorkspaceMcpProbe.checkStdio")(function* (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  cwd: string,
  transport: Extract<ProjectMcpProbeInput["transport"], { kind: "stdio" }>,
) {
  const launch = yield* resolveSpawnCommand(transport.command, transport.args);
  if (launch.shell && transport.args.some((arg) => /[\u0000-\u001f\u007f"]/u.test(arg))) {
    return "unreachable" as const;
  }
  const child = yield* spawner.spawn(
    ChildProcess.make(launch.command, launch.args, {
      cwd,
      shell: launch.shell,
      stdin: { stream: Stream.make(new TextEncoder().encode(initialize + "\n")), endOnDone: false },
      stderr: "ignore",
    }),
  );
  const reply = yield* child.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.map(parseLine),
    Stream.filter(isReply),
    Stream.runHead,
  );
  return Option.exists(reply, isInitialized)
    ? ("connected" as const)
    : ("invalid-response" as const);
});

export const probeWorkspaceMcp = Effect.fn("WorkspaceMcpProbe.probe")(function* (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  input: ProjectMcpProbeInput,
): Effect.fn.Return<ProjectMcpProbeResult> {
  const transport = input.transport;
  const unreachable = () => "unreachable" as const;
  const operation: Effect.Effect<ProjectMcpProbeResult["status"]> =
    transport.kind === "http"
      ? checkHttp(transport.url).pipe(Effect.orElseSucceed(unreachable))
      : Effect.scoped(checkStdio(spawner, input.cwd, transport)).pipe(
          Effect.orElseSucceed(unreachable),
        );
  const status = yield* operation.pipe(
    Effect.timeoutOption("8 seconds"),
    Effect.map(Option.getOrElse(() => "timed-out" as const)),
  );
  return { status };
});
