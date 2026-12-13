import type { ProviderAdapterV2RuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";
import { CORE_DIRECTOR_TOOLS, CORE_MANAGER_TOOLS } from "@t3tools/shared/coreProjectRole";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AcpSpawnError } from "effect-acp/errors";

const decodeRoute = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.NonEmptyString, Schema.NonEmptyString])),
);
const encodeOverlay = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

// DSH's ACP protocol exposes no per-session tool filter. Its native profile loader accepts a final Cordis overlay.
const coordinatorPlugin = `exports.name = "core-coordinator-tools";
exports.inject = ["tools"];
exports.apply = (ctx, config) => {
  const allowed = new Set(config.allowed);
  ctx.tools.guard(({ name }) => allowed.has(name) ? undefined : "Use the Core task owner or delegate this work.");
  ctx.on("agent/created", ({ agent }) => {
    agent.ctx.tools.restrict({ allow: [] });
  });
};`;

function withPatch(args: readonly string[], patchPath: string) {
  const separator = args.indexOf("--");
  const split = separator === -1 ? args.length : separator;
  return [...args.slice(0, split), "--patch", patchPath, ...args.slice(split)];
}

export const harnessProbeArgs = Effect.fn("DeepSeekCoordinator.probeArgs")(
  function* (fs: FileSystem.FileSystem, args: readonly string[]) {
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "core-dsh-probe-" });
    const patchPath = directory + "/probe.json";
    const patch = yield* encodeOverlay([
      { id: "session-persistence-jsonl", config: { root: directory + "/sessions" } },
    ]);
    yield* fs.writeFileString(patchPath, patch, { mode: 0o600 });
    return withPatch(args, patchPath);
  },
  Effect.mapError((cause) => new AcpSpawnError({ command: "dsh", cause })),
);

export const harnessLaunchArgs = Effect.fn("DeepSeekCoordinator.launchArgs")(
  function* (
    fs: FileSystem.FileSystem,
    policy: Pick<ProviderAdapterV2RuntimePolicy, "coreProjectMain" | "coreTaskRole">,
    args: readonly string[],
    modelId?: string,
  ) {
    const tools = policy.coreProjectMain
      ? CORE_DIRECTOR_TOOLS
      : policy.coreTaskRole === "manager"
        ? CORE_MANAGER_TOOLS
        : undefined;
    const route =
      modelId && modelId.startsWith("[") ? Option.getOrUndefined(decodeRoute(modelId)) : undefined;
    if (!tools && !route) return args;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "core-dsh-role-" });
    const pluginPath = `${directory}/coordinator.cjs`;
    const patchPath = `${directory}/coordinator.json`;
    // Harness negotiates image input once in initialize, before session/set_config_option.
    const patch: unknown[] = route
      ? [{ id: "acp", config: { provider: route[0], model: route[1] } }]
      : [];
    if (tools) {
      patch.push(
        { id: "mcp-resources", disabled: true },
        { id: "tool-executor-ptc", disabled: true },
        { id: "tool-executor-native", disabled: false },
        {
          insert: [
            {
              id: "core-coordinator-tools",
              name: pluginPath,
              config: { allowed: tools.map((tool) => `mcp__t3-code__${tool}`) },
            },
          ],
        },
      );
      yield* fs.writeFileString(pluginPath, coordinatorPlugin, { mode: 0o600 });
    }
    const contents = yield* encodeOverlay(patch);
    yield* fs.writeFileString(patchPath, contents, { mode: 0o600 });
    return withPatch(args, patchPath);
  },
  Effect.mapError((cause) => new AcpSpawnError({ command: "dsh", cause })),
);
