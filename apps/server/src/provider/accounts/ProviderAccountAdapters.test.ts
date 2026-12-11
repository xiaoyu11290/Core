// @effect-diagnostics nodeBuiltinImport:off - Only generated temporary profiles and synthetic envelopes are used.
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderAccount,
  type ProviderAccountError,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import { afterEach, beforeEach } from "vite-plus/test";
import { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import {
  applyAccountInjectionToEnv,
  buildAccountRuntimeInjection,
  classifyProviderAccountKind,
  type AccountRuntimeInjection,
} from "./ProviderAccountAdapters.ts";
import {
  makeProviderAccountSecretRef,
  type ProviderAccountSecretPayload,
} from "./ProviderAccountSecretVault.ts";

let root: string;
let home: string;
const when = "2026-12-09T00:00:00.000Z";
const activation = "73580ead-2c84-4146-b7c7-62f07984478b";
beforeEach(() => {
  root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "core-legacy-runtime-")),
  );
  home = NodePath.join(root, "home");
  NodeFS.mkdirSync(home);
});
afterEach(() => {
  NodeFS.rmSync(root, { recursive: true, force: true });
});

function account(
  providerKind: ProviderAccount["providerKind"],
  driver: string,
  suffix = "a",
): ProviderAccount {
  return {
    id: ProviderAccountId.make(providerKind + "-" + suffix),
    environmentId: EnvironmentId.make("fixture"),
    providerInstanceId: ProviderInstanceId.make(driver + "-fixture"),
    driverKind: ProviderDriverKind.make(driver),
    providerKind,
    authMethod: "profile-dir",
    profilePath: NodePath.join(root, providerKind + "-" + suffix),
    credentialRevision: 1,
    secretRef: null,
    isDefaultMigrated: false,
    label: "Fixture",
    status: "active",
    createdAt: when,
    updatedAt: when,
  };
}

function run(
  a: ProviderAccount,
  config: object = {},
  payload?: ProviderAccountSecretPayload,
  reads: string[] = [],
): Effect.Effect<AccountRuntimeInjection, ProviderAccountError> {
  const ref = makeProviderAccountSecretRef(a.driverKind, a.id, a.credentialRevision);
  const noWrite = () =>
    Effect.die(new Error("unexpected fixture secret mutation or plaintext access"));
  const secrets = ServerSecretStore.of({
    get: noWrite,
    set: noWrite,
    remove: noWrite,
    create: noWrite,
    getOrCreateRandom: noWrite,
    setEncrypted: noWrite,
    getEncrypted: (name) =>
      Effect.sync(() => {
        reads.push(name);
        return name === ref && payload
          ? Option.some(new TextEncoder().encode(JSON.stringify(payload)))
          : Option.none();
      }),
  });
  return buildAccountRuntimeInjection({
    account: a,
    instanceConfig: { driver: a.driverKind, config },
  }).pipe(
    Effect.provideService(HostProcess.HomeDirectory, home),
    Effect.provideService(ServerSecretStore, secrets),
    Effect.provide(NodeServices.layer),
  );
}

it.effect.each([
  ["codex", "codex", {}, "CODEX_HOME", "", "openai_api_key"],
  ["claude", "claudeAgent", {}, "CLAUDE_CONFIG_DIR", "", "ANTHROPIC_API_KEY"],
  ["antigravity", "antigravity", {}, "GEMINI_HOME", "", "GOOGLE_API_KEY"],
  ["opencode", "opencode", {}, "XDG_DATA_HOME", "data", "OPENCODE_API_KEY"],
  [
    "deepseek",
    "acpRegistry",
    { source: "local", commandPath: "/fixture/dsh", commandArgs: ["--profile", "acp"] },
    "DSH_HOME",
    "dsh-home",
    "DEEPSEEK_API_KEY",
  ],
  [
    "deepseek",
    "claudeAgent",
    { gateway: "deepseek" },
    "CLAUDE_CONFIG_DIR",
    "claude-config",
    "ANTHROPIC_AUTH_TOKEN",
  ],
  [
    "copilot",
    "acpRegistry",
    { source: "registry", agentId: "github-copilot-cli" },
    "GH_CONFIG_DIR",
    "gh-config",
    "GH_TOKEN",
  ],
] as const)(
  "projects existing %s/%s isolated profiles without enrollment or inherited account credentials",
  ([kind, driver, config, key, suffix, ambient]) =>
    Effect.gen(function* () {
      expect(classifyProviderAccountKind(ProviderDriverKind.make(driver), config)).toBe(kind);
      for (const id of ["a", "b"]) {
        const row = account(kind, driver, id);
        NodeFS.mkdirSync(row.profilePath!);
        const injected = yield* run(row, config);
        const env = applyAccountInjectionToEnv(
          { HOME: home, [ambient]: "unrelated-fixture" },
          injected,
        );
        expect(env[key]).toBe(NodePath.join(row.profilePath!, suffix));
        expect(env[ambient]).toBeUndefined();
        expect(env.HOME).toBe(home);
        expect(injected.disableGlobalFallback).toBe(true);
        expect(NodeFS.readdirSync(row.profilePath!)).toEqual([]);
      }
    }),
);

it.effect("lets opaque remote OpenCode own its login", () =>
  Effect.gen(function* () {
    const row = account("opencode", "opencode");
    const pass = yield* run(
      { ...row, isDefaultMigrated: true, profilePath: null },
      { serverUrl: "https://opencode.invalid" },
    );
    expect(pass).toEqual({
      providerKind: "opencode",
      envSet: {},
      envUnset: [],
      configPatch: {},
      disableGlobalFallback: false,
    });
  }),
);
it.effect("does not inject legacy credentials into a managed ChatGPT login", () =>
  Effect.gen(function* () {
    const row = account("codex", "codex");
    expect((yield* Effect.flip(run(row, { setupMode: "managed" }))).code).toBe(
      "unsupported-operation",
    );
  }),
);
it.effect("retains a historical key-only route when the exact encrypted envelope is present", () =>
  Effect.gen(function* () {
    const row = account("claude", "claudeAgent");
    const ref = makeProviderAccountSecretRef(row.driverKind, row.id, 1);
    const result = yield* run(
      { ...row, authMethod: "api-key", secretRef: ref, profilePath: null },
      {},
      { apiKey: "synthetic-key" },
    );
    expect(result.envSet.ANTHROPIC_API_KEY).toBe("synthetic-key");
    expect(result.disableGlobalFallback).toBe(true);
    expect(
      (yield* Effect.flip(
        run({ ...row, authMethod: "api-key", secretRef: ref, profilePath: null }),
      )).code,
    ).toBe("secret-error");
  }),
);
it.effect("never requests an envelope associated with a different recorded account revision", () =>
  Effect.gen(function* () {
    const row = account("claude", "claudeAgent");
    const reads: string[] = [];
    expect(
      (yield* Effect.flip(
        run(
          {
            ...row,
            authMethod: "api-key",
            secretRef: makeProviderAccountSecretRef(row.driverKind, row.id, 2),
            profilePath: null,
          },
          {},
          { apiKey: "synthetic-key" },
          reads,
        ),
      )).code,
    ).toBe("secret-error");
    expect(reads).toEqual([]);
  }),
);

function installed(kind: "codex" | "opencode" = "codex") {
  const r = account(kind, kind);
  const row = {
    ...r,
    authMethod: "token-snapshot" as const,
    credentialRevision: 2,
    secretRef: makeProviderAccountSecretRef(r.driverKind, r.id, 2),
  };
  const slot = row.profilePath!;
  NodeFS.mkdirSync(slot);
  NodeFS.writeFileSync(
    NodePath.join(slot, ".core-managed-account"),
    JSON.stringify({
      version: 1,
      accountId: row.id,
      driverKind: row.driverKind,
      providerKind: row.providerKind,
      createdAt: when,
    }),
  );
  const dest = NodePath.join(slot, kind === "codex" ? "auth.json" : "data/opencode/auth.json");
  NodeFS.mkdirSync(NodePath.dirname(dest), { recursive: true });
  const current = JSON.stringify({ fixture: "native-refreshed" });
  NodeFS.writeFileSync(dest, current);
  const receipt = NodePath.join(slot, ".core-token-applied");
  NodeFS.writeFileSync(receipt, "2:" + activation);
  return {
    row,
    slot,
    dest,
    current,
    receipt,
    payload: { nativeActivationId: activation, tokenSnapshotJson: '{"fixture":"previous"}' },
  };
}
it.effect.each(["codex", "opencode"] as const)(
  "resumes an already-activated %s revision without replaying a stale snapshot or touching the native file",
  (kind) =>
    Effect.gen(function* () {
      const f = installed(kind);
      const files = NodeFS.readdirSync(f.slot);
      const old = NodeFS.statSync(f.dest);
      const receiptStat = NodeFS.statSync(f.receipt);
      const injection = yield* run(f.row, {}, f.payload);
      expect(injection.disableGlobalFallback).toBe(true);
      if (kind === "opencode") expect(injection.envSet.OPENCODE_AUTH_CONTENT).toBe("");
      expect(NodeFS.readFileSync(f.dest, "utf8")).toBe(f.current);
      expect(NodeFS.statSync(f.dest).mtimeMs).toBe(old.mtimeMs);
      expect(NodeFS.statSync(f.receipt).mtimeMs).toBe(receiptStat.mtimeMs);
      expect(NodeFS.readdirSync(f.slot)).toEqual(files);
    }),
);
it.effect.each(["missing-receipt", "old-receipt", "missing-file", "empty-file"] as const)(
  "does not repair an interrupted activation (%s)",
  (state) =>
    Effect.gen(function* () {
      const f = installed();
      if (state === "missing-receipt") NodeFS.unlinkSync(f.receipt);
      if (state === "old-receipt") NodeFS.writeFileSync(f.receipt, "1:" + activation);
      if (state === "missing-file") NodeFS.unlinkSync(f.dest);
      if (state === "empty-file") NodeFS.writeFileSync(f.dest, "");
      const contents = () =>
        [f.receipt, f.dest].map((x) =>
          NodeFS.existsSync(x) ? NodeFS.readFileSync(x, "utf8") : null,
        );
      const before = contents();
      expect((yield* Effect.flip(run(f.row, {}, f.payload))).code).toBe("slot-security-violation");
      expect(contents()).toEqual(before);
    }),
);
it.effect(
  "accepts an initial legacy token import without the later-revision receipt only while its native file exists",
  () =>
    Effect.gen(function* () {
      const f = installed();
      NodeFS.unlinkSync(f.receipt);
      const row = {
        ...f.row,
        credentialRevision: 1,
        secretRef: makeProviderAccountSecretRef(f.row.driverKind, f.row.id, 1),
      };
      const payload = { tokenSnapshotJson: f.payload.tokenSnapshotJson };
      expect((yield* run(row, {}, payload)).envSet.CODEX_HOME).toBe(f.slot);
      NodeFS.unlinkSync(f.dest);
      expect((yield* Effect.flip(run(row, {}, payload))).code).toBe("slot-security-violation");
      expect(NodeFS.readdirSync(f.slot)).toEqual([".core-managed-account"]);
    }),
);
