import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  WS_METHODS,
  WsRpcGroup,
  type ProviderInstanceConfigMap,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as RpcAuthorization from "../../auth/RpcAuthorization.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import * as ServerSettingsService from "../../serverSettings.ts";
import * as ProviderInstanceRegistryMutator from "../ProviderInstanceRegistryMutator.ts";
import {
  applyAccountOverrideToInstanceInputs,
  layer as layerRuntimeResolver,
  ProviderAccountRuntimeResolver,
} from "./ProviderAccountRuntimeResolver.ts";
import { ProviderAccountProbeHooks } from "./ProviderAccountAdapters.ts";
import { classifyAccountFailure } from "./ProviderAccountFailover.ts";
import { makeProviderAccountSecretRef } from "./ProviderAccountSecretVault.ts";
import * as ProviderAccountService from "./ProviderAccountService.ts";
import * as ProviderAccountStore from "./ProviderAccountStore.ts";

function makeMockHttp() {
  return HttpClient.make((request) =>
    Effect.sync(() => {
      if (request.url === "https://api.deepseek.com/user/balance") {
        const auth = request.headers.authorization;
        const body =
          auth === "Bearer sk-deepseek-slot-1"
            ? { balance_infos: [{ currency: "USD", total_balance: "25.00" }] }
            : auth === "Bearer sk-deepseek-slot-2"
              ? { balance_infos: [{ currency: "CNY", total_balance: "150.00" }] }
              : { balance_infos: [] };
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return HttpClientResponse.fromWeb(request, new Response("{}", { status: 404 }));
    }),
  );
}

function makeIntegrationLayer(options?: {
  readonly settings?: ServerSettings;
  readonly rebuiltIds?: Ref.Ref<ReadonlyArray<ProviderInstanceId>>;
  readonly hooks?: ProviderAccountProbeHooks["Service"];
}) {
  const settings: ServerSettings = options?.settings ?? {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: {
      [ProviderInstanceId.make("codex")]: {
        driver: ProviderDriverKind.make("codex"),
        displayName: "Codex Legacy",
      },
      [ProviderInstanceId.make("deepseek-gw")]: {
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "DeepSeek Gateway",
        config: { gateway: "deepseek" },
      },
    },
  };

  const configLayer = ServerConfig.layerTest(process.cwd(), {
    prefix: "t3-accounts-integration-",
  });
  const sqlLayer = NodeSqliteClient.layer({ filename: ":memory:" });
  const envIdentityLayer = Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
    getEnvironmentId: Effect.succeed(EnvironmentId.make("env-integration-1")),
  } as unknown as ServerEnvironment.ServerEnvironmentIdentity["Service"]);
  const settingsLayer = Layer.succeed(ServerSettingsService.ServerSettingsService, {
    getSettings: Effect.succeed(settings),
  } as unknown as ServerSettingsService.ServerSettingsService["Service"]);
  const mutatorLayer = Layer.succeed(
    ProviderInstanceRegistryMutator.ProviderInstanceRegistryMutator,
    {
      reconcile: () => Effect.void,
      reloadSecrets: () => Effect.void,
      rebuild: (ids) =>
        options?.rebuiltIds
          ? Ref.update(options.rebuiltIds, (prev) => [...prev, ...ids])
          : Effect.void,
      applySecret: () => Effect.succeed([]),
    },
  );
  const httpLayer = Layer.succeed(HttpClient.HttpClient, makeMockHttp());
  const hooksLayer = Layer.succeed(ProviderAccountProbeHooks, options?.hooks ?? {});
  const secretStoreLayer = ServerSecretStore.layer.pipe(Layer.provideMerge(configLayer));
  const storeLayer = ProviderAccountStore.layer.pipe(Layer.provideMerge(sqlLayer));
  const resolverLayer = layerRuntimeResolver.pipe(
    Layer.provideMerge(storeLayer),
    Layer.provideMerge(secretStoreLayer),
    Layer.provideMerge(envIdentityLayer),
  );
  const serviceLayer = ProviderAccountService.layer.pipe(
    Layer.provideMerge(storeLayer),
    Layer.provideMerge(secretStoreLayer),
    Layer.provideMerge(envIdentityLayer),
    Layer.provideMerge(settingsLayer),
    Layer.provideMerge(mutatorLayer),
    Layer.provideMerge(httpLayer),
    Layer.provideMerge(hooksLayer),
    Layer.provideMerge(resolverLayer),
  );

  return serviceLayer.pipe(
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
}

const codex = ProviderInstanceId.make("codex");
const threadId = ThreadId.make("account-failover-test");
const rootRunId = RunId.make("first-run");
const fakeLimits = {
  primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: null },
  secondary: null,
};

const setupFailover = Effect.fn("setupFailover")(function* (ids: readonly string[], max = 1) {
  yield* runMigrations();
  const service = yield* ProviderAccountService.ProviderAccountService;
  for (const id of ids) {
    yield* service.addAccount({
      instanceId: codex,
      accountId: ProviderAccountId.make(id),
      label: id,
      authMethod: "token-snapshot",
      tokenSnapshotJson: '{"tokens":{"access_token":"fixture-token"}}',
      activate: id === "primary",
    });
  }
  yield* service.updateAccount({
    instanceId: codex,
    orderAccountIds: ids.map((id) => ProviderAccountId.make(id)),
    failoverPolicy: {
      mode: "auto",
      autoSwitchOnExhausted: true,
      autoSwitchOnStaleToken: true,
      maxAutoSwitchesPerTurn: max,
      cooldownMs: 5 * 60_000,
      maxFailoversPerTurn: max,
      respectOrganizationPolicy: true,
      treatUnknownQuotaAsExhausted: false,
    },
  });
  return service;
});

describe("ProviderAccountService integration", () => {
  it.effect(
    "keeps the prior envelope, native login and route when the revision transaction fails",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const service = yield* ProviderAccountService.ProviderAccountService;
        const sql = yield* SqlClient.SqlClient;
        const accountId = ProviderAccountId.make("rotation-rollback");
        const token = '{"fixture":"initial"}';
        const initial = yield* service.addAccount({
          instanceId: codex,
          accountId,
          label: "Fixture",
          authMethod: "token-snapshot",
          tokenSnapshotJson: token,
          activate: true,
        });
        const fs = yield* FileSystem.FileSystem;
        const native = (yield* Path.Path).join(initial.account.profilePath!, "auth.json");
        yield* sql`CREATE TRIGGER block_rotation BEFORE UPDATE ON provider_account_routes BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END`;
        const result = yield* Effect.exit(
          service.updateAccount({
            instanceId: codex,
            accountId,
            tokenSnapshotJson: '{"fixture":"replacement"}',
          }),
        );
        assert.isTrue(Exit.isFailure(result));
        const persisted = Option.getOrThrow(
          yield* (yield* ProviderAccountStore.ProviderAccountStore).getAccountById(accountId),
        );
        assert.strictEqual(persisted.credentialRevision, 1);
        assert.strictEqual(persisted.secretRef, initial.account.secretRef);
        assert.isTrue(
          Option.isSome(
            yield* (yield* ServerSecretStore.ServerSecretStore).getEncrypted!(persisted.secretRef!),
          ),
        );
        assert.strictEqual(yield* fs.readFileString(native), token);
        const route = (yield* service.listAccounts({ instanceId: codex })).instances[0]!.route;
        assert.strictEqual(route.version, initial.route.version);
      }).pipe(Effect.provide(makeIntegrationLayer())),
  );

  it.effect("retries only obsolete credential revisions after interrupted cleanup", () =>
    Effect.gen(function* () {
      yield* runMigrations();
      const service = yield* ProviderAccountService.ProviderAccountService;
      const sql = yield* SqlClient.SqlClient;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const vault = yield* ServerSecretStore.ServerSecretStore;
      const instanceId = ProviderInstanceId.make("deepseek-gw");
      const accountId = ProviderAccountId.make("durable-rotation-fixture");
      const initial = yield* service.addAccount({
        instanceId,
        accountId,
        label: "Fixture",
        authMethod: "api-key",
        apiKey: "synthetic-first",
        activate: true,
      });
      const oldRef = initial.account.secretRef!;
      const filename = path.join(config.secretsDir, oldRef + ".bin");
      const oldBytes = yield* fs.readFile(filename);
      // Simulate interruption after unlink but before acknowledgement; both journal entries remain.
      yield* sql`CREATE TRIGGER interrupted_cleanup BEFORE DELETE ON provider_account_revision_cleanup
        BEGIN SELECT RAISE(ABORT, 'unacknowledged simulated cleanup'); END`;
      const rotation = yield* service.updateAccount({
        instanceId,
        accountId,
        apiKey: "synthetic-second",
      });
      const liveRef = rotation.account!.secretRef!;
      assert.notEqual(liveRef, oldRef);
      const pending = () =>
        sql<{ count: number }>`SELECT COUNT(*) AS count FROM provider_account_revision_cleanup`;
      assert.strictEqual((yield* pending())[0]!.count, 2);
      yield* sql`DROP TRIGGER interrupted_cleanup`;
      // The vault now refuses removal: cleanup stays pending and never deletes the live revision.
      yield* fs.makeDirectory(filename);
      yield* fs.writeFileString(path.join(filename, "block"), "synthetic storage failure");
      yield* service.listAccounts({ instanceId });
      assert.strictEqual((yield* pending())[0]!.count, 1);
      assert.isTrue(Option.isSome(yield* vault.getEncrypted!(liveRef)));
      yield* fs.remove(filename, { recursive: true });
      yield* fs.writeFile(filename, oldBytes);
      yield* service.listAccounts({ instanceId });
      assert.strictEqual((yield* pending())[0]!.count, 0);
      assert.isTrue(Option.isNone(yield* vault.getEncrypted!(oldRef)));
      assert.isTrue(Option.isSome(yield* vault.getEncrypted!(liveRef)));
    }).pipe(Effect.provide(makeIntegrationLayer())),
  );

  it.effect(
    "repairs an interrupted native-token activation before runtime and leaves CLI refreshes intact",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const service = yield* ProviderAccountService.ProviderAccountService;
        const resolver = yield* ProviderAccountRuntimeResolver;
        const accountId = ProviderAccountId.make("rotation-recovery");
        const initial = yield* service.addAccount({
          instanceId: codex,
          accountId,
          label: "Fixture",
          authMethod: "token-snapshot",
          tokenSnapshotJson: '{"fixture":"initial"}',
          activate: true,
        });
        const fs = yield* FileSystem.FileSystem;
        const native = (yield* Path.Path).join(initial.account.profilePath!, "auth.json");
        const replacement = '{"fixture":"replacement"}';
        // Simulate an I/O failure after the transaction: the temporary test home cannot accept the atomic rename.
        yield* fs.remove(native);
        yield* fs.makeDirectory(native);
        const rotation = yield* Effect.exit(
          service.updateAccount({ instanceId: codex, accountId, tokenSnapshotJson: replacement }),
        );
        assert.isTrue(Exit.isFailure(rotation));
        const persisted = Option.getOrThrow(
          yield* (yield* ProviderAccountStore.ProviderAccountStore).getAccountById(accountId),
        );
        assert.strictEqual(persisted.credentialRevision, 2);
        const resolve = resolver.resolveActiveOverride({
          instanceId: codex,
          instanceConfig: { driver: ProviderDriverKind.make("codex") },
        });
        assert.isTrue(Exit.isFailure(yield* Effect.exit(resolve)));
        yield* fs.remove(native, { recursive: true });
        assert.isTrue(Option.isSome(yield* resolve));
        assert.strictEqual(yield* fs.readFileString(native), replacement);
        const refreshed = '{"fixture":"cli refreshed"}';
        yield* fs.writeFileString(native, refreshed);
        assert.isTrue(Option.isSome(yield* resolve));
        assert.strictEqual(yield* fs.readFileString(native), refreshed);
        // An already activated native login removed by the CLI is not implicitly recreated.
        yield* fs.remove(native);
        assert.isTrue(Exit.isFailure(yield* Effect.exit(resolve)));
      }).pipe(Effect.provide(makeIntegrationLayer())),
  );

  it.effect(
    "keeps the legacy default, but does not fall back for a missing active account or encrypted API key",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const service = yield* ProviderAccountService.ProviderAccountService;
        const resolver = yield* ProviderAccountRuntimeResolver;
        const resolve = resolver.resolveActiveOverride({
          instanceId: codex,
          instanceConfig: { driver: ProviderDriverKind.make("codex") },
        });
        assert.isTrue(Option.isNone(yield* resolve));
        yield* service.listAccounts({ instanceId: codex });
        assert.isTrue(Option.isNone(yield* resolve));
        const initial = yield* service.addAccount({
          instanceId: codex,
          label: "Fixture",
          authMethod: "api-key",
          apiKey: "fixture-only",
          activate: true,
        });
        yield* (yield* ServerSecretStore.ServerSecretStore).remove(initial.account.secretRef!);
        assert.isTrue(Exit.isFailure(yield* Effect.exit(resolve)));
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE provider_account_routes SET active_account_id = 'missing'`;
        assert.isTrue(Exit.isFailure(yield* Effect.exit(resolve)));
        yield* sql`UPDATE provider_account_routes SET active_account_id = NULL`;
        assert.isTrue(Exit.isFailure(yield* Effect.exit(resolve)));
      }).pipe(Effect.provide(makeIntegrationLayer())),
  );

  it.effect(
    "migrates SQLite 102, auto-seeds legacy settings instances, keeps secrets out of SQLite, and switches dual slots with runtime injection",
    () =>
      Effect.gen(function* () {
        const rebuiltRef = yield* Ref.make<ReadonlyArray<ProviderInstanceId>>([]);

        yield* Effect.gen(function* () {
          yield* runMigrations();
          const sql = yield* SqlClient.SqlClient;
          const service = yield* ProviderAccountService.ProviderAccountService;
          const resolver = yield* ProviderAccountRuntimeResolver;

          const instanceId = ProviderInstanceId.make("deepseek-gw");

          // 1. Listing auto-migrates existing provider instance without breaking legacy routing.
          const initial = yield* service.listAccounts({ instanceId });
          assert.strictEqual(initial.instances.length, 1);
          const summary = initial.instances[0]!;
          assert.strictEqual(summary.providerKind, "deepseek");
          assert.strictEqual(summary.accounts.length, 1);
          assert.isTrue(summary.accounts[0]!.account.isDefaultMigrated);
          assert.isTrue(summary.accounts[0]!.isActive);

          // 2. Add two isolated API-key accounts (stored in AEAD encrypted envelopes).
          const added1 = yield* service.addAccount({
            instanceId,
            accountId: ProviderAccountId.make("ds-slot-1"),
            label: "DeepSeek Account 1",
            authMethod: "api-key",
            apiKey: "sk-deepseek-slot-1",
            activate: true,
          });
          const added2 = yield* service.addAccount({
            instanceId,
            accountId: ProviderAccountId.make("ds-slot-2"),
            label: "DeepSeek Account 2",
            authMethod: "api-key",
            apiKey: "sk-deepseek-slot-2",
          });

          // Verify ZERO plaintext keys in SQLite!
          const allAccountRows = yield* sql`SELECT * FROM provider_accounts`;
          const allRouteRows = yield* sql`SELECT * FROM provider_account_routes`;
          const allQuotaRows = yield* sql`SELECT * FROM provider_account_quota`;
          const dbDump = JSON.stringify({ allAccountRows, allRouteRows, allQuotaRows });
          assert.notInclude(dbDump, "sk-deepseek-slot-1");
          assert.notInclude(dbDump, "sk-deepseek-slot-2");
          assert.isString(added1.account.secretRef);
          assert.isString(added2.account.secretRef);

          // 3. Refresh quota for both accounts independently.
          const refreshed = yield* service.refreshQuota({ instanceId });
          const q1 = refreshed.quotas.find((q) => q.accountId === "ds-slot-1");
          const q2 = refreshed.quotas.find((q) => q.accountId === "ds-slot-2");
          assert.deepStrictEqual(q1?.balances, [{ currency: "USD", amount: 25 }]);
          assert.deepStrictEqual(q2?.balances, [{ currency: "CNY", amount: 150 }]);

          // 4. Verify runtime resolver injects slot 1's key & scrubs legacy keys.
          const instanceConfig: ProviderInstanceConfigMap[ProviderInstanceId] = {
            driver: ProviderDriverKind.make("claudeAgent"),
            config: { gateway: "deepseek" },
          };
          const override1 = Option.getOrThrow(
            yield* resolver.resolveActiveOverride({ instanceId, instanceConfig }),
          );
          const applied1 = applyAccountOverrideToInstanceInputs({
            environment: [
              { name: "ANTHROPIC_AUTH_TOKEN", value: "old-legacy-key", sensitive: true },
            ],
            config: { gateway: "deepseek" },
            injection: override1.injection,
          });
          const tokenVar1 = applied1.environment.find((v) => v.name === "ANTHROPIC_AUTH_TOKEN");
          assert.strictEqual(tokenVar1?.value, "sk-deepseek-slot-1");

          // 5. Running thread pins its launch-time (accountId, credentialRevision).
          const thread1 = ThreadId.make("thread-running-1");
          const binding1 = Option.getOrThrow(
            yield* service.bindThreadExecution({ threadId: thread1, instanceId }),
          );
          assert.strictEqual(binding1.accountId, "ds-slot-1");
          assert.strictEqual(binding1.credentialRevision, 1);

          // 6. Switch active account to slot 2: triggers rebuild & updates next-turn injection,
          //    while preserving thread1's recorded launch binding!
          const switched = yield* service.switchAccount({
            instanceId,
            accountId: ProviderAccountId.make("ds-slot-2"),
          });
          assert.strictEqual(switched.previousAccountId, "ds-slot-1");
          assert.strictEqual(switched.activeAccount.id, "ds-slot-2");

          const rebuilt = yield* Ref.get(rebuiltRef);
          assert.include(rebuilt, instanceId);

          const override2 = Option.getOrThrow(
            yield* resolver.resolveActiveOverride({ instanceId, instanceConfig }),
          );
          const applied2 = applyAccountOverrideToInstanceInputs({
            environment: applied1.environment,
            config: { gateway: "deepseek" },
            injection: override2.injection,
          });
          const tokenVar2 = applied2.environment.find((v) => v.name === "ANTHROPIC_AUTH_TOKEN");
          assert.strictEqual(tokenVar2?.value, "sk-deepseek-slot-2");

          // Running thread1 still keeps its launch binding (ds-slot-1, rev 1); new thread2 gets ds-slot-2!
          const preservedBinding1 = Option.getOrThrow(
            yield* service.getThreadExecutionBinding(thread1),
          );
          assert.strictEqual(preservedBinding1.accountId, "ds-slot-1");
          const thread2 = ThreadId.make("thread-new-2");
          const binding2 = Option.getOrThrow(
            yield* service.bindThreadExecution({ threadId: thread2, instanceId }),
          );
          assert.strictEqual(binding2.accountId, "ds-slot-2");

          // 7. Rotating credentials bumps credentialRevision and invalidates stale quota snapshots!
          const rotated = yield* service.updateAccount({
            instanceId,
            accountId: ProviderAccountId.make("ds-slot-2"),
            apiKey: "sk-deepseek-slot-2-rotated",
          });
          assert.strictEqual(rotated.account?.credentialRevision, 2);
          const listedAfterRotate = yield* service.listAccounts({ instanceId });
          const slot2Entry = listedAfterRotate.instances[0]!.accounts.find(
            (item) => item.account.id === "ds-slot-2",
          );
          assert.isNull(slot2Entry?.quota);
        }).pipe(Effect.provide(makeIntegrationLayer({ rebuiltIds: rebuiltRef })));
      }),
  );

  it.effect(
    "rolls back a failed account deletion and resumes only committed, owned-slot cleanup",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const service = yield* ProviderAccountService.ProviderAccountService;
        const store = yield* ProviderAccountStore.ProviderAccountStore;
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const sql = yield* SqlClient.SqlClient;
        const accountId = ProviderAccountId.make("deletion-rollback");
        const token = '{"fixture":"disposable-credential"}';
        const added = yield* service.addAccount({
          instanceId: codex,
          accountId,
          label: "Fixture",
          authMethod: "token-snapshot",
          tokenSnapshotJson: token,
          activate: true,
        });
        const remove = service.removeAccount({ instanceId: codex, accountId });
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const native = path.join(added.account.profilePath!, "auth.json");
        yield* sql`CREATE TRIGGER fail_account_removal BEFORE UPDATE ON provider_account_routes BEGIN SELECT RAISE(ABORT,'synthetic delete failure'); END`;
        assert.isTrue(Exit.isFailure(yield* Effect.exit(remove)));
        assert.isTrue(Option.isSome(yield* store.getAccountById(accountId)));
        assert.strictEqual(
          (yield* service.listAccounts({ instanceId: codex })).instances[0]!.route.activeAccountId,
          accountId,
        );
        assert.isTrue(Option.isSome(yield* secrets.getEncrypted!(added.account.secretRef!)));
        assert.strictEqual(yield* fs.readFileString(native), token);
        assert.isEmpty(yield* store.pendingRemovals({ id: accountId }));
        yield* sql`DROP TRIGGER fail_account_removal`;
        // A temporarily unavailable sentinel must not delete the directory or let a new
        // account with this ID inherit it. Once restored, a fresh management read can finish.
        const sentinel = path.join(added.account.profilePath!, ".core-managed-account");
        const held = sentinel + ".fixture";
        yield* fs.rename(sentinel, held);
        yield* remove;
        assert.isTrue(Option.isNone(yield* store.getAccountById(accountId)));
        assert.lengthOf(yield* store.pendingRemovals({ id: accountId }), 1);
        const reuse = service.addAccount({
          instanceId: codex,
          accountId,
          label: "Reused",
          authMethod: "api-key",
          apiKey: "synthetic",
        });
        assert.isTrue(Exit.isFailure(yield* Effect.exit(reuse)));
        assert.strictEqual(yield* fs.readFileString(native), token);
        yield* fs.rename(held, sentinel);
        yield* service.listAccounts({ instanceId: codex });
        assert.isEmpty(yield* store.pendingRemovals({ id: accountId }));
        assert.isTrue(Option.isNone(yield* secrets.getEncrypted!(added.account.secretRef!)));
        assert.isFalse(yield* fs.exists(native));
        const readded = yield* reuse;
        assert.strictEqual(readded.account.id, accountId);
      }).pipe(Effect.provide(makeIntegrationLayer())),
  );

  it.effect("does not bind a paused account or recreate a deleted legacy route", () =>
    Effect.gen(function* () {
      const service = yield* setupFailover(["primary", "backup"]);
      const primary = ProviderAccountId.make("primary");
      const backup = ProviderAccountId.make("backup");
      const legacy = ProviderAccountId.make("default-codex");
      const board = service.listAccounts({ instanceId: codex });
      const bind = service.bindThreadExecution({ threadId, instanceId: codex });
      yield* service.updateAccount({ instanceId: codex, accountId: primary, paused: true });
      assert.isNull((yield* board).instances[0]!.route.activeAccountId);
      assert.isTrue(Exit.isFailure(yield* Effect.exit(bind)));
      yield* service.switchAccount({ instanceId: codex, accountId: backup });
      assert.strictEqual(Option.getOrThrow(yield* bind).accountId, backup);
      yield* service.updateAccount({ instanceId: codex, accountId: legacy, paused: true });
      const deleted = yield* service.removeAccount({ instanceId: codex, accountId: backup });
      assert.isNull(deleted.route.activeAccountId);
      assert.isTrue(Exit.isFailure(yield* Effect.exit(bind)));
      yield* service.removeAccount({ instanceId: codex, accountId: primary });
      yield* service.removeAccount({ instanceId: codex, accountId: legacy });
      assert.isEmpty((yield* board).instances[0]!.accounts);
      assert.isTrue(Exit.isFailure(yield* Effect.exit(bind)));
    }).pipe(Effect.provide(makeIntegrationLayer({}))),
  );

  it.effect(
    "serializes concurrent account switches without version races and blocks paused accounts unless unpaused",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const service = yield* ProviderAccountService.ProviderAccountService;
        const instanceId = ProviderInstanceId.make("codex");

        yield* service.addAccount({
          instanceId,
          accountId: ProviderAccountId.make("codex-1"),
          label: "Codex One",
          authMethod: "device-code",
          activate: true,
        });
        yield* service.addAccount({
          instanceId,
          accountId: ProviderAccountId.make("codex-2"),
          label: "Codex Two",
          authMethod: "device-code",
        });
        yield* service.addAccount({
          instanceId,
          accountId: ProviderAccountId.make("codex-3"),
          label: "Codex Three",
          authMethod: "device-code",
        });

        // Pause codex-3 -> switching without unpauseIfPaused must fail.
        yield* service.updateAccount({
          instanceId,
          accountId: ProviderAccountId.make("codex-3"),
          paused: true,
        });
        const pausedSwitch = yield* Effect.exit(
          service.switchAccount({
            instanceId,
            accountId: ProviderAccountId.make("codex-3"),
          }),
        );
        assert.isTrue(Exit.isFailure(pausedSwitch));

        // Fire 10 concurrent switches between codex-1 and codex-2.
        const before = (yield* service.listAccounts({ instanceId })).instances[0]!.route.version;
        const switchResults = yield* Effect.all(
          Array.from({ length: 10 }, (_, idx) =>
            service.switchAccount({
              instanceId,
              accountId: ProviderAccountId.make(idx % 2 === 0 ? "codex-2" : "codex-1"),
            }),
          ),
          { concurrency: "unbounded" },
        );

        // Every concurrent mutation got a strictly unique, monotonically increasing version!
        const versions = switchResults.map((r) => r.route.version).toSorted((a, b) => a - b);
        const expectedVersions = Array.from({ length: 10 }, (_, idx) => before + idx + 1);
        assert.deepStrictEqual(versions, expectedVersions);
      }).pipe(Effect.provide(makeIntegrationLayer())),
  );

  it.effect(
    "switches in ring order, skips paused, cooling and expired sign-ins, and persists a single decision",
    () =>
      Effect.gen(function* () {
        const service = yield* setupFailover([
          "before",
          "primary",
          "paused",
          "cooling",
          "expired",
          "after",
        ]);
        yield* service.updateAccount({
          instanceId: codex,
          accountId: ProviderAccountId.make("paused"),
          paused: true,
        });
        yield* service.refreshQuota({
          instanceId: codex,
          accountId: ProviderAccountId.make("cooling"),
        });
        yield* service.refreshQuota({
          instanceId: codex,
          accountId: ProviderAccountId.make("expired"),
        });
        const binding = Option.getOrThrow(
          yield* service.bindThreadExecution({ instanceId: codex, threadId }),
        );
        const retryAtMs = (yield* Clock.currentTimeMillis) + 60_000;
        const input = {
          threadId,
          runId: rootRunId,
          rootRunId,
          binding,
          reason: "rate-limited" as const,
          retryAtMs,
          safeToResume: true,
          hasNativeHistory: false,
        };
        const result = yield* service.failover(input);
        assert.strictEqual(result?.toAccountId, "after");
        assert.strictEqual(result?.cooldownUntilMs, retryAtMs);
        assert.strictEqual(result?.resumedMode, "automatic");
        assert.isUndefined(yield* service.failover(input));
        const activeBinding = Option.getOrThrow(
          yield* service.bindThreadExecution({ instanceId: codex, threadId }),
        );
        const secondRun = yield* service.failover({
          ...input,
          binding: activeBinding,
          runId: RunId.make("retry-run"),
        });
        assert.strictEqual(secondRun?.blockedBy, "turnLimit");
        const summary = (yield* service.listAccounts({ instanceId: codex })).instances[0];
        assert.strictEqual(summary?.route.activeAccountId, "after");
        assert.lengthOf(summary?.recentFailovers ?? [], 2);
        yield* service.updateAccount({
          instanceId: codex,
          accountId: binding.accountId,
          clearCooldown: true,
        });
        const cleared = (yield* service.listAccounts({
          instanceId: codex,
        })).instances[0]?.accounts.find((item) => item.account.id === binding.accountId);
        assert.isNull(cleared?.account.cooldownUntilMs);
        assert.isNull(cleared?.quota);
      }).pipe(
        Effect.provide(
          makeIntegrationLayer({
            hooks: {
              probeCodex: ({ account }) =>
                Effect.succeed(
                  account.id === "expired"
                    ? { unauthorized: true }
                    : account.id === "cooling"
                      ? { rateLimited: true }
                      : { rateLimits: fakeLimits },
                ),
            },
          }),
        ),
      ),
  );

  it.effect(
    "leaves a pending manual mutation ahead of an automatic switch waiting for verification",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          const service = yield* setupFailover(["primary", "backup", "manual"]);
          const binding = Option.getOrThrow(
            yield* service.bindThreadExecution({ instanceId: codex, threadId }),
          );
          const automatic = yield* service
            .failover({
              threadId,
              binding,
              runId: rootRunId,
              rootRunId,
              reason: "quota-exhausted",
              safeToResume: true,
              hasNativeHistory: false,
            })
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* Deferred.await(entered);
          const person = yield* service
            .switchAccount({
              instanceId: codex,
              accountId: ProviderAccountId.make("manual"),
            })
            .pipe(Effect.forkChild({ startImmediately: true }));
          assert.strictEqual((yield* Fiber.join(automatic))?.blockedBy, "manualPriority");
          assert.strictEqual((yield* Fiber.join(person)).route.activeAccountId, "manual");
        }).pipe(
          Effect.provide(
            makeIntegrationLayer({
              hooks: {
                probeCodex: () =>
                  Deferred.succeed(entered, undefined).pipe(
                    Effect.andThen(Effect.never),
                    Effect.as({ rateLimits: fakeLimits }),
                  ),
              },
            }),
          ),
        );
      }),
  );

  it.effect(
    "records explicit waiting reasons and uses checkpoint mode when replay has side effects",
    () =>
      Effect.gen(function* () {
        const service = yield* setupFailover(["primary", "backup"], 2);
        const backup = ProviderAccountId.make("backup");
        yield* service.removeAccount({
          instanceId: codex,
          accountId: ProviderAccountId.make("default-codex"),
        });
        yield* service.updateAccount({ instanceId: codex, accountId: backup, paused: true });
        const bound = service.bindThreadExecution({ instanceId: codex, threadId });
        const failure = {
          threadId,
          runId: rootRunId,
          rootRunId,
          binding: Option.getOrThrow(yield* bound),
          reason: "quota-exhausted" as const,
          hasNativeHistory: false,
          safeToResume: false,
        };
        assert.strictEqual((yield* service.failover(failure))?.blockedBy, "allPaused");
        yield* service.updateAccount({ instanceId: codex, accountId: backup, paused: false });
        const second = {
          ...failure,
          binding: Option.getOrThrow(yield* bound),
          runId: RunId.make("second-run"),
        };
        assert.strictEqual(
          (yield* service.failover({ ...second, hasNativeHistory: true }))?.blockedBy,
          "historyCannotMove",
        );
        const switched = yield* service.failover({ ...second, runId: RunId.make("third-run") });
        assert.strictEqual(switched?.resumedMode, "checkpoint");
        assert.strictEqual(switched?.toAccountId, backup);
      }).pipe(
        Effect.provide(
          makeIntegrationLayer({
            hooks: {
              probeCodex: () => Effect.succeed({ rateLimits: fakeLimits }),
            },
          }),
        ),
      ),
  );

  it.effect("makes a single refresh attempt for concurrent 401 reports", () =>
    Effect.gen(function* () {
      const refreshCount = yield* Ref.make(0);
      yield* Effect.gen(function* () {
        const service = yield* setupFailover(["primary", "backup"]);
        const binding = Option.getOrThrow(
          yield* service.bindThreadExecution({ instanceId: codex, threadId }),
        );
        const input = {
          threadId,
          binding,
          runId: rootRunId,
          rootRunId,
          reason: "stale-token" as const,
          safeToResume: true,
          hasNativeHistory: false,
        };
        const events = yield* Effect.all([service.failover(input), service.failover(input)], {
          concurrency: 2,
        });
        assert.strictEqual(yield* Ref.get(refreshCount), 1);
        assert.strictEqual(events.filter((event) => event?.toAccountId === "backup").length, 1);
        const summary = (yield* service.listAccounts({ instanceId: codex })).instances[0];
        const failed = summary?.accounts.find((item) => item.account.id === binding.accountId);
        assert.strictEqual(failed?.quota?.state, "stale-token");
        assert.isNull(failed?.account.cooldownUntilMs);
      }).pipe(
        Effect.provide(
          makeIntegrationLayer({
            hooks: {
              probeCodex: ({ refreshToken }) =>
                refreshToken
                  ? Ref.update(refreshCount, (count) => count + 1).pipe(
                      Effect.as({ unauthorized: true }),
                    )
                  : Effect.succeed({ rateLimits: fakeLimits }),
            },
          }),
        ),
      );
    }),
  );

  it.effect("reuses a successful account refresh across failures from older sessions", () =>
    Effect.gen(function* () {
      const refreshCount = yield* Ref.make(0);
      yield* Effect.gen(function* () {
        const service = yield* setupFailover(["primary", "backup"]);
        const binding = Option.getOrThrow(
          yield* service.bindThreadExecution({ instanceId: codex, threadId }),
        );
        const input = {
          threadId,
          binding,
          runId: rootRunId,
          rootRunId,
          reason: "stale-token" as const,
          safeToResume: true,
          hasNativeHistory: false,
        };
        const first = yield* service.failover(input);
        const second = yield* service.failover({
          ...input,
          threadId: ThreadId.make("other-thread"),
          runId: RunId.make("other-run"),
        });
        assert.strictEqual(first?.resumedMode, "refreshed");
        assert.strictEqual(second?.resumedMode, "refreshed");
        assert.strictEqual(yield* Ref.get(refreshCount), 1);
        const active = (yield* service.listAccounts({ instanceId: codex })).instances[0];
        assert.strictEqual(active?.route.activeAccountId, "primary");
        assert.strictEqual(
          active?.accounts.find((item) => item.isActive)?.quota?.source,
          "credential-refresh",
        );
      }).pipe(
        Effect.provide(
          makeIntegrationLayer({
            hooks: {
              probeCodex: ({ refreshToken }) =>
                refreshToken
                  ? Ref.update(refreshCount, (count) => count + 1).pipe(
                      Effect.as({ verified: true, rateLimits: fakeLimits }),
                    )
                  : Effect.succeed({ rateLimits: fakeLimits }),
            },
          }),
        ),
      );
    }),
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

it.effect(
  "keeps managed ChatGPT login exclusive and refuses a saved CLI route before a turn opens",
  () =>
    Effect.gen(function* () {
      yield* runMigrations();
      const service = yield* ProviderAccountService.ProviderAccountService;
      const resolver = yield* ProviderAccountRuntimeResolver;
      const store = yield* ProviderAccountStore.ProviderAccountStore;
      const environmentId = EnvironmentId.make("env-integration-1");
      const driverKind = ProviderDriverKind.make("codex");
      const config = { driver: driverKind, config: { setupMode: "managed" } };
      const read = resolver.resolveActiveOverride({ instanceId: codex, instanceConfig: config });
      const bind = service.bindThreadExecution({ threadId, instanceId: codex });
      assert.isEmpty((yield* service.listAccounts({ instanceId: codex })).instances);
      assert.isTrue(Option.isNone(yield* store.getRoute(environmentId, codex)));
      assert.isTrue(Option.isNone(yield* read));
      assert.isTrue(Option.isNone(yield* bind));
      const add = yield* Effect.flip(
        service.addAccount({
          instanceId: codex,
          label: "Not a native login",
          authMethod: "api-key",
          apiKey: "fixture-only",
        }),
      );
      assert.strictEqual(add.code, "unsupported-operation");
      // An unmodified placeholder from an older version remains a pass-through.
      const seeded = yield* ProviderAccountStore.makeInitialMigratedAccount({
        environmentId,
        driverKind,
        instanceId: codex,
        providerKind: "codex",
        label: "Original login",
        authMethod: "cli-managed",
      });
      yield* store.upsertAccount(seeded.account);
      yield* store.upsertRoute(seeded.route);
      assert.isTrue(Option.isNone(yield* read));
      assert.isTrue(Option.isNone(yield* bind));
      const selected = {
        ...seeded.account,
        id: ProviderAccountId.make("other-profile"),
        isDefaultMigrated: false,
      };
      yield* store.upsertAccount(selected);
      yield* store.upsertRoute({
        ...seeded.route,
        activeAccountId: selected.id,
        orderAccountIds: [selected.id],
      });
      assert.strictEqual((yield* Effect.flip(read)).code, "unsupported-operation");
      assert.strictEqual((yield* Effect.flip(bind)).code, "unsupported-operation");
      yield* store.upsertRoute({ ...seeded.route, activeAccountId: null });
      assert.strictEqual((yield* Effect.flip(read)).code, "unsupported-operation");
      assert.strictEqual((yield* Effect.flip(bind)).code, "unsupported-operation");
    }).pipe(
      Effect.provide(
        makeIntegrationLayer({
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            providerInstances: {
              [codex]: {
                driver: ProviderDriverKind.make("codex"),
                displayName: "Managed ChatGPT",
                config: { setupMode: "managed" },
              },
            },
          },
        }),
      ),
    ),
);

it.effect("recovers a failed add before reusing its ID without adopting its native login", () =>
  Effect.gen(function* () {
    yield* runMigrations();
    const service = yield* ProviderAccountService.ProviderAccountService;
    const store = yield* ProviderAccountStore.ProviderAccountStore;
    const sql = yield* SqlClient.SqlClient;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const before = (yield* service.listAccounts({ instanceId: codex })).instances[0]!.route;
    const id = ProviderAccountId.make("failed-add-reused");
    yield* sql`CREATE TRIGGER block_add_route BEFORE UPDATE ON provider_account_routes BEGIN SELECT RAISE(ABORT, 'synthetic add failure'); END`;
    const failed = yield* Effect.exit(
      service.addAccount({
        instanceId: codex,
        accountId: id,
        label: "Aborted add",
        authMethod: "token-snapshot",
        tokenSnapshotJson: '{"fixture":"not-the-new-account"}',
        activate: true,
      }),
    );
    assert.isTrue(Exit.isFailure(failed));
    assert.isTrue(Option.isNone(yield* store.getAccountById(id)));
    const route = Option.getOrThrow(yield* store.getRoute(before.environmentId, codex));
    assert.deepEqual(route, before);
    const pending = yield* store.pendingRemovals({ id });
    assert.lengthOf(pending, 1);
    const native = path.join(pending[0]!.slotPath!, "auth.json");
    assert.strictEqual(yield* fs.readFileString(native), '{"fixture":"not-the-new-account"}');
    const ref = makeProviderAccountSecretRef(ProviderDriverKind.make("codex"), id, 1);
    assert.isTrue(Option.isSome(yield* secrets.getEncrypted!(ref)));
    yield* sql`DROP TRIGGER block_add_route`;
    const fresh = yield* service.addAccount({
      instanceId: codex,
      accountId: id,
      label: "Fresh account",
      authMethod: "device-code",
    });
    assert.isTrue(Option.isNone(yield* secrets.getEncrypted!(ref)));
    assert.isEmpty(yield* store.pendingRemovals({ id }));
    assert.isFalse(yield* fs.exists(path.join(fresh.account.profilePath!, "auth.json")));
    assert.strictEqual(fresh.account.status, "needs-reauth");
  }).pipe(Effect.provide(makeIntegrationLayer())),
);
