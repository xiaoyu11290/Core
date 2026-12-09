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
  ThreadId,
  WS_METHODS,
  WsRpcGroup,
  type ProviderInstanceConfigMap,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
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

  return serviceLayer.pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
}

describe("ProviderAccountService integration", () => {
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
    "supports Phase 2 failover hooks: manual vs auto, cooldowns, transient errors, and idempotency keys",
    () =>
      Effect.gen(function* () {
        yield* runMigrations();
        const service = yield* ProviderAccountService.ProviderAccountService;
        const instanceId = ProviderInstanceId.make("codex");

        yield* service.addAccount({
          instanceId,
          accountId: ProviderAccountId.make("codex-primary"),
          label: "Primary",
          authMethod: "device-code",
          tokenSnapshotJson: '{"tokens":{"access_token":"mock-primary"}}',
          activate: true,
        });
        yield* service.addAccount({
          instanceId,
          accountId: ProviderAccountId.make("codex-backup-1"),
          label: "Backup 1",
          authMethod: "device-code",
          tokenSnapshotJson: '{"tokens":{"access_token":"mock-backup-1"}}',
        });
        yield* service.addAccount({
          instanceId,
          accountId: ProviderAccountId.make("codex-backup-2"),
          label: "Backup 2",
          authMethod: "device-code",
          tokenSnapshotJson: '{"tokens":{"access_token":"mock-backup-2"}}',
        });

        yield* service.updateAccount({
          instanceId,
          orderAccountIds: [
            ProviderAccountId.make("codex-primary"),
            ProviderAccountId.make("codex-backup-1"),
            ProviderAccountId.make("codex-backup-2"),
          ],
        });

        // Default policy is manual -> never auto-switches.
        const nowMs = yield* Clock.currentTimeMillis;
        const manualDecision = yield* service.recordAccountFailureAndPlanFailover({
          instanceId,
          accountId: ProviderAccountId.make("codex-primary"),
          trigger: "rate-limited",
          retryAtMs: nowMs + 60_000,
        });
        assert.strictEqual(manualDecision.action, "stay-manual");

        // Enable auto failover and pause backup-1 -> should skip backup-1 and choose backup-2!
        yield* service.updateAccount({
          instanceId,
          accountId: ProviderAccountId.make("codex-backup-1"),
          paused: true,
          failoverPolicy: {
            mode: "auto",
            cooldownMs: 300_000,
            maxFailoversPerTurn: 2,
            respectOrganizationPolicy: true,
            treatUnknownQuotaAsExhausted: false,
          },
        });

        // Transient network error or unknown quota must NOT trigger failover!
        const transientDecision = yield* service.recordAccountFailureAndPlanFailover({
          instanceId,
          accountId: ProviderAccountId.make("codex-primary"),
          trigger: "transient-error",
        });
        assert.strictEqual(transientDecision.action, "wait");

        const unknownDecision = yield* service.recordAccountFailureAndPlanFailover({
          instanceId,
          accountId: ProviderAccountId.make("codex-primary"),
          trigger: "unknown-quota",
        });
        assert.strictEqual(unknownDecision.action, "wait");

        // Rate-limit triggers switch to backup-2 with deterministic idempotencyKey.
        const switchDecision = yield* service.recordAccountFailureAndPlanFailover({
          instanceId,
          accountId: ProviderAccountId.make("codex-primary"),
          trigger: "rate-limited",
          retryAtMs: nowMs + 120_000,
        });
        assert.strictEqual(switchDecision.action, "switch");
        if (switchDecision.action === "switch") {
          assert.strictEqual(switchDecision.targetAccountId, "codex-backup-2");
          assert.include(
            switchDecision.idempotencyKey,
            "failover:codex:codex-primary:codex-backup-2",
          );
        }

        // Organization policy override blocks auto failover cleanly.
        const orgBlocked = yield* service.recordAccountFailureAndPlanFailover({
          instanceId,
          accountId: ProviderAccountId.make("codex-primary"),
          trigger: "rate-limited",
          organizationAllowsFailover: false,
        });
        assert.strictEqual(orgBlocked.action, "stay-manual");
      }).pipe(Effect.provide(makeIntegrationLayer())),
  );

  it("registers all 7 provider.accounts.* RPC schemas and authorization scopes cleanly", () => {
    const methods = [
      WS_METHODS.providerAccountsList,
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
