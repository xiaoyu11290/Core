import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderAccount,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../../config.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import {
  applyAccountInjectionToEnv,
  buildAccountRuntimeInjection,
  capabilitiesForProvider,
  classifyProviderAccountKind,
  prepareManagedAccountSlot,
  probeProviderAccountQuota,
  ProviderAccountProbeHooks,
  validateProviderAccount,
} from "./ProviderAccountAdapters.ts";
import { writeAccountSecret } from "./ProviderAccountSecretVault.ts";

function makeMockHttpClient(
  handler: (req: {
    readonly url: string;
    readonly method: string;
    readonly headers: Record<string, string | undefined>;
  }) => {
    readonly status: number;
    readonly body?: unknown;
    readonly headers?: Record<string, string>;
  },
) {
  return HttpClient.make((request) =>
    Effect.sync(() => {
      const result = handler({
        url: request.url,
        method: request.method,
        headers: request.headers,
      });
      const rawBody =
        result.body === undefined
          ? ""
          : typeof result.body === "string"
            ? result.body
            : JSON.stringify(result.body);
      return HttpClientResponse.fromWeb(
        request,
        new Response(rawBody, {
          status: result.status,
          headers: {
            "content-type": "application/json",
            ...result.headers,
          },
        }),
      );
    }),
  );
}

const makeBaseLayer = (
  httpClient?: HttpClient.HttpClient,
  hooksLayer?: Layer.Layer<ProviderAccountProbeHooks>,
) => {
  const configLayer = ServerConfig.layerTest(process.cwd(), {
    prefix: "t3-provider-adapters-test-",
  });
  const secretLayer = ServerSecretStore.layer.pipe(Layer.provideMerge(configLayer));
  const httpLayer = Layer.succeed(
    HttpClient.HttpClient,
    httpClient ?? makeMockHttpClient(() => ({ status: 404, body: {} })),
  );
  const probes = hooksLayer ?? Layer.succeed(ProviderAccountProbeHooks, {});
  return Layer.mergeAll(secretLayer, httpLayer, probes).pipe(
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
};

function makeAccountRecord(
  overrides: Partial<ProviderAccount> & {
    readonly id: ProviderAccountId;
    readonly driverKind: ProviderDriverKind;
    readonly providerKind: ProviderAccount["providerKind"];
    readonly providerInstanceId: ProviderInstanceId;
  },
): ProviderAccount {
  return {
    environmentId: EnvironmentId.make("env-test"),
    label: overrides.label ?? String(overrides.id),
    authMethod: overrides.authMethod ?? "oauth",
    profilePath: overrides.profilePath ?? null,
    secretRef: overrides.secretRef ?? null,
    credentialRevision: overrides.credentialRevision ?? 1,
    accountIdentity: overrides.accountIdentity ?? null,
    status: overrides.status ?? "active",
    cooldownUntilMs: overrides.cooldownUntilMs ?? null,
    isDefaultMigrated: false,
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
    ...overrides,
  };
}

describe("ProviderAccountAdapters across all 6 providers", () => {
  it("classifies all 6 providers and distinguishes DeepSeek gateway vs Claude, Harness vs Copilot, and external OpenCode", () => {
    assert.strictEqual(classifyProviderAccountKind(ProviderDriverKind.make("codex")), "codex");
    assert.strictEqual(
      classifyProviderAccountKind(ProviderDriverKind.make("claudeAgent"), {}),
      "claude",
    );
    assert.strictEqual(
      classifyProviderAccountKind(ProviderDriverKind.make("claudeAgent"), { gateway: "deepseek" }),
      "deepseek",
    );
    assert.strictEqual(
      classifyProviderAccountKind(ProviderDriverKind.make("antigravity")),
      "antigravity",
    );
    assert.strictEqual(
      classifyProviderAccountKind(ProviderDriverKind.make("opencode")),
      "opencode",
    );
    assert.strictEqual(
      classifyProviderAccountKind(ProviderDriverKind.make("acpRegistry"), {
        source: "local",
        commandPath: "/opt/bin/dsh",
        commandArgs: ["--profile", "acp"],
      }),
      "deepseek",
    );
    assert.strictEqual(
      classifyProviderAccountKind(ProviderDriverKind.make("acpRegistry"), {
        source: "registry",
        agentId: "github-copilot-cli",
      }),
      "copilot",
    );

    const externalOpenCodeCaps = capabilitiesForProvider(
      "opencode",
      ProviderDriverKind.make("opencode"),
      { serverUrl: "https://opencode.internal.example" },
    );
    assert.isFalse(externalOpenCodeCaps.canSwitchActive);
    assert.strictEqual(externalOpenCodeCaps.isolationMode, "external-opaque");
  });

  it.effect(
    "1. Codex: isolates dual CODEX_HOME slots, scrubs ambient OPENAI_* vars, and probes quota independently",
    () => {
      const seenHomes: string[] = [];
      const hooksLayer = Layer.succeed(ProviderAccountProbeHooks, {
        probeCodex: ({ env }) =>
          Effect.sync(() => {
            const home = env.CODEX_HOME ?? "";
            seenHomes.push(home);
            if (home.includes("codex-a")) {
              return {
                email: "alice@example.com",
                planType: "plus",
                accountId: "acct-codex-a",
                rateLimits: {
                  limitId: "codex",
                  planType: "plus",
                  primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1796800000 },
                  secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1797200000 },
                },
              };
            }
            return {
              email: "bob@example.com",
              planType: "pro",
              accountId: "acct-codex-b",
              rateLimits: {
                limitId: "codex",
                planType: "pro",
                primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1796803600 },
              },
              rateLimited: true,
            };
          }),
      });

      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const driver = ProviderDriverKind.make("codex");
        const instanceId = ProviderInstanceId.make("codex");

        const slotA = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: driver,
          providerKind: "codex",
          accountId: ProviderAccountId.make("codex-a"),
          authMethod: "device-code",
          secretPayload: { tokenSnapshotJson: '{"tokens":{"access_token":"mock-a"}}' },
        });
        const slotB = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: driver,
          providerKind: "codex",
          accountId: ProviderAccountId.make("codex-b"),
          authMethod: "device-code",
          secretPayload: { tokenSnapshotJson: '{"tokens":{"access_token":"mock-b"}}' },
        });

        assert.strictEqual(slotA.loginInstruction?.command, "codex");
        assert.deepStrictEqual(slotA.loginInstruction?.args, ["login", "--device-auth"]);

        const accA = makeAccountRecord({
          id: ProviderAccountId.make("codex-a"),
          driverKind: driver,
          providerKind: "codex",
          providerInstanceId: instanceId,
          authMethod: "device-code",
          profilePath: slotA.profilePath,
        });
        const accB = makeAccountRecord({
          id: ProviderAccountId.make("codex-b"),
          driverKind: driver,
          providerKind: "codex",
          providerInstanceId: instanceId,
          authMethod: "device-code",
          profilePath: slotB.profilePath,
        });

        const baseEnv: NodeJS.ProcessEnv = {
          HOME: "/tmp/fake-home",
          OPENAI_API_KEY: "ambient-leaked-key",
          OPENAI_BASE_URL: "https://leaked.invalid",
          ACCESS_TOKEN: "ambient-token",
        };
        const injA = yield* buildAccountRuntimeInjection({ account: accA });
        const envA = applyAccountInjectionToEnv(baseEnv, injA);
        assert.strictEqual(envA.CODEX_HOME, slotA.profilePath);
        assert.strictEqual(envA.CODEX_DISABLE_DAEMON, "1");
        assert.isUndefined(envA.OPENAI_API_KEY);
        assert.isUndefined(envA.OPENAI_BASE_URL);
        assert.isUndefined(envA.ACCESS_TOKEN);

        const probeA = yield* probeProviderAccountQuota({ account: accA, baseEnv });
        const probeB = yield* probeProviderAccountQuota({ account: accB, baseEnv });
        assert.strictEqual(probeA.quota.state, "ok");
        assert.strictEqual(probeA.quota.windows.length, 2);
        assert.strictEqual(probeA.identityUpdate?.emailMasked, "a***e@example.com");
        assert.strictEqual(probeB.quota.state, "rate-limited");
        assert.isNotNull(probeB.quota.retryAtMs);
        assert.strictEqual(seenHomes.length, 2);
        assert.notStrictEqual(seenHomes[0], seenHomes[1]);
      }).pipe(Effect.provide(makeBaseLayer(undefined, hooksLayer)));
    },
  );

  it.effect(
    "2. Claude Code: isolates CLAUDE_CONFIG_DIR while preserving HOME, strips Anthropic conflicts, and probes SDK usage",
    () => {
      const hooksLayer = Layer.succeed(ProviderAccountProbeHooks, {
        probeClaude: ({ env }) =>
          Effect.sync(() => {
            assert.isString(env.HOME);
            assert.isString(env.CLAUDE_CONFIG_DIR);
            assert.isUndefined(env.ANTHROPIC_API_KEY);
            assert.isUndefined(env.CLAUDECODE);
            return {
              email: "dev@anthropic-mock.example",
              orgId: "org_mock_1",
              plan: "max",
              windows: [
                {
                  id: "five_hour",
                  kind: "session",
                  label: "5-hour",
                  usedPercent: 32,
                  windowDurationMins: 300,
                  resetsAt: "2026-12-09T12:00:00.000Z",
                },
              ],
            };
          }),
      });

      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const fakeHome = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-home-" }),
        );
        const driver = ProviderDriverKind.make("claudeAgent");
        const instanceId = ProviderInstanceId.make("claudeAgent");

        const slotA = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: driver,
          providerKind: "claude",
          accountId: ProviderAccountId.make("claude-work"),
          authMethod: "oauth",
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, fakeHome));

        yield* fs.writeFileString(
          path.join(slotA.profilePath!, ".claude.json"),
          JSON.stringify({
            oauthAccount: {
              organizationUuid: "org_mock_1",
              emailAddress: "dev@anthropic-mock.example",
            },
          }),
        );

        const acc = makeAccountRecord({
          id: ProviderAccountId.make("claude-work"),
          driverKind: driver,
          providerKind: "claude",
          providerInstanceId: instanceId,
          authMethod: "oauth",
          profilePath: slotA.profilePath,
        });

        const baseEnv: NodeJS.ProcessEnv = {
          HOME: fakeHome,
          ANTHROPIC_API_KEY: "ambient-key-must-be-cleared",
          ANTHROPIC_AUTH_TOKEN: "ambient-auth-must-be-cleared",
          ANTHROPIC_BASE_URL: "http://127.0.0.1:15721",
          CLAUDE_CODE_OAUTH_TOKEN: "ambient-oauth-must-be-cleared",
          CLAUDECODE: "1",
        };
        const inj = yield* buildAccountRuntimeInjection({ account: acc });
        const env = applyAccountInjectionToEnv(baseEnv, inj);
        assert.strictEqual(env.HOME, fakeHome);
        assert.strictEqual(env.CLAUDE_CONFIG_DIR, slotA.profilePath);
        assert.isUndefined(env.ANTHROPIC_API_KEY);
        assert.isUndefined(env.ANTHROPIC_AUTH_TOKEN);
        assert.isUndefined(env.ANTHROPIC_BASE_URL);
        assert.isUndefined(env.CLAUDE_CODE_OAUTH_TOKEN);
        assert.isUndefined(env.CLAUDECODE);

        const validated = yield* validateProviderAccount({ account: acc, baseEnv });
        assert.isTrue(validated.valid);
        assert.strictEqual(validated.identity?.orgId, "org_mock_1");
        assert.strictEqual(validated.identity?.emailMasked, "d*v@anthropic-mock.example");

        const probed = yield* probeProviderAccountQuota({ account: acc, baseEnv });
        assert.strictEqual(probed.quota.state, "ok");
        assert.strictEqual(probed.quota.windows[0]?.usedPercent, 32);
      }).pipe(Effect.provide(makeBaseLayer(undefined, hooksLayer)));
    },
  );

  it.effect(
    "3. Antigravity: isolates GEMINI_HOME + AGY_ACP_FORCE_FILE_STORAGE, fingerprints Google ID, and reads retrieveUserQuotaSummary",
    () => {
      const mockHttp = makeMockHttpClient((req) => {
        if (req.url === "https://oauth2.googleapis.com/token") {
          return {
            status: 200,
            body: { access_token: "mock-google-access-token", expires_in: 3600 },
          };
        }
        if (req.url === "https://www.googleapis.com/oauth2/v2/userinfo") {
          return {
            status: 200,
            body: { id: "google-uid-42", email: "agy@example.com", name: "Agy User" },
          };
        }
        if (req.url.includes("retrieveUserQuotaSummary")) {
          return {
            status: 200,
            body: {
              buckets: [
                {
                  bucketId: "gemini-5h",
                  window: "5h",
                  remainingFraction: 0.65,
                  resetTime: "2026-12-09T18:00:00.000Z",
                },
              ],
            },
          };
        }
        return { status: 404, body: {} };
      });

      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const driver = ProviderDriverKind.make("antigravity");
        const instanceId = ProviderInstanceId.make("antigravity");
        const tokenSnapshot = JSON.stringify({
          client_id: "mock-client-id",
          client_secret: "mock-client-secret",
          refresh_token: "mock-refresh-token-1",
          project_id: "mock-gcp-project",
        });

        const slot = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: driver,
          providerKind: "antigravity",
          accountId: ProviderAccountId.make("agy-personal"),
          authMethod: "oauth",
          secretPayload: { tokenSnapshotJson: tokenSnapshot },
        });

        const acc = makeAccountRecord({
          id: ProviderAccountId.make("agy-personal"),
          driverKind: driver,
          providerKind: "antigravity",
          providerInstanceId: instanceId,
          authMethod: "oauth",
          profilePath: slot.profilePath,
        });

        const baseEnv: NodeJS.ProcessEnv = {
          GEMINI_API_KEY: "ambient-gemini-key",
          GOOGLE_API_KEY: "ambient-google-key",
        };
        const inj = yield* buildAccountRuntimeInjection({ account: acc });
        const env = applyAccountInjectionToEnv(baseEnv, inj);
        assert.strictEqual(env.GEMINI_HOME, slot.profilePath);
        assert.strictEqual(env.AGY_ACP_FORCE_FILE_STORAGE, "1");
        assert.isUndefined(env.GEMINI_API_KEY);
        assert.isUndefined(env.GOOGLE_API_KEY);

        const probed = yield* probeProviderAccountQuota({ account: acc, baseEnv });
        assert.strictEqual(probed.quota.state, "ok");
        assert.strictEqual(probed.quota.windows.length, 1);
        assert.approximately(probed.quota.windows[0]!.usedPercent, 35, 0.01);
        assert.isString(probed.identityUpdate?.providerUserIdHash);
        assert.strictEqual(probed.identityUpdate?.emailMasked, "a*y@example.com");
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = path.join(slot.profilePath!, "antigravity-acp");
        yield* fs.remove(path.join(dir, "acp_token.json"));
        const tokenFile = path.join(dir, "antigravity-oauth-token");
        yield* fs.writeFileString(
          tokenFile,
          JSON.stringify({ token: { access_token: "local", refresh_token: "renew" } }),
        );
        assert.strictEqual(
          (yield* validateProviderAccount({ account: acc, baseEnv })).status,
          "active",
        );
        const native = yield* probeProviderAccountQuota({ account: acc, baseEnv });
        assert.strictEqual(native.quota.state, "usage-unavailable");
        assert.isUndefined(native.statusHint);
        yield* fs.writeFileString(tokenFile, '{"token":{"access_token":"incomplete"}}');
        assert.strictEqual(
          (yield* validateProviderAccount({ account: acc, baseEnv })).status,
          "needs-reauth",
        );
      }).pipe(Effect.provide(makeBaseLayer(mockHttp)));
    },
  );

  it.effect(
    "4. OpenCode: isolates XDG_* + OPENCODE_AUTH_CONTENT, reads Go usage, and marks external serverUrl as opaque",
    () => {
      const seenBearers: string[] = [];
      const mockHttp = makeMockHttpClient((req) => {
        if (req.url === "https://opencode.ai/zen/go/v1/usage") {
          seenBearers.push(req.headers.authorization ?? "");
          return {
            status: 200,
            body: {
              usage: {
                rolling: { percent: 18, resetsAt: "2026-12-09T18:00:00.000Z" },
                weekly: { percent: 44, resetsAt: "2026-12-15T00:00:00.000Z" },
                monthly: { percent: 12, resetsAt: "2027-01-01T00:00:00.000Z" },
              },
            },
          };
        }
        return { status: 404, body: {} };
      });

      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const driver = ProviderDriverKind.make("opencode");
        const instanceId = ProviderInstanceId.make("opencode");
        const accountId = ProviderAccountId.make("opencode-go-1");

        const secretRef = yield* writeAccountSecret({
          driverKind: driver,
          accountId,
          revision: 1,
          payload: { apiKey: "oc-go-mock-key-1" },
        });
        const slot = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: driver,
          providerKind: "opencode",
          accountId,
          authMethod: "api-key",
          secretPayload: { apiKey: "oc-go-mock-key-1" },
        });
        const acc = makeAccountRecord({
          id: accountId,
          driverKind: driver,
          providerKind: "opencode",
          providerInstanceId: instanceId,
          authMethod: "api-key",
          profilePath: slot.profilePath,
          secretRef,
        });

        const inj = yield* buildAccountRuntimeInjection({ account: acc });
        const env = applyAccountInjectionToEnv({ OPENCODE_API_KEY: "ambient-leaked" }, inj);
        assert.isUndefined(env.OPENCODE_API_KEY);
        assert.include(env.XDG_DATA_HOME!, "data");
        assert.include(env.OPENCODE_CONFIG_DIR!, "opencode");
        assert.strictEqual(env.OPENCODE_DB, "opencode.db");
        assert.include(env.OPENCODE_AUTH_CONTENT!, "oc-go-mock-key-1");

        const probed = yield* probeProviderAccountQuota({ account: acc });
        assert.strictEqual(probed.quota.state, "ok");
        assert.strictEqual(probed.quota.windows.length, 3);
        assert.deepStrictEqual(seenBearers, ["Bearer oc-go-mock-key-1"]);

        // External OpenCode URL preserves transparent compatibility without probing local creds.
        const externalConfig: ProviderInstanceConfig = {
          driver,
          config: { serverUrl: "https://remote-opencode.example" },
        };
        const externalProbe = yield* probeProviderAccountQuota({
          account: acc,
          instanceConfig: externalConfig,
        });
        assert.strictEqual(externalProbe.quota.state, "usage-unavailable");
        assert.strictEqual(externalProbe.quota.source, "opencode-external");
      }).pipe(Effect.provide(makeBaseLayer(mockHttp)));
    },
  );

  it.effect(
    "5. DeepSeek: supports both Claude Gateway (ANTHROPIC_AUTH_TOKEN) and Harness (DSH_HOME / DEEPSEEK_API_KEY) with USD/CNY balance probe",
    () => {
      const mockHttp = makeMockHttpClient((req) => {
        if (req.url === "https://api.deepseek.com/user/balance") {
          if (req.headers.authorization === "Bearer ds-key-gateway") {
            return {
              status: 200,
              body: {
                balance_infos: [
                  { currency: "USD", total_balance: "12.50" },
                  { currency: "CNY", total_balance: "88.25" },
                ],
              },
            };
          }
          if (req.headers.authorization === "Bearer ds-key-expired") {
            return { status: 401, body: { error: "unauthorized" } };
          }
        }
        return { status: 404, body: {} };
      });

      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;

        // 5a. DeepSeek Claude Gateway
        const gwDriver = ProviderDriverKind.make("claudeAgent");
        const gwConfig: ProviderInstanceConfig = {
          driver: gwDriver,
          config: { gateway: "deepseek" },
        };
        const gwId = ProviderAccountId.make("ds-gw-1");
        const gwSecretRef = yield* writeAccountSecret({
          driverKind: gwDriver,
          accountId: gwId,
          revision: 1,
          payload: { apiKey: "ds-key-gateway" },
        });
        const gwSlot = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: gwDriver,
          providerKind: "deepseek",
          instanceConfig: gwConfig,
          accountId: gwId,
          authMethod: "api-key",
        });
        const gwAcc = makeAccountRecord({
          id: gwId,
          driverKind: gwDriver,
          providerKind: "deepseek",
          providerInstanceId: ProviderInstanceId.make("deepseek-gw"),
          authMethod: "api-key",
          profilePath: gwSlot.profilePath,
          secretRef: gwSecretRef,
        });

        const gwInj = yield* buildAccountRuntimeInjection({
          account: gwAcc,
          instanceConfig: gwConfig,
        });
        const gwEnv = applyAccountInjectionToEnv(
          { ANTHROPIC_API_KEY: "leaked", CLAUDE_CODE_OAUTH_TOKEN: "leaked-oauth" },
          gwInj,
        );
        assert.strictEqual(gwEnv.ANTHROPIC_AUTH_TOKEN, "ds-key-gateway");
        assert.strictEqual(gwEnv.ANTHROPIC_BASE_URL, "https://api.deepseek.com/anthropic");
        assert.strictEqual(gwEnv.ANTHROPIC_API_KEY, "");
        assert.strictEqual(gwEnv.CLAUDE_CODE_OAUTH_TOKEN, "");
        assert.include(gwEnv.CLAUDE_CONFIG_DIR!, "claude-config");

        const gwBalance = yield* probeProviderAccountQuota({
          account: gwAcc,
          instanceConfig: gwConfig,
        });
        assert.strictEqual(gwBalance.quota.state, "ok");
        assert.deepStrictEqual(gwBalance.quota.balances, [
          { currency: "USD", amount: 12.5 },
          { currency: "CNY", amount: 88.25 },
        ]);

        // 5b. DeepSeek Harness (isolated DSH_HOME scrubs ambient DEEPSEEK_API_KEY; expired key marks stale-token)
        const hDriver = ProviderDriverKind.make("acpRegistry");
        const hConfig: ProviderInstanceConfig = {
          driver: hDriver,
          config: { source: "local", commandPath: "/opt/dsh", commandArgs: ["--profile", "acp"] },
        };
        const hProfileId = ProviderAccountId.make("ds-harness-dsh");
        const hSlot = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: hDriver,
          providerKind: "deepseek",
          instanceConfig: hConfig,
          accountId: hProfileId,
          authMethod: "cli-managed",
        });
        const hProfileAcc = makeAccountRecord({
          id: hProfileId,
          driverKind: hDriver,
          providerKind: "deepseek",
          providerInstanceId: ProviderInstanceId.make("deepseek-harness"),
          authMethod: "cli-managed",
          profilePath: hSlot.profilePath,
        });
        const hInj = yield* buildAccountRuntimeInjection({
          account: hProfileAcc,
          instanceConfig: hConfig,
        });
        const hEnv = applyAccountInjectionToEnv(
          { DEEPSEEK_API_KEY: "ambient-must-not-leak" },
          hInj,
        );
        assert.include(hEnv.DSH_HOME!, "dsh-home");
        assert.isUndefined(hEnv.DEEPSEEK_API_KEY);

        const native = {
          ...hProfileAcc,
          profilePath: null,
          isDefaultMigrated: true,
          status: "needs-reauth" as const,
        };
        const nativeInput = { account: native, instanceConfig: hConfig };
        const hooks = ProviderAccountProbeHooks.of({
          probeDeepSeekHarness: ({ env, instanceConfig }) => {
            assert.deepStrictEqual(instanceConfig, hConfig);
            assert.isUndefined(env.DEEPSEEK_API_KEY);
            return Effect.succeed({
              balances: [{ currency: "CNY", amount: env.DSH_HOME ? 0 : 9.29 }],
            });
          },
        });
        const validated = yield* validateProviderAccount(nativeInput).pipe(
          Effect.provideService(ProviderAccountProbeHooks, hooks),
        );
        assert.strictEqual(validated.status, "active");
        const wallet = yield* probeProviderAccountQuota(nativeInput).pipe(
          Effect.provideService(ProviderAccountProbeHooks, hooks),
        );
        assert.strictEqual(wallet.statusHint, "active");
        assert.deepStrictEqual(wallet.quota.balances, [{ currency: "CNY", amount: 9.29 }]);
        const empty = yield* probeProviderAccountQuota({
          account: hProfileAcc,
          instanceConfig: hConfig,
        }).pipe(Effect.provideService(ProviderAccountProbeHooks, hooks));
        assert.strictEqual(empty.quota.state, "rate-limited");
        assert.strictEqual(empty.statusHint, "active");
        const unavailable = yield* validateProviderAccount(nativeInput);
        assert.strictEqual(unavailable.status, "unknown");
        assert.isFalse(unavailable.valid);
        const denied = yield* validateProviderAccount(nativeInput).pipe(
          Effect.provideService(ProviderAccountProbeHooks, {
            probeDeepSeekHarness: () => Effect.succeed({ unauthorized: true }),
          }),
        );
        assert.strictEqual(denied.status, "needs-reauth");
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const profile = yield* fs.makeTempDirectoryScoped();
        yield* fs.writeFileString(path.join(profile, ".credentials.yaml"), "version: 1");
        const bound = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: hDriver,
          providerKind: "deepseek",
          instanceConfig: hConfig,
          accountId: hProfileId,
          authMethod: "profile-dir",
          sourceProfilePath: profile,
        });
        const direct = yield* buildAccountRuntimeInjection({
          account: { ...hProfileAcc, authMethod: "profile-dir", profilePath: bound.profilePath },
          instanceConfig: hConfig,
        });
        assert.strictEqual(applyAccountInjectionToEnv({}, direct).DSH_HOME, profile);
        assert.isFalse(yield* fs.exists(path.join(profile, "dsh-home")));
        const hExpiredId = ProviderAccountId.make("ds-harness-expired");
        const hExpiredSecretRef = yield* writeAccountSecret({
          driverKind: hDriver,
          accountId: hExpiredId,
          revision: 1,
          payload: { apiKey: "ds-key-expired" },
        });
        const expiredSlot = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: hDriver,
          providerKind: "deepseek",
          instanceConfig: hConfig,
          accountId: hExpiredId,
          authMethod: "api-key",
        });
        const hExpiredAcc = makeAccountRecord({
          id: hExpiredId,
          driverKind: hDriver,
          providerKind: "deepseek",
          providerInstanceId: ProviderInstanceId.make("deepseek-harness"),
          authMethod: "api-key",
          profilePath: expiredSlot.profilePath,
          secretRef: hExpiredSecretRef,
        });
        const expiredProbe = yield* probeProviderAccountQuota({
          account: hExpiredAcc,
          instanceConfig: hConfig,
        });
        assert.strictEqual(expiredProbe.quota.state, "stale-token");
        assert.strictEqual(expiredProbe.statusHint, "needs-reauth");
      }).pipe(Effect.provide(makeBaseLayer(mockHttp)));
    },
  );

  it.effect(
    "6. GitHub Copilot: isolates GH_TOKEN/XDG_CONFIG_HOME, validates identity via GitHub API, and explicitly marks quota unknown",
    () => {
      const mockHttp = makeMockHttpClient((req) => {
        if (req.url === "https://api.github.com/user") {
          if (req.headers.authorization === "Bearer ghp_mock_copilot_user_a") {
            return {
              status: 200,
              body: {
                id: 9001,
                login: "octocat-a",
                name: "Octo A",
                email: "octo-a@github.example",
              },
            };
          }
          return { status: 401, body: { message: "Bad credentials" } };
        }
        return { status: 404, body: {} };
      });

      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const driver = ProviderDriverKind.make("acpRegistry");
        const instanceConfig: ProviderInstanceConfig = {
          driver,
          config: { source: "registry", agentId: "github-copilot-cli" },
        };
        const accountId = ProviderAccountId.make("copilot-a");
        const secretRef = yield* writeAccountSecret({
          driverKind: driver,
          accountId,
          revision: 1,
          payload: { apiKey: "ghp_mock_copilot_user_a" },
        });
        const slot = yield* prepareManagedAccountSlot({
          stateDir: config.stateDir,
          driverKind: driver,
          providerKind: "copilot",
          instanceConfig,
          accountId,
          authMethod: "api-key",
        });
        const acc = makeAccountRecord({
          id: accountId,
          driverKind: driver,
          providerKind: "copilot",
          providerInstanceId: ProviderInstanceId.make("copilot"),
          authMethod: "api-key",
          profilePath: slot.profilePath,
          secretRef,
        });

        const inj = yield* buildAccountRuntimeInjection({ account: acc, instanceConfig });
        const env = applyAccountInjectionToEnv(
          {
            GH_TOKEN: "ambient-gh",
            GITHUB_TOKEN: "ambient-github",
            GITHUB_ENTERPRISE_TOKEN: "ambient-ent",
          },
          inj,
        );
        assert.strictEqual(env.GH_TOKEN, "ghp_mock_copilot_user_a");
        assert.strictEqual(env.GITHUB_TOKEN, "ghp_mock_copilot_user_a");
        assert.isUndefined(env.GITHUB_ENTERPRISE_TOKEN);
        assert.include(env.GH_CONFIG_DIR!, "gh-config");
        assert.include(env.XDG_CONFIG_HOME!, "xdg-config");

        const validated = yield* validateProviderAccount({ account: acc, instanceConfig });
        assert.isTrue(validated.valid);
        assert.strictEqual(validated.identity?.accountLogin, "octocat-a");
        assert.strictEqual(validated.identity?.emailMasked, "o****a@github.example");

        const quotaProbe = yield* probeProviderAccountQuota({ account: acc, instanceConfig });
        assert.strictEqual(quotaProbe.quota.state, "unknown");
        assert.deepStrictEqual(quotaProbe.quota.windows, []);
        assert.strictEqual(quotaProbe.quota.source, "copilot-unsupported");
        assert.include(quotaProbe.quota.errorMessage ?? "", "does not expose");
      }).pipe(Effect.provide(makeBaseLayer(mockHttp)));
    },
  );
});
