import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  AuthProvidersManageScope,
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  WS_METHODS,
  WsRpcGroup,
  type ProviderInstanceConfigMap,
  type ProviderAccountsSignInSession,
  type ServerSettings,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as RpcAuthorization from "../../auth/RpcAuthorization.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import * as ServerSettingsService from "../../serverSettings.ts";
import { codexRateLimitsToLimits } from "../codexUsageLimits.ts";
import * as ProviderRegistryMock from "../testUtils/providerRegistryMock.ts";
import * as ProviderInstanceRegistryMutator from "../ProviderInstanceRegistryMutator.ts";
import {
  applyAccountOverrideToInstanceInputs,
  layer as layerRuntimeResolver,
  ProviderAccountRuntimeResolver,
} from "./ProviderAccountRuntimeResolver.ts";
import { ProviderAccountProbeHooks } from "./ProviderAccountAdapters.ts";
import { classifyAccountFailure, exhaustedWindow } from "./ProviderAccountFailover.ts";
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
  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "captures the isolated browser URL, validates callbacks before saving, and cancels cleanly",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "core-mock-codex-" });
        const fixture = path.join(directory, "mock-codex");
        const script = path.join(directory, "mock-codex.cjs");
        yield* fs.writeFileString(
          fixture,
          "#!/bin/sh\nexec " +
            JSON.stringify(process.execPath) +
            " " +
            JSON.stringify(script) +
            ' "$@"\n',
        );
        yield* fs.chmod(fixture, 0o700);
        yield* fs.writeFileString(
          script,
          [
            'const http = require("node:http");',
            'const {execFileSync} = require("node:child_process");',
            'const {writeFileSync} = require("node:fs");',
            'const {join} = require("node:path");',
            "const server = http.createServer((req,res) => {",
            '  const url = new URL(req.url, "http://127.0.0.1");',
            '  if(url.searchParams.get("code") !== "mock-code") { res.writeHead(400); res.end(); return; }',
            '  writeFileSync(join(process.env.CODEX_HOME, "auth.json"), "{}");',
            '  res.end("ok", () => server.close());',
            "});",
            'server.listen(0, "127.0.0.1", () => {',
            '  const redirect = "http://127.0.0.1:" + server.address().port + "/auth/callback";',
            '  const url = "https://auth.openai.com/oauth/authorize?state=mock-state&redirect_uri=" + encodeURIComponent(redirect);',
            '  process.stdout.write("http://example.test/authorize\\n");',
            "  execFileSync(process.env.BROWSER, [url]);",
            "});",
          ].join("\n"),
        );

        const testLayer = makeIntegrationLayer({
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            providerInstances: {
              [codex]: {
                driver: ProviderDriverKind.make("codex"),
                config: { binaryPath: fixture },
              },
              [ProviderInstanceId.make("deepseek-gw")]: {
                driver: ProviderDriverKind.make("claudeAgent"),
                config: { gateway: "deepseek" },
              },
            },
          },
          hooks: { probeCodex: () => Effect.succeed({ verified: true, rateLimits: fakeLimits }) },
        });
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const accounts = yield* ProviderAccountService.ProviderAccountService;
          const owner = "qa";
          const signedIn = yield* accounts.beginSignIn(
            { instanceId: codex, label: "QA OAuth" },
            owner,
          );
          const request = { sessionId: signedIn.sessionId };
          const waitFor = (status: ProviderAccountsSignInSession["status"], session = request) =>
            accounts.getSignInSession(session, owner).pipe(
              Effect.repeat({
                // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- The real mock CLI emits a URL asynchronously across a process boundary, observed via the polling RPC.
                schedule: Schedule.spaced("50 millis"),
                until: (value) => value.status === status || value.status === "failed",
              }),
              Effect.timeout("5 seconds"),
              Effect.tap((value) =>
                Effect.sync(() => assert.strictEqual(value.status, status, value.error)),
              ),
            );
          const waiting = yield* waitFor("awaiting_browser");
          assert.isTrue(waiting.authUrl?.startsWith("https://auth.openai.com/"));
          assert.isTrue(
            Exit.isFailure(
              yield* Effect.exit(accounts.getSignInSession(request, "another-client")),
            ),
          );
          assert.isFalse(
            (yield* accounts.listAccounts({ instanceId: codex })).instances[0]!.accounts.some(
              (row) => row.account.label === "QA OAuth",
            ),
          );
          const redirect = new URL(waiting.authUrl!).searchParams.get("redirect_uri")!;
          assert.isTrue(
            Exit.isFailure(
              yield* Effect.exit(
                accounts.submitSignInCode(
                  { ...request, code: redirect + "?code=mock-code&state=wrong" },
                  owner,
                ),
              ),
            ),
          );
          yield* accounts.submitSignInCode(
            { ...request, code: redirect + "?code=mock-code&state=mock-state" },
            owner,
          );
          const completed = yield* waitFor("completed");
          assert.strictEqual(completed.account?.label, "QA OAuth");
          assert.isTrue(
            (yield* accounts.listAccounts({ instanceId: codex })).instances[0]!.accounts.some(
              (row) => row.account.id === completed.account?.id,
            ),
          );

          const second = yield* accounts.beginSignIn(
            { instanceId: codex, label: "Cancelled" },
            owner,
          );
          const cancelRequest = { sessionId: second.sessionId };
          const secondWaiting = yield* waitFor("awaiting_browser", cancelRequest);
          const secondRedirect = new URL(secondWaiting.authUrl!).searchParams.get("redirect_uri")!;
          const active = yield* accounts.listAccounts({ instanceId: codex });
          assert.strictEqual(active.instances[0]!.accounts.length, 2);
          const secondCancelled = yield* accounts.cancelSignIn(cancelRequest, owner);
          assert.strictEqual(secondCancelled.status, "cancelled");
          assert.isDefined(secondRedirect);
          const folders = yield* fs.readDirectory(path.dirname(completed.account!.profilePath!));
          assert.deepEqual(folders, [completed.account!.id]);
          const stored = yield* accounts.listAccounts({ instanceId: codex });
          assert.strictEqual(stored.instances[0]!.accounts.length, 2);

          const keySession = yield* accounts.beginSignIn(
            {
              instanceId: ProviderInstanceId.make("deepseek-gw"),
              label: "QA Key",
            },
            owner,
          );
          const keyRequest = { sessionId: keySession.sessionId };
          yield* waitFor("awaiting_code", keyRequest);
          yield* accounts.submitSignInCode({ ...keyRequest, code: "sk-deepseek-slot-1" }, owner);
          const keyResult = yield* waitFor("completed", keyRequest);
          assert.strictEqual(keyResult.account?.label, "QA Key");
          assert.isString(keyResult.account?.secretRef);
          assert.notInclude(JSON.stringify(keyResult), "sk-deepseek-slot-1");
        }).pipe(Effect.provide(testLayer));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  // Stub the CLI and provider at their normal boundaries: each sign-in writes synthetic
  // credentials into its own managed CODEX_HOME. No host account or network is used.
  it.live.each(
    HostProcess.Platform.defaultValue() === "win32"
      ? []
      : ([
          "targeted recovery",
          "ordinary sign-in recovery",
          "different identity on targeted recovery",
          "unverified identity on targeted recovery",
          "rejected credential on targeted recovery",
          "different workspace on ordinary sign-in",
        ] as const),
  )("keeps managed Codex account identity stable: %s", (scenario) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "core-reauth-test-" });
      const fixture = path.join(directory, "mock-codex");
      const nextCredential = path.join(directory, "next-login.json");
      yield* fs.writeFileString(
        fixture,
        `#!/bin/sh\nexec /bin/cp ${JSON.stringify(nextCredential)} "$CODEX_HOME/auth.json"\n`,
      );
      yield* fs.chmod(fixture, 0o700);
      const valid = yield* Ref.make(true);
      const tokens: Readonly<Record<string, string>> = {
        "fixture-original": "person-1-in-workspace-1",
        "fixture-renewed": "person-1-in-workspace-1",
        "fixture-different-person": "person-2-in-workspace-1",
        "fixture-different-workspace": "person-1-in-workspace-2",
      };
      const layer = makeIntegrationLayer({
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          providerInstances: {
            [codex]: {
              driver: ProviderDriverKind.make("codex"),
              config: { binaryPath: fixture },
            },
          },
        },
        hooks: {
          verifyCodexIdentityToken: (token) => Effect.succeed(tokens[token]),
          probeCodex: () =>
            Ref.get(valid).pipe(
              Effect.map((ok) =>
                ok
                  ? { verified: true, email: "fixture@example.test", rateLimits: fakeLimits }
                  : { unauthorized: true },
              ),
            ),
        },
      });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const service = yield* ProviderAccountService.ProviderAccountService;
        const owner = "fixture-client";
        const signIn = (token: string, input: Parameters<typeof service.beginSignIn>[0]) =>
          Effect.gen(function* () {
            yield* fs.writeFileString(
              nextCredential,
              JSON.stringify({ tokens: { id_token: token } }),
            );
            const { sessionId } = yield* service.beginSignIn(input, owner);
            return yield* service.getSignInSession({ sessionId }, owner).pipe(
              Effect.repeat({
                // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- The isolated fixture CLI runs in another process, just like the real sign-in RPC.
                schedule: Schedule.spaced("25 millis"),
                until: (s) => s.status === "completed" || s.status === "failed",
              }),
              Effect.timeout("5 seconds"),
            );
          });
        const first = yield* signIn("fixture-original", {
          instanceId: codex,
          label: "My work account",
        });
        assert.strictEqual(first.status, "completed", first.error);
        const old = first.account!;
        const authPath = path.join(old.profilePath!, "auth.json");
        const originalAuth = yield* fs.readFileString(authPath);
        yield* Ref.set(valid, false);
        yield* service.refreshQuota({ instanceId: codex, accountId: old.id });
        const before = (yield* service.listAccounts({ instanceId: codex })).instances[0]!;
        assert.strictEqual(
          before.accounts.find((row) => row.account.id === old.id)?.quota?.state,
          "stale-token",
        );
        yield* Ref.set(valid, scenario !== "rejected credential on targeted recovery");

        const token =
          scenario === "different identity on targeted recovery"
            ? "fixture-different-person"
            : scenario === "unverified identity on targeted recovery"
              ? "fixture-unknown"
              : scenario === "different workspace on ordinary sign-in"
                ? "fixture-different-workspace"
                : "fixture-renewed";
        const untargeted =
          scenario === "ordinary sign-in recovery" ||
          scenario === "different workspace on ordinary sign-in";
        const result = yield* signIn(token, {
          instanceId: codex,
          ...(!untargeted ? { reconnectAccountId: old.id } : {}),
        });
        const after = (yield* service.listAccounts({ instanceId: codex })).instances[0]!;
        const row = after.accounts.find((entry) => entry.account.id === old.id)!;
        assert.strictEqual(after.route.activeAccountId, before.route.activeAccountId);
        assert.strictEqual(row.account.label, old.label);
        assert.strictEqual(row.account.createdAt, old.createdAt);
        if (scenario === "targeted recovery" || scenario === "ordinary sign-in recovery") {
          assert.strictEqual(result.status, "completed", result.error);
          assert.strictEqual(result.account?.id, old.id);
          assert.deepEqual(after.route.orderAccountIds, before.route.orderAccountIds);
          assert.lengthOf(after.accounts, before.accounts.length);
          assert.strictEqual(row.account.credentialRevision, old.credentialRevision + 1);
          assert.strictEqual(row.account.status, "active");
          assert.notStrictEqual(row.quota?.state, "stale-token");
          assert.strictEqual(
            JSON.parse(yield* fs.readFileString(path.join(row.account.profilePath!, "auth.json")))
              .tokens.id_token,
            token,
          );
        } else {
          if (scenario === "different workspace on ordinary sign-in") {
            assert.strictEqual(result.status, "completed", result.error);
            assert.notStrictEqual(result.account?.id, old.id);
            assert.lengthOf(after.accounts, before.accounts.length + 1);
          } else {
            assert.strictEqual(result.status, "failed");
            assert.deepEqual(after.route.orderAccountIds, before.route.orderAccountIds);
            assert.lengthOf(after.accounts, before.accounts.length);
          }
          assert.strictEqual(row.account.credentialRevision, old.credentialRevision);
          assert.strictEqual(row.account.status, "needs-reauth");
          assert.strictEqual(yield* fs.readFileString(authPath), originalAuth);
        }
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "keeps an expired managed Codex row on transient probe failure and clears stale quota after a successful validation",
    () =>
      Effect.gen(function* () {
        const probe = yield* Ref.make<"expired" | "unavailable" | "verified">("expired");
        const layer = makeIntegrationLayer({
          hooks: {
            probeCodex: () =>
              Ref.get(probe).pipe(
                Effect.map((state) =>
                  state === "expired"
                    ? { unauthorized: true }
                    : state === "unavailable"
                      ? { errorMessage: "Fixture temporarily offline" }
                      : { verified: true, rateLimits: fakeLimits },
                ),
              ),
          },
        });
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const service = yield* ProviderAccountService.ProviderAccountService;
          const { account } = yield* service.addAccount({
            instanceId: codex,
            label: "My existing account",
            authMethod: "oauth",
          });
          const target = { instanceId: codex, accountId: account.id };
          const expired = yield* service.refreshQuota(target);
          assert.strictEqual(expired.quotas[0]?.state, "stale-token");

          yield* Ref.set(probe, "unavailable");
          const unknown = yield* service.validateAccount(target);
          assert.isFalse(unknown.valid);
          assert.strictEqual(unknown.account.status, "needs-reauth");

          yield* Ref.set(probe, "verified");
          const recovered = yield* service.validateAccount(target);
          assert.isTrue(recovered.valid);
          assert.strictEqual(recovered.account.id, account.id);
          const rows = (yield* service.listAccounts({ instanceId: codex })).instances[0]!.accounts;
          const restored = rows.find((row) => row.account.id === account.id)!;
          assert.strictEqual(restored.account.status, "active");
          assert.strictEqual(restored.quota?.windows[0]?.usedPercent, 20);
          assert.strictEqual(restored.account.credentialRevision, account.credentialRevision);
        }).pipe(Effect.provide(layer));
      }),
  );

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
    "repairs stale Harness validation and stores the correct balance for each login",
    () => {
      const instanceId = ProviderInstanceId.make("harness");
      const driver = ProviderDriverKind.make("acpRegistry");
      const config = { source: "local", commandPath: "dsh", commandArgs: ["--profile", "acp"] };
      return Effect.gen(function* () {
        yield* runMigrations();
        const service = yield* ProviderAccountService.ProviderAccountService;
        const sql = yield* SqlClient.SqlClient;
        const first = (yield* service.listAccounts({ instanceId })).instances[0]!.accounts[0]!
          .account;
        yield* sql`UPDATE provider_accounts SET status='needs-reauth' WHERE id=${first.id}`;
        yield* sql`INSERT INTO provider_account_quota(account_id,credential_revision,state,checked_at,source,error_message)
        VALUES(${first.id},${first.credentialRevision},'usage-unavailable','2026-12-09T09:00:00.000Z','deepseek-harness','legacy error')`;
        yield* service.validateAccount({ instanceId, accountId: first.id });
        const repaired = (yield* service.listAccounts({ instanceId })).instances[0]!.accounts[0]!;
        assert.strictEqual(repaired.account.status, "active");
        assert.strictEqual(repaired.quota?.errorMessage, null);
        assert.deepStrictEqual(repaired.quota?.balances, [{ currency: "CNY", amount: 9.29 }]);
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped();
        yield* fs.writeFileString(
          (yield* Path.Path).join(profile, ".credentials.yaml"),
          "version: 1",
        );
        const added = yield* service.addAccount({
          instanceId,
          label: "Other",
          authMethod: "profile-dir",
          sourceProfilePath: profile,
        });
        const list = (yield* service.listAccounts({ instanceId })).instances[0]!;
        assert.strictEqual(list.route.activeAccountId, first.id);
        assert.deepStrictEqual(
          list.accounts.find((e) => e.account.id === added.account.id)?.quota?.balances,
          [{ currency: "CNY", amount: 3 }],
        );
      }).pipe(
        Effect.provide(
          makeIntegrationLayer({
            settings: {
              ...DEFAULT_SERVER_SETTINGS,
              providerInstances: { [instanceId]: { driver, config } },
            },
            hooks: {
              probeDeepSeekHarness: ({ env }) =>
                Effect.succeed({
                  balances: [{ currency: "CNY", amount: env.DSH_HOME ? 3 : 9.29 }],
                }),
            },
          }),
        ),
      );
    },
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
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM provider_account_routes WHERE provider_instance_id = ${codex}`;
      assert.isNull((yield* board).instances[0]!.route.activeAccountId);
      assert.isTrue(Exit.isFailure(yield* Effect.exit(bind)));
      yield* service.switchAccount({ instanceId: codex, accountId: primary });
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

  it.effect("saves a same-revision 429 runtime snapshot without starting a second CLI", () =>
    Effect.gen(function* () {
      let probes = 0;
      const checkedAt = "1970-01-01T00:00:30.000Z";
      const usageLimits = codexRateLimitsToLimits({
        checkedAt,
        snapshot: {
          primary: { usedPercent: 100, resetsAt: 7200, windowDurationMins: 300 },
          secondary: { usedPercent: 21, resetsAt: 604800, windowDurationMins: 10080 },
        },
      });
      yield* Effect.gen(function* () {
        const service = yield* setupFailover(["primary"]);
        const binding = Option.getOrThrow(
          yield* service.bindThreadExecution({ instanceId: codex, threadId }),
        );
        yield* TestClock.adjust("1 minute");
        yield* service.failover({
          threadId,
          runId: rootRunId,
          rootRunId,
          binding,
          reason: "rate-limited",
          retryAtMs: 7200000,
          hasNativeHistory: true,
          safeToResume: false,
        });
        yield* TestClock.adjust("1 second");
        const row = (yield* service.listAccounts({
          instanceId: codex,
        })).instances[0]!.accounts.find((item) => item.isActive)!;
        assert.deepEqual(
          row.quota?.windows.map((w) => w.usedPercent),
          [100, 21],
        );
        assert.equal(row.quota?.source, "provider-runtime");
        assert.equal(row.quota?.checkedAt, checkedAt);
        assert.equal(probes, 0);
      }).pipe(
        Effect.provide(
          makeIntegrationLayer({
            hooks: {
              probeCodex: () =>
                Effect.sync(() => {
                  probes++;
                  return { verified: true };
                }),
            },
          }).pipe(
            Layer.provide(
              ProviderRegistryMock.layer([
                {
                  driver: ProviderDriverKind.make("codex"),
                  instanceId: codex,
                  enabled: true,
                  installed: true,
                  version: null,
                  status: "ready",
                  checkedAt,
                  auth: { status: "authenticated" },
                  models: [],
                  skills: [],
                  slashCommands: [],
                  accountBinding: {
                    accountId: ProviderAccountId.make("primary"),
                    credentialRevision: 1,
                  },
                  usageLimits,
                },
              ]),
            ),
          ),
        ),
      );
    }),
  );

  it.effect(
    "refreshes the launch account after a turn and coalesces expired reads without polling",
    () =>
      Effect.gen(function* () {
        let reads = 0;
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          const service = yield* setupFailover(["primary", "backup"]);
          const bind = service.bindThreadExecution({ instanceId: codex, threadId });
          const binding = Option.getOrThrow(yield* bind);
          const target = { instanceId: codex, accountId: binding.accountId };
          const rows = service
            .listAccounts({ instanceId: codex })
            .pipe(Effect.map((result) => result.instances[0]!.accounts));
          const change = service.changes.pipe(
            Stream.runHead,
            Effect.forkChild({ startImmediately: true }),
          );
          yield* service.refreshQuota(target);
          yield* TestClock.adjust("1 minute");
          yield* service.switchAccount({
            instanceId: codex,
            accountId: ProviderAccountId.make("backup"),
          });
          const updated = yield* change;
          yield* service.refreshAfterTurn(binding);
          yield* Fiber.join(updated);
          const accounts = yield* rows;
          const quota = accounts.find((item) => item.account.id === binding.accountId)?.quota;
          assert.deepStrictEqual(
            quota?.windows.map((w) => w.usedPercent),
            [47, 18],
          );
          assert.strictEqual(quota?.checkedAt, "1970-01-01T00:01:00.000Z");
          assert.isNull(accounts.find((item) => item.isActive)?.quota);
          yield* service.switchAccount(target);
          yield* TestClock.adjust("6 hours");
          assert.strictEqual(reads, 2);
          const calibrated = yield* change;
          yield* rows;
          yield* Deferred.await(started);
          yield* bind;
          yield* rows;
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(calibrated);
          const fresh = (yield* rows).find((item) => item.isActive)?.quota;
          assert.deepStrictEqual(
            fresh?.windows.map((w) => w.usedPercent),
            [3, 19],
          );
          assert.strictEqual(fresh?.resetAt, "1970-01-01T11:00:00.000Z");
          assert.strictEqual(reads, 3);
        }).pipe(
          Effect.provide(
            makeIntegrationLayer({
              hooks: {
                probeCodex: () =>
                  Effect.gen(function* () {
                    const index = ++reads;
                    if (index === 3) {
                      yield* Deferred.succeed(started, undefined);
                      yield* Deferred.await(release);
                    }
                    return {
                      verified: true,
                      rateLimits: {
                        primary: {
                          usedPercent: index === 1 ? 12 : index === 2 ? 47 : 3,
                          resetsAt: index < 3 ? 18000 : 39600,
                        },
                        secondary: { usedPercent: 16 + index, resetsAt: 604800 },
                      },
                    };
                  }),
              },
            }),
          ),
        );
      }),
  );

  it.effect(
    "keeps an explicit weekly block through a hung read and discards old credential results",
    () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const rotating = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let calls = 0;
        yield* Effect.gen(function* () {
          const service = yield* setupFailover(["primary"]);
          const binding = Option.getOrThrow(
            yield* service.bindThreadExecution({ instanceId: codex, threadId }),
          );
          const target = { instanceId: codex, accountId: binding.accountId };
          const row = service
            .listAccounts({ instanceId: codex })
            .pipe(Effect.map((r) => r.instances[0]!.accounts.find((a) => a.isActive)!));
          yield* service.failover({
            threadId,
            runId: rootRunId,
            rootRunId,
            binding,
            reason: "rate-limited",
            exhaustedWindow: "weekly",
            retryAtMs: 604800000,
            hasNativeHistory: false,
            safeToResume: false,
          });
          yield* Deferred.await(started);
          const waiting = yield* service
            .validateAccount(target)
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* TestClock.adjust("15 seconds");
          assert.isFalse((yield* Fiber.join(waiting)).valid);
          const limited = (yield* row).quota!;
          assert.deepStrictEqual(
            limited.windows.map((w) => [w.kind, w.usedPercent]),
            [["weekly", 100]],
          );
          assert.strictEqual(limited.state, "rate-limited");
          assert.strictEqual(limited.errorMessage, "Quota check timed out.");
          const again = yield* service.refreshQuota(target);
          assert.strictEqual(again.quotas[0]?.retryAtMs, 604800000);
          assert.strictEqual(again.quotas[0]?.windows[0]?.usedPercent, 23);
          const old = yield* service.refreshQuota(target).pipe(Effect.exit, Effect.forkChild);
          yield* Deferred.await(rotating);
          yield* service.updateAccount({ ...target, tokenSnapshotJson: '{"fixture":"rotated"}' });
          yield* Deferred.succeed(release, undefined);
          assert.isTrue(Exit.isFailure(yield* Fiber.join(old)));
          assert.isNull((yield* row).quota);
        }).pipe(
          Effect.provide(
            makeIntegrationLayer({
              hooks: {
                probeCodex: () =>
                  Effect.gen(function* () {
                    calls++;
                    if (calls === 1)
                      return yield* Deferred.succeed(started, undefined).pipe(
                        Effect.andThen(Effect.never),
                      );
                    if (calls === 3) {
                      yield* Deferred.succeed(rotating, undefined);
                      yield* Deferred.await(release);
                    }
                    return {
                      verified: true,
                      rateLimits: {
                        primary: { usedPercent: 23, resetsAt: 18000 },
                        secondary: { usedPercent: 100, resetsAt: 604800 },
                      },
                    };
                  }),
              },
            }),
          ),
        );
      }),
  );

  it.effect("records exhaustion even when failover cannot move and validates during cooldown", () =>
    Effect.gen(function* () {
      let used = 10;
      let probes = 0;
      yield* Effect.gen(function* () {
        const service = yield* setupFailover(["primary"]);
        const binding = Option.getOrThrow(
          yield* service.bindThreadExecution({ instanceId: codex, threadId }),
        );
        const target = { instanceId: codex, accountId: binding.accountId };
        const row = service
          .listAccounts({ instanceId: codex })
          .pipe(
            Effect.map((result) => result.instances[0]!.accounts.find((item) => item.isActive)!),
          );
        yield* service.refreshQuota(target);
        const old = (yield* row).quota!;
        yield* TestClock.adjust("1 minute");
        used = 100;
        yield* service.failover({
          threadId,
          runId: rootRunId,
          rootRunId,
          binding,
          reason: "quota-exhausted",
          retryAtMs: 7200000,
          hasNativeHistory: true,
          safeToResume: false,
        });
        const failed = yield* row;
        assert.strictEqual(failed.quota?.state, "rate-limited");
        assert.strictEqual(failed.quota?.windows[0]?.usedPercent, 100);
        assert.notStrictEqual(failed.quota?.checkedAt, old.checkedAt);
        yield* TestClock.adjust("1 minute");
        const before = probes;
        const [validation, refreshed] = yield* Effect.all(
          [service.validateAccount(target), service.refreshQuota(target)],
          { concurrency: "unbounded" },
        );
        assert.isTrue(validation.valid);
        assert.strictEqual(probes, before + 1);
        const current = yield* row;
        assert.strictEqual(current.account.cooldownUntilMs, 7200000);
        assert.strictEqual(current.quota?.checkedAt, refreshed.quotas[0]?.checkedAt);
        assert.notStrictEqual(current.quota?.checkedAt, failed.quota?.checkedAt);
        assert.strictEqual(current.quota?.windows[1]?.usedPercent, 30);
        used = 5;
        yield* TestClock.adjust("1 minute");
        yield* service.validateAccount(target);
        assert.strictEqual((yield* row).quota?.windows[0]?.usedPercent, 5);
        assert.isNull((yield* row).account.cooldownUntilMs);
      }).pipe(
        Effect.provide(
          makeIntegrationLayer({
            hooks: {
              probeCodex: () =>
                Effect.sync(() => ({
                  verified: true,
                  rateLimits: {
                    primary: { usedPercent: used, windowDurationMins: 300, resetsAt: 7200 },
                    secondary: {
                      usedPercent: ++probes === 1 ? 17 : 30,
                      windowDurationMins: 10080,
                      resetsAt: 200000,
                    },
                  },
                })),
            },
          }),
        ),
      );
    }),
  );

  it.effect(
    "publishes a manual switch and binds the next send to the backup without moving the failed run",
    () =>
      Effect.gen(function* () {
        const service = yield* setupFailover(["primary", "backup"]);
        const backup = ProviderAccountId.make("backup");
        const bind = service.bindThreadExecution({ instanceId: codex, threadId });
        const binding = Option.getOrThrow(yield* bind);
        const retryAtMs = (yield* Clock.currentTimeMillis) + 60_000;
        const failure = yield* service.failover({
          threadId,
          runId: rootRunId,
          rootRunId,
          binding,
          reason: "quota-exhausted",
          retryAtMs,
          hasNativeHistory: true,
          safeToResume: false,
        });
        assert.strictEqual(failure?.blockedBy, "historyCannotMove");
        yield* service.refreshQuota({ instanceId: codex, accountId: backup });
        const changed = yield* service.changes.pipe(
          Stream.runHead,
          Effect.forkChild({ startImmediately: true }),
        );
        const switched = yield* service.switchAccount({ instanceId: codex, accountId: backup });
        yield* Fiber.join(changed);
        const summary = (yield* service.listAccounts({ instanceId: codex, threadId }))
          .instances[0]!;
        assert.strictEqual(summary.threadAccountId, binding.accountId);
        assert.isUndefined(
          (yield* service.listAccounts({ instanceId: codex })).instances[0]?.threadAccountId,
        );
        assert.strictEqual(
          summary.accounts.find((row) => row.account.id === binding.accountId)?.account
            .cooldownUntilMs,
          retryAtMs,
        );
        assert.strictEqual(
          summary.accounts.find((row) => row.isActive)?.quota?.windows[0]?.usedPercent,
          20,
        );
        assert.strictEqual(
          Option.getOrThrow(yield* service.getThreadExecutionBinding(threadId)).accountId,
          binding.accountId,
        );
        const next = Option.getOrThrow(yield* bind);
        assert.strictEqual(next.accountId, backup);
        assert.strictEqual(next.routeVersion, switched.route.version);
        assert.strictEqual(
          Option.getOrThrow(yield* service.resolveActiveInjection(codex)).account.id,
          backup,
        );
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
    assert.isUndefined(exhaustedWindow({ ...base, class: "usage_limit" }));
    assert.strictEqual(
      exhaustedWindow({ ...base, class: "usage_limit", code: "weekly_limit_reached" }),
      "weekly",
    );
    assert.strictEqual(
      exhaustedWindow({ ...base, class: "usage_limit", message: "5-hour limit reached" }),
      "session",
    );
    assert.strictEqual(
      exhaustedWindow({ ...base, class: "usage_limit", message: "weekly usage limit reached" }),
      "weekly",
    );
    assert.isUndefined(classifyAccountFailure({ ...base, class: "unknown" }));
    assert.isUndefined(classifyAccountFailure({ ...base, class: "transport_error", code: "429" }));
  });

  it("registers provider.accounts.* RPC schemas and authorization scopes cleanly", () => {
    const methods = [
      WS_METHODS.providerAccountsList,
      WS_METHODS.providerAccountsSubscribe,
      WS_METHODS.providerAccountsAdd,
      WS_METHODS.providerAccountsBeginSignIn,
      WS_METHODS.providerAccountsGetSignInSession,
      WS_METHODS.providerAccountsSubmitSignInCode,
      WS_METHODS.providerAccountsCancelSignIn,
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

    for (const method of [
      WS_METHODS.providerAccountsBeginSignIn,
      WS_METHODS.providerAccountsGetSignInSession,
      WS_METHODS.providerAccountsSubmitSignInCode,
      WS_METHODS.providerAccountsCancelSignIn,
    ] as const) {
      assert.strictEqual(RpcAuthorization.RPC_REQUIRED_SCOPES[method], AuthProvidersManageScope);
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
