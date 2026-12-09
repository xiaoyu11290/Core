// @effect-diagnostics nodeBuiltinImport:off - check executable access for the current macOS user (X_OK).
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  codeBuddyConnectionKind,
  codeBuddyDisplayName,
  isMiMoCodeCli,
  ProviderDriverKind,
  ProviderInstanceEnvironmentVariableName,
  ProviderInstanceId,
  type ProviderInstanceConfig,
  type ServerSettings,
} from "@t3tools/contracts";
import {
  isHarnessConfig,
  harnessDisplayName,
  harnessInstanceId,
} from "@t3tools/shared/deepSeekHarness";

const WORKBUDDY_ID = "workbuddy";
const WORKBUDDY_CLI = "Resources/app.asar.unpacked/cli";
const CODEBUDDY_ID = "codebuddy";

export async function discoverCoreAgents(
  home: string,
  pathEnv: string,
  platform: NodeJS.Platform,
  applications?: string[],
  roamingAppData = NodePath.join(home, "AppData", "Roaming"),
) {
  const windows = platform === "win32";
  const bundleRoots =
    applications ?? (windows ? [] : [NodePath.join(home, "Applications"), "/Applications"]);
  const nvmRoot = NodePath.join(home, ".nvm", "versions", "node");
  const nvmVersions = (windows ? [] : await NodeFSP.readdir(nvmRoot).catch((): string[] => []))
    .filter((v) => /^v\d+\.\d+\.\d+$/.test(v))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  const dirs = [
    ...new Set([
      ...pathEnv
        .split(windows ? ";" : NodePath.delimiter)
        .map((dir) => dir.replace(/^"(.*)"$/, "$1"))
        .filter(NodePath.isAbsolute),
      NodePath.join(home, ".local", "bin"),
      ...[".npm-global", ".bun", ".volta"].map((dir) => NodePath.join(home, dir, "bin")),
      ...nvmVersions.map((v) => NodePath.join(nvmRoot, v, "bin")),
      ...(windows
        ? [NodePath.join(roamingAppData, "npm")]
        : ["/opt/homebrew/bin", "/usr/local/bin"]),
    ]),
  ];
  const search = (name: string, bundles: string[], extraDirs: string[] = []) => [
    ...[...dirs, ...extraDirs].flatMap((dir) =>
      (windows ? [name + ".exe", name + ".cmd"] : [name]).map((file) => NodePath.join(dir, file)),
    ),
    ...bundleRoots.flatMap((root) => bundles.map((bundle) => NodePath.join(root, bundle))),
  ];
  const firstExecutable = async (paths: string[]) => {
    for (const path of paths) {
      try {
        if (!(await NodeFSP.stat(path)).isFile()) continue;
        await NodeFSP.access(path, NodeFS.constants.X_OK);
        return path;
      } catch {
        /* Another installation location may exist. */
      }
    }
    return undefined;
  };
  const [codex, claude, pi, agy, dsh, codeBuddy, mimo, workBuddyBundles] = await Promise.all([
    firstExecutable(
      search("codex", [
        "Codex.app/Contents/Resources/codex",
        "ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
      ]),
    ),
    firstExecutable(search("claude", [])),
    firstExecutable(search("pi", [])),
    firstExecutable(search("agy", [], [NodePath.join(home, ".gemini", "bin")])),
    firstExecutable(search("dsh", ["DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"])),
    firstExecutable([
      ...search(
        "codebuddy",
        [],
        windows ? [NodePath.join(home, "AppData", "Local", "codebuddy", "bin")] : [],
      ),
      ...search("cbc", []),
    ]),
    firstExecutable(search("mimo", [], [NodePath.join(home, ".mimocode", "bin")])),
    Promise.all(
      bundleRoots.map(async (root) => {
        const bundle = NodePath.join(root, "WorkBuddy.app", "Contents");
        const executable = NodePath.join(bundle, "MacOS", "Electron");
        const launcher = NodePath.join(bundle, WORKBUDDY_CLI, "bin", "codebuddy");
        const product = NodePath.join(bundle, WORKBUDDY_CLI, "product.json");
        if (!(await firstExecutable([executable])) || !(await firstExecutable([launcher]))) {
          return undefined;
        }
        try {
          await NodeFSP.access(product, NodeFS.constants.R_OK);
          return { executable, launcher, product };
        } catch {
          return undefined;
        }
      }),
    ),
  ]);
  const instances: Record<string, ProviderInstanceConfig> = {};
  for (const [kind, executable] of [
    ["codex", codex],
    ["claudeAgent", claude],
    ["pi", pi],
    ["antigravity", agy],
  ] as const) {
    if (executable)
      instances[kind] = {
        driver: ProviderDriverKind.make(kind),
        enabled: true,
        config: { binaryPath: executable, ...(kind === "codex" ? { setupMode: "existing" } : {}) },
      };
  }
  if (mimo)
    instances["mimo-code"] = {
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: "MiMo Code",
      enabled: true,
      config: { source: "local", commandPath: mimo, commandArgs: ["acp"] },
    };
  if (dsh)
    instances[harnessInstanceId] = {
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: harnessDisplayName,
      enabled: true,
      config: {
        source: "local",
        commandPath: dsh,
        commandArgs: ["--profile", "acp"],
      },
    };
  if (codeBuddy)
    instances[CODEBUDDY_ID] = {
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: "CodeBuddy",
      enabled: true,
      config: { source: "local", commandPath: codeBuddy, commandArgs: ["--acp"] },
    };
  const workBuddy = workBuddyBundles.find((bundle) => bundle !== undefined);
  if (!codeBuddy && workBuddy) {
    const configDir = NodePath.join(home, ".workbuddy");
    instances[CODEBUDDY_ID] = {
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: "CodeBuddy (WorkBuddy)",
      enabled: true,
      config: {
        source: "local",
        commandPath: workBuddy.executable,
        commandArgs: [
          workBuddy.launcher,
          "--serve",
          "--acp",
          "--host",
          "127.0.0.1",
          "--port",
          "0",
          "--auth",
          "password",
        ],
      },
      environment: Object.entries({
        ELECTRON_RUN_AS_NODE: "1",
        CODEBUDDY_FORCE_LITE_WB_BUNDLE: "1",
        CODEBUDDY_HOST: "workbuddy-desktop",
        CODEBUDDY_CONFIG_DIR: configDir,
        WORKBUDDY_CONFIG_DIR: configDir,
        ACC_PRODUCT_CONFIG_PATH: workBuddy.product,
        CODEBUDDY_DISABLE_CRON: "1",
        DISABLE_AUTOUPDATER: "1",
      }).map(([name, value]) => ({
        name: ProviderInstanceEnvironmentVariableName.make(name),
        value,
        sensitive: false,
      })),
    };
  }
  return instances;
}

/** A deleted discovery stays deleted. Manual paths, names and disabled instances always win. */
export function addNewlyDiscoveredAgents(
  settings: ServerSettings,
  found: Record<string, ProviderInstanceConfig>,
  firstSetup = false,
): ServerSettings {
  const seen = new Set(settings.coreDiscoveredAgentIds ?? []);
  const hasDesktopCodeBuddy = Object.values(settings.providerInstances).some(
    (instance) => codeBuddyConnectionKind(instance) === "desktop-cli",
  );
  const additions = Object.entries(found)
    .map(
      ([id, instance]) =>
        [
          id === CODEBUDDY_ID && hasDesktopCodeBuddy && codeBuddyConnectionKind(instance) === "cli"
            ? "codebuddy-cli"
            : id,
          instance,
        ] as const,
    )
    .filter(
      ([id]) =>
        !seen.has(id) &&
        !settings.removedDefaultProviderInstances?.some((removed) => removed === id),
    );
  const instances: Record<string, ProviderInstanceConfig> = { ...settings.providerInstances };
  let renamed = false;
  for (const [id, instance] of Object.entries(instances)) {
    const displayName = codeBuddyDisplayName(instance);
    if (instance.displayName && displayName && instance.displayName !== displayName) {
      instances[id] = { ...instance, displayName };
      renamed = true;
    }
  }
  const claudeId = ProviderInstanceId.make("claudeAgent");
  const offerClaude =
    firstSetup &&
    !instances[claudeId] &&
    !settings.removedDefaultProviderInstances?.includes(claudeId);
  if (offerClaude) {
    instances[claudeId] = {
      ...(found[claudeId] ?? { driver: ProviderDriverKind.make("claudeAgent") }),
      enabled: false,
    };
  }
  if (!additions.length && !renamed && !offerClaude) return settings;
  for (const [id, instance] of additions) {
    seen.add(id);
    const alreadyConfigured = Object.values(instances).some((existing) => {
      if (existing.driver !== instance.driver) return false;
      if (id === harnessInstanceId) return isHarnessConfig(existing.config);
      if (id === "mimo-code") return isMiMoCodeCli(existing);
      if (id === "codebuddy-cli") return codeBuddyConnectionKind(existing) === "cli";
      if (id === CODEBUDDY_ID) return Boolean(codeBuddyConnectionKind(existing));
      return true;
    });
    const deletedDesktopCli =
      id === CODEBUDDY_ID &&
      seen.has(WORKBUDDY_ID) &&
      codeBuddyConnectionKind(instance) === "desktop-cli";
    if (!deletedDesktopCli && !Object.hasOwn(instances, id) && !alreadyConfigured)
      Object.assign(instances, { [id]: instance });
  }
  return { ...settings, coreDiscoveredAgentIds: [...seen], providerInstances: instances };
}
