import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderAccountId,
  type ProviderAccountError,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  WS_METHODS,
  WsRpcGroup,
  type ProviderInstanceConfig,
  type ServerSettings as ServerSettingsValue,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as RpcAuthorization from "../../auth/RpcAuthorization.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ProviderAccountService from "./ProviderAccountService.ts";
import * as ProviderAccountStore from "./ProviderAccountStore.ts";
import * as Resolver from "./ProviderAccountRuntimeResolver.ts";
import { classifyAccountFailure } from "./ProviderAccountFailover.ts";

const id = ProviderInstanceId.make("my-codex");
const second = ProviderInstanceId.make("work-codex");
const accountId = ProviderAccountId.make("old-personal");
const t = ThreadId.make("old-thread");
const baseConfig: ProviderInstanceConfig = {
  driver: ProviderDriverKind.make("codex"),
  displayName: "Codex",
};
const stamp = "2026-01-01T00:00:00.000Z";

function fixture(filename = ":memory:") {
  const sql = NodeSqliteClient.layer({ filename });
  const store = ProviderAccountStore.layer.pipe(Layer.provideMerge(sql));
  const settings: ServerSettingsValue = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: { [id]: baseConfig, [second]: baseConfig },
  };
  const services = Layer.mergeAll(
    store,
    Layer.mock(ServerSecretStore.ServerSecretStore)({}),
    Layer.mock(ServerSettings.ServerSettingsService)({ getSettings: Effect.succeed(settings) }),
    Layer.mock(ServerEnvironment.ServerEnvironmentIdentity)({
      getEnvironmentId: Effect.succeed(EnvironmentId.make("env")),
    }),
  );
  return Layer.merge(ProviderAccountService.layer, Resolver.layer).pipe(
    Layer.provideMerge(services),
    Layer.provideMerge(NodeServices.layer),
  );
}

// This is an offline, pre-retirement shape. No current enrollment APIs or credentials are used.
const seed = Effect.fn("seedPreviousPool")(function* (profile: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO provider_accounts
    (id,environment_id,driver_kind,provider_kind,provider_instance_id,label,auth_method,profile_path,credential_revision,status,created_at,updated_at)
    VALUES (${accountId},'env','codex','codex',${id},'Fixture A','profile-dir',${profile},2,'active',${stamp},${stamp}),
    ('backup','env','codex','codex',${id},'Fixture B','profile-dir',${profile},1,'active',${stamp},${stamp})`;
  yield* sql`INSERT INTO provider_account_routes
    (scope_key,environment_id,provider_instance_id,driver_kind,active_account_id,order_account_ids_json,paused_account_ids_json,version,updated_at)
    VALUES (${"env:" + id},'env',${id},'codex',${accountId},'["backup","old-personal"]','[]',9,${stamp})`;
});

describe("retired single-connection account pools", () => {
  it.effect(
    "an old client sees no pools and all mutations/probes fail without creating an ordinary connection's pool",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const s = yield* ProviderAccountService.ProviderAccountService;
        const sql = yield* SqlClient.SqlClient;
        assert.deepEqual(yield* s.listAccounts({}), { instances: [] });
        const stale: ReadonlyArray<Effect.Effect<unknown, ProviderAccountError>> = [
          s.addAccount({
            instanceId: id,
            label: "unused",
            authMethod: "api-key",
            apiKey: "not-a-real-key",
          }),
          s.updateAccount({ instanceId: id, accountId, label: "unchanged" }),
          s.validateAccount({ instanceId: id, accountId }),
          s.switchAccount({ instanceId: id, accountId }),
          s.removeAccount({ instanceId: id, accountId }),
          s.refreshQuota({ instanceId: id, accountId }),
        ] as const;
        for (const action of stale) {
          const err = yield* Effect.flip(Effect.asVoid(action));
          assert.strictEqual(err.code, "unsupported-operation");
          assert.include(err.detail, "separate Agent connection");
        }
        const ordinary = yield* s.bindThreadExecution({ instanceId: second, threadId: t });
        assert.isTrue(Option.isNone(ordinary));
        assert.isTrue(
          Option.isNone(
            yield* (yield* Resolver.ProviderAccountRuntimeResolver).resolveActiveOverride({
              instanceId: second,
              instanceConfig: baseConfig,
            }),
          ),
        );
        assert.deepEqual(
          yield* sql`SELECT (SELECT count(*) FROM provider_accounts) AS accounts,(SELECT count(*) FROM provider_account_routes) AS routes,(SELECT count(*) FROM provider_account_thread_bindings) AS bindings`,
          [{ accounts: 0, routes: 0, bindings: 0 }],
        );
      }).pipe(Effect.provide(fixture())),
  );

  it.effect(
    "keeps the selected old profile and session stamp; stale clients cannot rotate/remove it, write the cleanup journal, or choose another account",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "core-previous-profile-" });
        const marker = path.join(profile, "fixture.txt");
        yield* fs.writeFileString(marker, "unchanged");
        yield* seed(profile);
        const s = yield* ProviderAccountService.ProviderAccountService;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO provider_account_revision_cleanup(account_id,scope_key,driver_kind,revision) VALUES (${accountId},${"env:" + id},'codex',1)`;
        const b = Option.getOrThrow(yield* s.bindThreadExecution({ instanceId: id, threadId: t }));
        assert.strictEqual(b.accountId, accountId);
        assert.strictEqual(b.credentialRevision, 2);
        assert.strictEqual(b.routeVersion, 9);
        assert.isTrue(b.managed);
        assert.strictEqual(
          Option.getOrThrow(yield* s.getThreadExecutionBinding(t)).accountId,
          accountId,
        );
        assert.deepEqual(yield* s.listAccounts({ instanceId: id, includeQuotas: true }), {
          instances: [],
        });
        assert.strictEqual(
          (yield* Effect.flip(s.removeAccount({ instanceId: id, accountId }))).code,
          "unsupported-operation",
        );
        assert.strictEqual(
          (yield* Effect.flip(
            s.switchAccount({ instanceId: id, accountId: ProviderAccountId.make("backup") }),
          )).code,
          "unsupported-operation",
        );
        const selected = Option.getOrThrow(
          yield* (yield* Resolver.ProviderAccountRuntimeResolver).resolveActiveOverride({
            instanceId: id,
            instanceConfig: baseConfig,
          }),
        );
        assert.strictEqual(selected.account.id, accountId);
        assert.strictEqual(selected.injection.envSet.CODEX_HOME, profile);
        assert.strictEqual(yield* fs.readFileString(marker), "unchanged");
        assert.deepEqual(
          yield* sql`SELECT active_account_id,version FROM provider_account_routes`,
          [{ active_account_id: accountId, version: 9 }],
        );
        assert.deepEqual(yield* sql`SELECT COUNT(*) AS n FROM provider_account_revision_cleanup`, [
          { n: 1 },
        ]);
        assert.deepEqual(yield* sql`SELECT COUNT(*) AS n FROM provider_account_failover_events`, [
          { n: 0 },
        ]);
      }).pipe(Effect.provide(fixture())),
  );

  it.effect(
    "never repairs a missing/paused/cross-driver route or donates an existing CLI slot to managed ChatGPT",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        yield* seed(yield* fs.makeTempDirectoryScoped({ prefix: "core-unavailable-profile-" }));
        const s = yield* ProviderAccountService.ProviderAccountService;
        const r = yield* Resolver.ProviderAccountRuntimeResolver;
        const resolve = (cfg: ProviderInstanceConfig = baseConfig) =>
          r.resolveActiveOverride({ instanceId: id, instanceConfig: cfg });
        const bind = s.bindThreadExecution({ instanceId: id, threadId: t });
        assert.strictEqual(
          (yield* Effect.flip(resolve({ ...baseConfig, config: { setupMode: "managed" } }))).code,
          "switch-failed",
        );
        assert.strictEqual(
          (yield* Effect.flip(resolve({ driver: ProviderDriverKind.make("claudeAgent") }))).code,
          "switch-failed",
        );
        yield* sql`UPDATE provider_accounts SET status='paused' WHERE id=${accountId}`;
        assert.include((yield* Effect.flip(bind)).detail, "No other account");
        assert.isTrue(Exit.isFailure(yield* Effect.exit(resolve())));
        yield* sql`DELETE FROM provider_account_routes`;
        assert.isTrue(Exit.isFailure(yield* Effect.exit(bind)));
        assert.isTrue(Exit.isFailure(yield* Effect.exit(resolve())));
        assert.deepEqual(yield* sql`SELECT COUNT(*) AS n FROM provider_account_routes`, [{ n: 0 }]);
        assert.deepEqual(yield* sql`SELECT COUNT(*) AS n FROM provider_account_thread_bindings`, [
          { n: 0 },
        ]);
        assert.deepEqual(yield* sql`SELECT COUNT(*) AS n FROM provider_accounts`, [{ n: 2 }]);
      }).pipe(Effect.provide(fixture())),
  );

  it.effect(
    "an external OpenCode server keeps its own login and can never be labeled with a local managed account",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        yield* seed(yield* fs.makeTempDirectoryScoped({ prefix: "core-remote-compat-" }));
        yield* sql`UPDATE provider_accounts SET provider_kind='opencode',driver_kind='opencode' WHERE id=${accountId}`;
        yield* sql`UPDATE provider_account_routes SET driver_kind='opencode'`;
        const remote: ProviderInstanceConfig = {
          driver: ProviderDriverKind.make("opencode"),
          config: { serverUrl: "https://offline.invalid" },
        };
        const resolver = yield* Resolver.ProviderAccountRuntimeResolver;
        const resolve = resolver.resolveActiveOverride({ instanceId: id, instanceConfig: remote });
        assert.include((yield* Effect.flip(resolve)).detail, "No other account");
        yield* sql`UPDATE provider_accounts SET is_default_migrated=1, profile_path=NULL, credential_revision=1 WHERE id=${accountId}`;
        assert.isTrue(Option.isNone(yield* resolve));
      }).pipe(Effect.provide(fixture())),
  );

  it.effect(
    "reopens the old selected identity and immutable recovery evidence on a second server layer",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "core-old-pool-reopen-" });
        const file = path.join(root, "state.sqlite");
        const profile = path.join(root, "profile");
        yield* fs.makeDirectory(profile);
        yield* Effect.gen(function* () {
          yield* runMigrations();
          yield* seed(profile);
          const s = yield* ProviderAccountService.ProviderAccountService;
          const b = Option.getOrThrow(
            yield* s.bindThreadExecution({ instanceId: id, threadId: t }),
          );
          assert.strictEqual(b.credentialRevision, 2);
        }).pipe(Effect.provide(fixture(file)));
        yield* Effect.gen(function* () {
          const s = yield* ProviderAccountService.ProviderAccountService;
          const persisted = Option.getOrThrow(yield* s.getThreadExecutionBinding(t));
          assert.strictEqual(persisted.accountId, accountId);
          assert.strictEqual(persisted.credentialRevision, 2);
          assert.strictEqual(persisted.routeVersion, 9);
          const r = yield* Resolver.ProviderAccountRuntimeResolver;
          assert.strictEqual(
            Option.getOrThrow(
              yield* r.resolveActiveOverride({ instanceId: id, instanceConfig: baseConfig }),
            ).injection.envSet.CODEX_HOME,
            profile,
          );
          assert.deepEqual(yield* s.listAccounts({}), { instances: [] });
        }).pipe(Effect.provide(fixture(file)));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("classifies structured quota failures and ignores unknown quota and transport messages", () => {
    const base = { message: "429", retryable: null, code: null } as const;
    assert.strictEqual(
      classifyAccountFailure({ ...base, class: "provider_error", code: "api_error_429" }),
      "rate-limited",
    );
    assert.strictEqual(
      classifyAccountFailure({ ...base, class: "provider_error", code: "api_error_401" }),
      "stale-token",
    );
    assert.isUndefined(classifyAccountFailure({ ...base, class: "unknown" }));
    assert.isUndefined(classifyAccountFailure({ ...base, class: "transport_error", code: "429" }));
  });

  it("registers provider.accounts.* RPC schemas and authorization scopes cleanly", () => {
    const methods = [
      WS_METHODS.providerAccountsList,
      WS_METHODS.providerAccountsSubscribe,
      WS_METHODS.providerAccountsAdd,
      WS_METHODS.providerAccountsValidate,
      WS_METHODS.providerAccountsUpdate,
      WS_METHODS.providerAccountsRemove,
      WS_METHODS.providerAccountsSwitch,
      WS_METHODS.providerAccountsRefreshQuota,
    ] as const;

    for (const method of methods) {
      const rpc = WsRpcGroup.requests.get(method);
      assert.isDefined(rpc, `RPC ${method} must be registered in WsRpcGroup`);
      assert.isDefined(
        RpcAuthorization.RPC_REQUIRED_SCOPES[method],
        `RPC ${method} must have an explicit authorization scope`,
      );
    }

    const switchRpc = WsRpcGroup.requests.get(WS_METHODS.providerAccountsSwitch)!;
    const decodeSwitch = Schema.decodeUnknownExit(switchRpc.payloadSchema);
    assert.isTrue(Exit.isSuccess(decodeSwitch({ instanceId: "codex", accountId: "codex-slot-2" })));
    assert.isTrue(Exit.isFailure(decodeSwitch({ instanceId: "codex", accountId: "../escape" })));
  });
});
