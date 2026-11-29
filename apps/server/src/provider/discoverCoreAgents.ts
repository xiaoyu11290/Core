// @effect-diagnostics nodeBuiltinImport:off - check executable access for the current macOS user (X_OK).
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ServerSettings,
} from "@t3tools/contracts";
import {
  isHarnessConfig,
  harnessDisplayName,
  harnessInstanceId,
  harnessModels,
} from "@t3tools/shared/deepSeekHarness";

export async function discoverCoreAgents(
  home: string,
  pathEnv: string,
  applications = [NodePath.join(home, "Applications"), "/Applications"],
) {
  const dirs = [
    ...new Set([
      ...pathEnv.split(NodePath.delimiter).filter(NodePath.isAbsolute),
      NodePath.join(home, ".local", "bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
    ]),
  ];
  const search = (name: string, bundles: string[], extra: string[] = []) => [
    ...dirs.map((dir) => NodePath.join(dir, name)),
    ...extra,
    ...applications.flatMap((root) => bundles.map((bundle) => NodePath.join(root, bundle))),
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
  const [codex, claude, agy, dsh] = await Promise.all([
    firstExecutable(
      search("codex", [
        "Codex.app/Contents/Resources/codex",
        "ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
      ]),
    ),
    firstExecutable(search("claude", [])),
    firstExecutable(search("agy", [], [NodePath.join(home, ".gemini", "bin", "agy")])),
    firstExecutable(search("dsh", ["DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"])),
  ]);
  const instances: Record<string, ProviderInstanceConfig> = {};
  for (const [kind, executable] of [
    ["codex", codex],
    ["claudeAgent", claude],
    ["antigravity", agy],
  ] as const) {
    if (executable)
      instances[kind] = {
        driver: ProviderDriverKind.make(kind),
        enabled: true,
        config: { binaryPath: executable, ...(kind === "codex" ? { setupMode: "existing" } : {}) },
      };
  }
  if (dsh)
    instances[harnessInstanceId] = {
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: harnessDisplayName,
      enabled: true,
      config: {
        source: "local",
        commandPath: dsh,
        commandArgs: ["--profile", "acp"],
        customModels: harnessModels,
      },
    };
  return instances;
}

/** A deleted discovery stays deleted. Manual paths, names and disabled instances always win. */
export function addNewlyDiscoveredAgents(
  settings: ServerSettings,
  found: Record<string, ProviderInstanceConfig>,
): ServerSettings {
  const seen = new Set(settings.coreDiscoveredAgentIds ?? []);
  const additions = Object.entries(found).filter(([id]) => !seen.has(id));
  if (!additions.length) return settings;
  const instances = { ...settings.providerInstances };
  for (const [id, instance] of additions) {
    seen.add(id);
    const alreadyConfigured = Object.values(instances).some(
      (existing) =>
        existing.driver === instance.driver &&
        (id !== harnessInstanceId || isHarnessConfig(existing.config)),
    );
    if (!Object.hasOwn(instances, id) && !alreadyConfigured)
      Object.assign(instances, { [id]: instance });
  }
  return { ...settings, coreDiscoveredAgentIds: [...seen], providerInstances: instances };
}
