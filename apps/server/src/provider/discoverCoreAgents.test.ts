// @effect-diagnostics nodeBuiltinImport:off - exercise real macOS permission bits in an isolated directory.
import { it, expect } from "vite-plus/test";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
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
    const unavailable = await discoverCoreAgents(home, "", [directory]);
    expect(unavailable["deepseek-harness"]?.config).not.toEqual(
      expect.objectContaining({ commandPath: binary }),
    );
    await NodeFSP.chmod(binary, 0o755);
    const found = await discoverCoreAgents(home, "", [directory]);
    expect(
      (await discoverCoreAgents(home, NodePath.dirname(binary), []))["deepseek-harness"],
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
    const withStandalone = await discoverCoreAgents(home, "", [directory]);
    expect(withStandalone.workbuddy).toBeUndefined();
    await NodeFSP.rm(codeBuddy);
    const withWorkBuddy = await discoverCoreAgents(home, "", [directory]);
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
      workbuddy: { displayName: "CodeBuddy", enabled: false },
    });
    expect(upgraded.providerInstances).not.toHaveProperty("codebuddy");
    expect(addNewlyDiscoveredAgents(upgraded, withWorkBuddy)).toBe(upgraded);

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
    const found = await discoverCoreAgents(home, "/usr/bin:/bin", []);
    expect(found.claudeAgent?.config).toMatchObject({ binaryPath: binary });
  } finally {
    await NodeFSP.rm(home, { recursive: true, force: true });
  }
});
