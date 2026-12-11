// @effect-diagnostics nodeBuiltinImport:off - Synthetic isolated profiles; no real user or provider account is accessed.
import {
  ProviderAccountId,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderAccount,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import { afterEach, beforeEach } from "vite-plus/test";
import { verifyLegacyAccountProfile } from "./ManagedAccountSlot.ts";

let root: string, home: string, slot: string, row: ProviderAccount;
const when = "2026-12-09T00:00:00.000Z";
beforeEach(() => {
  root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "core-legacy-profile-")),
  );
  home = NodePath.join(root, "home");
  slot = NodePath.join(root, "slot");
  NodeFS.mkdirSync(home);
  NodeFS.mkdirSync(slot);
  row = {
    id: ProviderAccountId.make("fixture-a"),
    environmentId: EnvironmentId.make("fixture"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    driverKind: ProviderDriverKind.make("codex"),
    providerKind: "codex",
    authMethod: "oauth",
    profilePath: slot,
    credentialRevision: 1,
    secretRef: null,
    isDefaultMigrated: false,
    label: "Fixture",
    status: "active",
    createdAt: when,
    updatedAt: when,
  };
});
afterEach(() => {
  NodeFS.rmSync(root, { recursive: true, force: true });
});
const verify = (a: ProviderAccount) =>
  verifyLegacyAccountProfile(a).pipe(Effect.provideService(HostProcess.HomeDirectory, home));
it.effect("retains independently imported profiles without creating an ownership marker", () =>
  Effect.gen(function* () {
    expect(yield* verify({ ...row, authMethod: "profile-dir" })).toBe(slot);
    expect(NodeFS.readdirSync(slot)).toEqual([]);
  }),
);
it.effect("does not create or claim a missing directory or an unmarked CLI-owned route", () =>
  Effect.gen(function* () {
    expect((yield* Effect.flip(verify(row))).code).toBe("slot-security-violation");
    const missing = NodePath.join(root, "absent");
    expect(
      (yield* Effect.flip(verify({ ...row, profilePath: missing, authMethod: "profile-dir" })))
        .code,
    ).toBe("slot-security-violation");
    expect(NodeFS.readdirSync(slot)).toEqual([]);
    expect(NodeFS.existsSync(missing)).toBe(false);
  }),
);
it.effect("requires matching account ownership before reusing a managed profile", () =>
  Effect.gen(function* () {
    const file = NodePath.join(slot, ".core-managed-account");
    const owner = {
      version: 1,
      accountId: row.id,
      driverKind: row.driverKind,
      providerKind: row.providerKind,
      createdAt: when,
    };
    NodeFS.writeFileSync(file, JSON.stringify(owner));
    expect(yield* verify(row)).toBe(slot);
    expect(
      (yield* Effect.flip(verify({ ...row, id: ProviderAccountId.make("fixture-b") }))).code,
    ).toBe("slot-security-violation");
    expect(NodeFS.readFileSync(file, "utf8")).toBe(JSON.stringify(owner));
  }),
);
it.effect("keeps a synthetic global login directory outside the legacy route", () =>
  Effect.gen(function* () {
    const globalDir = NodePath.join(home, ".codex");
    NodeFS.mkdirSync(globalDir);
    expect(
      (yield* Effect.flip(verify({ ...row, profilePath: globalDir, authMethod: "profile-dir" })))
        .code,
    ).toBe("slot-security-violation");
    expect(NodeFS.readdirSync(globalDir)).toEqual([]);
  }),
);
