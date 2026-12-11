// @effect-diagnostics nodeBuiltinImport:off - Verifies symlinks, file permissions, and realpath isolation on disk in tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderAccountId, ProviderDriverKind } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  assertNotGlobalUserConfigPath,
  CLAUDE_ISOLATED_BLACKLIST,
  ensureClaudeSlotContinuity,
  ensureManagedAccountSlot,
  MANAGED_ACCOUNT_SENTINEL_FILENAME,
  removeManagedAccountSlot,
  verifyManagedAccountSlot,
  writeManagedSlotFile,
} from "./ManagedAccountSlot.ts";

describe("ManagedAccountSlot security and isolation", () => {
  it.effect(
    "creates 0o700 slot with 0o600 sentinel, enforces realpath & sentinel before delete",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "t3-slot-test-" }),
        );
        const fakeHome = path.join(tmpRoot, "fake-home");
        const stateDir = path.join(tmpRoot, "state");
        yield* fs.makeDirectory(fakeHome, { recursive: true });
        yield* fs.makeDirectory(stateDir, { recursive: true });

        const driverKind = ProviderDriverKind.make("codex");
        const accountId = ProviderAccountId.make("codex-slot-a");

        const slotPath = yield* ensureManagedAccountSlot({
          stateDir,
          driverKind,
          providerKind: "codex",
          accountId,
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));

        assert.include(slotPath, path.join("providers", "codex", "accounts", "codex-slot-a"));

        const platform = yield* HostProcess.Platform;
        const sentinelPath = path.join(slotPath, MANAGED_ACCOUNT_SENTINEL_FILENAME);
        const sentinelStat = yield* Effect.promise(() => NodeFSP.stat(sentinelPath));
        if (platform !== "win32") {
          assert.strictEqual(sentinelStat.mode & 0o777, 0o600);
        }

        // Writing secret file inside slot enforces 0o600.
        const authPath = yield* writeManagedSlotFile({
          stateDir,
          driverKind,
          accountId,
          slotPath,
          relativePath: "auth.json",
          content: '{"mock":true}\n',
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));
        if (platform !== "win32") {
          const authStat = yield* Effect.promise(() => NodeFSP.stat(authPath));
          assert.strictEqual(authStat.mode & 0o777, 0o600);
        }

        // Escaping via relative path fails.
        const escapeExit = yield* Effect.exit(
          writeManagedSlotFile({
            stateDir,
            driverKind,
            accountId,
            slotPath,
            relativePath: "../outside.json",
            content: "bad",
          }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome)),
        );
        assert.isTrue(Exit.isFailure(escapeExit));

        // Sentinel mismatch prevents verification and deletion.
        const mismatchExit = yield* Effect.exit(
          verifyManagedAccountSlot({
            stateDir,
            driverKind,
            accountId: ProviderAccountId.make("codex-slot-b"),
            slotPath,
          }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome)),
        );
        assert.isTrue(Exit.isFailure(mismatchExit));

        // Matching accountId cleanly removes slot.
        yield* removeManagedAccountSlot({
          stateDir,
          driverKind,
          accountId,
          slotPath,
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));
        assert.isFalse(yield* fs.exists(slotPath));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "refuses global CLI login directories (~/.codex, ~/.claude, ~/.gemini, ~/.dsh, ~/.orca, $HOME)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const fakeHome = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "t3-fake-home-" }),
        );

        const forbiddenPaths = [
          fakeHome,
          path.join(fakeHome, ".codex"),
          path.join(fakeHome, ".cc-switch", "agy"),
          path.join(fakeHome, ".claude"),
          path.join(fakeHome, ".claude", "sub"),
          path.join(fakeHome, ".gemini"),
          path.join(fakeHome, ".dsh"),
          path.join(fakeHome, ".orca"),
          path.join(fakeHome, ".config", "opencode"),
          path.join(fakeHome, ".local", "share", "opencode"),
          path.join(fakeHome, ".config", "github-copilot"),
        ];

        for (const candidate of forbiddenPaths) {
          const exit = yield* Effect.exit(
            assertNotGlobalUserConfigPath(candidate).pipe(
              Effect.provideService(HostProcess.HomeDirectory, fakeHome),
            ),
          );
          assert.isTrue(Exit.isFailure(exit), `Expected rejection for ${candidate}`);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "links safe Claude continuity entries across managed slots while isolating blacklisted credential files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-continuity-" }),
        );
        const fakeHome = path.join(tmpRoot, "home");
        const stateDir = path.join(tmpRoot, "state");
        yield* fs.makeDirectory(fakeHome, { recursive: true });
        yield* fs.makeDirectory(stateDir, { recursive: true });

        const driverKind = ProviderDriverKind.make("claudeAgent");
        const slotA = yield* ensureManagedAccountSlot({
          stateDir,
          driverKind,
          providerKind: "claude",
          accountId: ProviderAccountId.make("claude-a"),
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));
        const slotB = yield* ensureManagedAccountSlot({
          stateDir,
          driverKind,
          providerKind: "claude",
          accountId: ProviderAccountId.make("claude-b"),
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));

        yield* ensureClaudeSlotContinuity({
          stateDir,
          driverKind,
          accountId: ProviderAccountId.make("claude-a"),
          slotPath: slotA,
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));
        yield* ensureClaudeSlotContinuity({
          stateDir,
          driverKind,
          accountId: ProviderAccountId.make("claude-b"),
          slotPath: slotB,
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));

        // Write private credentials to slotA and slotB — they stay completely isolated.
        yield* writeManagedSlotFile({
          stateDir,
          driverKind,
          accountId: ProviderAccountId.make("claude-a"),
          slotPath: slotA,
          relativePath: ".credentials.json",
          content: '{"token":"token-a"}',
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));
        yield* writeManagedSlotFile({
          stateDir,
          driverKind,
          accountId: ProviderAccountId.make("claude-b"),
          slotPath: slotB,
          relativePath: ".credentials.json",
          content: '{"token":"token-b"}',
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));

        // Continuity entries point to the same Core-managed shared directory.
        for (const sharedName of ["projects", "skills", "history.jsonl"]) {
          assert.isFalse(CLAUDE_ISOLATED_BLACKLIST.has(sharedName));
          const realA = yield* Effect.promise(() => NodeFSP.realpath(path.join(slotA, sharedName)));
          const realB = yield* Effect.promise(() => NodeFSP.realpath(path.join(slotB, sharedName)));
          assert.strictEqual(realA, realB);
          assert.isFalse(realA.startsWith(fakeHome));
        }

        // Blacklisted credentials stay distinct per slot.
        const credA = yield* fs.readFileString(path.join(slotA, ".credentials.json"));
        const credB = yield* fs.readFileString(path.join(slotB, ".credentials.json"));
        assert.notStrictEqual(credA, credB);
        assert.isTrue(CLAUDE_ISOLATED_BLACKLIST.has(".credentials.json"));
        assert.isTrue(CLAUDE_ISOLATED_BLACKLIST.has(".claude.json"));
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
