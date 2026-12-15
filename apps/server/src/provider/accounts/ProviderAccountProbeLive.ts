import { ClaudeSettings, CodexSettings } from "@t3tools/contracts";
import { AcpRegistrySettings } from "@t3tools/provider-acp-registry/settings";
import { readDeepSeekAccountUsage } from "@t3tools/provider-acp-registry/server/accountUsage";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";
import * as FileSystem from "effect/FileSystem";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { probeClaudeCapabilities } from "../ClaudeProvider.ts";
import { codexAllowance } from "../codexUsageLimits.ts";
import { withCodexAppServerClient } from "../CodexProvider.ts";
import { claudeUsageResponseToLimits } from "../claudeUsageLimits.ts";
import { ProviderAccountProbeHooks } from "./ProviderAccountAdapters.ts";

const decodeCodex = Schema.decodeUnknownOption(CodexSettings);
const decodeClaude = Schema.decodeUnknownOption(ClaudeSettings);
const probeUnavailable = { errorMessage: "Could not verify this isolated account." };

type CodexProbe = NonNullable<ProviderAccountProbeHooks["Service"]["probeCodex"]>;
type ClaudeProbe = NonNullable<ProviderAccountProbeHooks["Service"]["probeClaude"]>;

const probeCodex = Effect.fn("ProviderAccountProbe.probeCodex")(function* (
  input: Parameters<CodexProbe>[0],
): Effect.fn.Return<
  Effect.Success<ReturnType<CodexProbe>>,
  never,
  Effect.Services<ReturnType<typeof withCodexAppServerClient>>
> {
  const { account, instanceConfig, env, refreshToken } = input;
  const slot = account.profilePath;
  const configured = decodeCodex(instanceConfig?.config ?? {});
  if (!slot || Option.isNone(configured)) return probeUnavailable;
  const host = yield* HostProcess.Environment;
  return yield* Effect.gen(function* () {
    const { client } = yield* withCodexAppServerClient({
      binaryPath: configured.value.binaryPath,
      cwd: slot,
      environment: { PATH: host.PATH, HOME: slot, ...env },
      extendEnv: false,
    });
    const check = Effect.fn("ProviderAccountProbe.checkCodexSession")(function* (
      refresh: boolean,
    ): Effect.fn.Return<Effect.Success<ReturnType<CodexProbe>>> {
      const read = yield* Effect.result(client.request("account/read", { refreshToken: refresh }));
      if (read._tag === "Failure") {
        if (read.failure._tag === "CodexAppServerRequestError" && read.failure.code === 429)
          return { rateLimited: true, ...probeUnavailable };
        return read.failure._tag === "CodexAppServerRequestError" && read.failure.code === 401
          ? { unauthorized: true }
          : probeUnavailable;
      }
      const result = read.success;
      if (result.account == null) {
        return result.requiresOpenaiAuth ? { unauthorized: true } : probeUnavailable;
      }
      const identity =
        result.account.type === "chatgpt"
          ? {
              ...(result.account.email ? { email: result.account.email } : {}),
              planType: result.account.planType,
            }
          : {};
      const limits = yield* Effect.result(client.request("account/rateLimits/read", null));
      if (limits._tag === "Success")
        return {
          ...identity,
          verified: true,
          rateLimits: codexAllowance(limits.success.rateLimits, limits.success.rateLimitsByLimitId),
          ...(limits.success.accountId ? { accountId: limits.success.accountId } : {}),
        };
      if (limits.failure._tag === "CodexAppServerRequestError") {
        if (limits.failure.code === 401) return { unauthorized: true };
        if (limits.failure.code === 429) return { ...identity, rateLimited: true, verified: true };
      }
      // A cached account display is not evidence that its credential still works.
      return { ...identity, ...probeUnavailable };
    });
    const first = yield* check(refreshToken === true);
    return first.unauthorized &&
      !refreshToken &&
      (account.authMethod === "oauth" || account.authMethod === "device-code")
      ? yield* check(true)
      : first;
  }).pipe(
    Effect.scoped,
    Effect.timeout("12 seconds"),
    Effect.catch((error) =>
      Effect.succeed(
        error._tag === "CodexAppServerRequestError" && error.code === 401
          ? { unauthorized: true }
          : probeUnavailable,
      ),
    ),
  );
});

const probeClaude = Effect.fn("ProviderAccountProbe.probeClaude")(function* (
  input: Parameters<ClaudeProbe>[0],
) {
  const { account, instanceConfig, env } = input;
  const configured = decodeClaude(instanceConfig?.config ?? {});
  if (!account.profilePath || Option.isNone(configured)) return probeUnavailable;
  const result = yield* probeClaudeCapabilities(
    { ...configured.value, homePath: account.profilePath },
    env,
    account.profilePath,
  ).pipe(Effect.timeout("12 seconds"), Effect.option);
  if (Option.isNone(result)) return probeUnavailable;
  const status = result.value;
  if (!status.tokenSource && !status.apiKeySource && !status.email) return { unauthorized: true };
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const windows = status.usage
    ? claudeUsageResponseToLimits({ response: status.usage, checkedAt }).limits.windows
    : [];
  return {
    ...(status.email ? { email: status.email } : {}),
    ...(status.subscriptionType ? { plan: status.subscriptionType } : {}),
    windows,
  };
});

type HarnessProbe = NonNullable<ProviderAccountProbeHooks["Service"]["probeDeepSeekHarness"]>;
const decodeRegistry = Schema.decodeUnknownOption(AcpRegistrySettings);
const probeDeepSeekHarness = Effect.fn("ProviderAccountProbe.probeDeepSeekHarness")(function* ({
  account,
  env,
  instanceConfig,
}: Parameters<HarnessProbe>[0]) {
  const settings = decodeRegistry(instanceConfig?.config);
  if (Option.isNone(settings) || !isHarnessConfig(settings.value)) return probeUnavailable;
  const fs = yield* FileSystem.FileSystem;
  const host = yield* mergeProviderInstanceEnvironment(instanceConfig?.environment);
  if (!account.isDefaultMigrated && !env.DSH_HOME) return probeUnavailable;
  const environment = { ...host, ...env };
  delete environment.DEEPSEEK_API_KEY;
  return yield* Effect.gen(function* () {
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "core-harness-check-" });
    const usage = yield* readDeepSeekAccountUsage(settings.value, environment, cwd);
    return { balances: usage.amounts };
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed(() => probeUnavailable),
  );
});

export const layer = Layer.effect(
  ProviderAccountProbeHooks,
  Effect.gen(function* () {
    const context = yield* Effect.context<
      | Effect.Services<ReturnType<typeof probeCodex>>
      | Effect.Services<ReturnType<typeof probeClaude>>
      | Effect.Services<ReturnType<typeof probeDeepSeekHarness>>
    >();
    return ProviderAccountProbeHooks.of({
      probeDeepSeekHarness: Effect.fn("ProviderAccountProbeHooks.probeDeepSeekHarness")(
        (input: Parameters<HarnessProbe>[0]) =>
          probeDeepSeekHarness(input).pipe(Effect.provideContext(context)),
      ),
      probeCodex: Effect.fn("ProviderAccountProbeHooks.probeCodex")(
        (input: Parameters<CodexProbe>[0]) =>
          probeCodex(input).pipe(Effect.provideContext(context)),
      ),
      probeClaude: Effect.fn("ProviderAccountProbeHooks.probeClaude")(
        (input: Parameters<ClaudeProbe>[0]) =>
          probeClaude(input).pipe(Effect.provideContext(context)),
      ),
    });
  }),
);
