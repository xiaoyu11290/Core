import type { ProviderAdapterV2RuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";
import { CORE_DIRECTOR_TOOLS, CORE_MANAGER_TOOLS } from "@t3tools/shared/coreProjectRole";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { AcpSpawnError } from "effect-acp/errors";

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

export const harnessLaunchArgs = Effect.fn("DeepSeekCoordinator.launchArgs")(
  function* (
    fs: FileSystem.FileSystem,
    policy: Pick<ProviderAdapterV2RuntimePolicy, "coreProjectMain" | "coreTaskRole">,
    args: readonly string[],
  ) {
    const tools = policy.coreProjectMain
      ? CORE_DIRECTOR_TOOLS
      : policy.coreTaskRole === "manager"
        ? CORE_MANAGER_TOOLS
        : undefined;
    if (!tools) return args;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "core-dsh-role-" });
    const pluginPath = `${directory}/coordinator.cjs`;
    const patchPath = `${directory}/coordinator.json`;
    const patch = [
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
    ];
    const contents = yield* encodeOverlay(patch);
    yield* fs.writeFileString(pluginPath, coordinatorPlugin, { mode: 0o600 });
    yield* fs.writeFileString(patchPath, contents, { mode: 0o600 });
    const separator = args.indexOf("--");
    const split = separator === -1 ? args.length : separator;
    return [...args.slice(0, split), "--patch", patchPath, ...args.slice(split)];
  },
  Effect.mapError((cause) => new AcpSpawnError({ command: "dsh", cause })),
);
