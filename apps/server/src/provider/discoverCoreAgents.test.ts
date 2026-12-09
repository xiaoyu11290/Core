// @effect-diagnostics nodeBuiltinImport:off - exercise real macOS permission bits in an isolated directory.
import { it, expect } from "vite-plus/test";
import * as NodeFSP from "node:fs/promises";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DEFAULT_SERVER_SETTINGS, ProviderInstanceId } from "@t3tools/contracts";
import { discoverCoreAgents, addNewlyDiscoveredAgents } from "./discoverCoreAgents.ts";

it("discovers an executable in a user's Applications folder without a shell or T3 profile", async () => {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "Core guest "));
  try {
    const directory = NodePath.join(home, "Applications");
    const binary = NodePath.join(
      directory,
      "DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
    );
    await NodeFSP.mkdir(NodePath.dirname(binary), { recursive: true });
    await NodeFSP.writeFile(binary, "#!/bin/sh\n", { mode: 0o644 });
    // Windows does not implement the POSIX execute bit.
    if (HostProcess.Platform.defaultValue() !== "win32") {
      const unavailable = await discoverCoreAgents(home, "", "darwin", [directory]);
      expect(unavailable["deepseek-harness"]?.config).not.toEqual(
        expect.objectContaining({ commandPath: binary }),
      );
    }
    await NodeFSP.chmod(binary, 0o755);
    const found = await discoverCoreAgents(home, "", "darwin", [directory]);
    expect(
      (await discoverCoreAgents(home, NodePath.dirname(binary), "darwin", []))["deepseek-harness"],
    ).toBeDefined();
    const key = "deepseek-harness";
    expect(found[key]?.config).toMatchObject({
      commandPath: binary,
      commandArgs: ["--profile", "acp"],
    });
    const workBuddyBundle = NodePath.join(directory, "WorkBuddy.app", "Contents");
    const workBuddyCli = NodePath.join(workBuddyBundle, "Resources/app.asar.unpacked/cli");
    const launcher = NodePath.join(workBuddyCli, "bin/codebuddy");
    const executable = NodePath.join(workBuddyBundle, "MacOS/Electron");
    await NodeFSP.mkdir(NodePath.dirname(launcher), { recursive: true });
    await NodeFSP.mkdir(NodePath.dirname(executable), { recursive: true });
    await NodeFSP.writeFile(executable, "#!/bin/sh\n", { mode: 0o755 });
    await NodeFSP.writeFile(launcher, "#!/bin/sh\n", { mode: 0o755 });
    await NodeFSP.writeFile(NodePath.join(workBuddyCli, "product.json"), "{}");
    const codeBuddy = NodePath.join(home, ".npm-global", "bin", "codebuddy");
    await NodeFSP.mkdir(NodePath.dirname(codeBuddy), { recursive: true });
    await NodeFSP.writeFile(codeBuddy, "#!/bin/sh\n", { mode: 0o755 });
    const withStandalone = await discoverCoreAgents(home, "", "darwin", [directory]);
    expect(withStandalone.workbuddy).toBeUndefined();
    await NodeFSP.rm(codeBuddy);
    const withWorkBuddy = await discoverCoreAgents(home, "", "darwin", [directory]);
    expect(withWorkBuddy.codebuddy?.config).toMatchObject({
      source: "local",
      commandPath: executable,
      commandArgs: [
        launcher,
        "--serve",
        "--acp",
        "--host",
        "127.0.0.1",
        "--port",
        "0",
        "--auth",
        "password",
      ],
    });
    const both = addNewlyDiscoveredAgents(DEFAULT_SERVER_SETTINGS, withStandalone);
    expect(both.providerInstances).toMatchObject({
      codebuddy: {
        displayName: "CodeBuddy",
        config: { commandPath: codeBuddy, commandArgs: ["--acp"] },
      },
    });
    expect(both.providerInstances).toHaveProperty(key);
    const legacy = {
      ...DEFAULT_SERVER_SETTINGS,
      coreDiscoveredAgentIds: ["workbuddy"],
      providerInstances: {
        workbuddy: { ...withWorkBuddy.codebuddy!, displayName: "WorkBuddy", enabled: false },
      },
    };
    const upgraded = addNewlyDiscoveredAgents(legacy, withWorkBuddy);
    expect(upgraded.providerInstances).toMatchObject({
      workbuddy: { displayName: "CodeBuddy (WorkBuddy)", enabled: false },
    });
    expect(upgraded.providerInstances).not.toHaveProperty("codebuddy");
    expect(addNewlyDiscoveredAgents(upgraded, withWorkBuddy)).toBe(upgraded);

    const laterInstall = addNewlyDiscoveredAgents(upgraded, withStandalone);
    expect(
      laterInstall.providerInstances[ProviderInstanceId.make("codebuddy-cli")]?.config,
    ).toMatchObject({
      commandPath: codeBuddy,
    });
    expect(laterInstall.providerInstances[ProviderInstanceId.make("workbuddy")]).toEqual(
      upgraded.providerInstances[ProviderInstanceId.make("workbuddy")],
    );
    expect(addNewlyDiscoveredAgents(laterInstall, withStandalone)).toBe(laterInstall);

    const registered = addNewlyDiscoveredAgents(DEFAULT_SERVER_SETTINGS, found);
    const removed = { ...registered, providerInstances: {} };
    expect(addNewlyDiscoveredAgents(removed, found)).toBe(removed);
    const custom = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: { custom: { ...found[key]!, enabled: false } },
    };
    const preserved = addNewlyDiscoveredAgents(custom, found);
    expect(preserved.providerInstances).not.toHaveProperty(key);
    expect(preserved.providerInstances).toHaveProperty("custom.enabled", false);
  } finally {
    await NodeFSP.rm(home, { recursive: true, force: true });
  }
});

it("finds the Claude CLI in the guest user's local bin on a Finder-style launch", async () => {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "Core guest "));
  try {
    const binary = NodePath.join(home, ".local", "bin", "claude");
    await NodeFSP.mkdir(NodePath.dirname(binary), { recursive: true });
    await NodeFSP.writeFile(binary, "#!/bin/sh\n", { mode: 0o755 });
    const found = await discoverCoreAgents(home, "/usr/bin:/bin", "darwin", []);
    expect(found.claudeAgent?.config).toMatchObject({ binaryPath: binary });
    const first = addNewlyDiscoveredAgents(DEFAULT_SERVER_SETTINGS, found, true);
    const claudeId = ProviderInstanceId.make("claudeAgent");
    expect(first.providerInstances[claudeId]).toEqual({ ...found.claudeAgent, enabled: false });
    expect(addNewlyDiscoveredAgents(first, found)).toBe(first);
    expect(
      addNewlyDiscoveredAgents(DEFAULT_SERVER_SETTINGS, found).providerInstances[claudeId]?.enabled,
    ).toBe(true);
  } finally {
    await NodeFSP.rm(home, { recursive: true, force: true });
  }
});

it("discovers Windows agents across PATH and user installs without selecting Unix launchers", async () => {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "Core Windows "));
  try {
    const bin = NodePath.join(home, "Tools with spaces");
    const npm = NodePath.join(home, "AppData", "Roaming", "npm");
    const mimo = NodePath.join(home, ".mimocode", "bin", "mimo.exe");
    for (const dir of [bin, npm, NodePath.dirname(mimo)])
      await NodeFSP.mkdir(dir, { recursive: true });
    const claude = NodePath.join(bin, "claude.exe");
    const dsh = NodePath.join(bin, "dsh.exe");
    const codex = NodePath.join(npm, "codex.cmd");
    for (const file of [claude, dsh, mimo, codex, NodePath.join(npm, "codex")])
      await NodeFSP.writeFile(file, "", { mode: 0o755 });
    const agents = await discoverCoreAgents(home, `"${bin}";${npm}`, "win32", []);
    const settings = addNewlyDiscoveredAgents(DEFAULT_SERVER_SETTINGS, agents);
    expect(settings.providerInstances).toMatchObject({
      claudeAgent: { config: { binaryPath: claude } },
      codex: { config: { binaryPath: codex } },
      "deepseek-harness": { config: { commandPath: dsh } },
      "mimo-code": { config: { commandPath: mimo, commandArgs: ["acp"] } },
    });
  } finally {
    await NodeFSP.rm(home, { recursive: true, force: true });
  }
});
