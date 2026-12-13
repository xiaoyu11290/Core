import {
  EnvironmentId,
  type ProviderAccount,
  ProviderAccountError,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ResolvedProviderInstanceEnvironment,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  assertManagedCodexUsesInstanceLogin,
  isManagedChatGptCodex,
} from "./ManagedCodexAccountBoundary.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import {
  buildAccountRuntimeInjection,
  classifyProviderAccountKind,
  isExternalOpenCodeConfig,
  type AccountRuntimeInjection,
} from "./ProviderAccountAdapters.ts";
import * as ProviderAccountStore from "./ProviderAccountStore.ts";

export interface ResolvedActiveAccountOverride {
  readonly account: ProviderAccount;
  readonly injection: AccountRuntimeInjection;
}

export interface ProviderAccountRuntimeResolverShape {
  readonly resolveActiveOverride: (input: {
    readonly instanceId: ProviderInstanceId;
    readonly instanceConfig: ProviderInstanceConfig;
  }) => Effect.Effect<Option.Option<ResolvedActiveAccountOverride>, ProviderAccountError>;
}

export class ProviderAccountRuntimeResolver extends Context.Service<
  ProviderAccountRuntimeResolver,
  ProviderAccountRuntimeResolverShape
>()("t3/provider/accounts/ProviderAccountRuntimeResolver") {}

/** Applies active account env/config overrides and scrubs conflicting keys before `driver.create(...)`. */
export function applyAccountOverrideToInstanceInputs<Config>(input: {
  readonly environment: ResolvedProviderInstanceEnvironment;
  readonly config: Config;
  readonly injection: AccountRuntimeInjection;
}): {
  readonly environment: ResolvedProviderInstanceEnvironment;
  readonly config: Config;
} {
  const unsetUpper = new Set(input.injection.envUnset.map((name) => name.toUpperCase()));
  const setEntries = Object.entries(input.injection.envSet);
  const setUpper = new Set(setEntries.map(([name]) => name.toUpperCase()));

  const filtered = input.environment.filter((variable) => {
    const upper = variable.name.toUpperCase();
    return !unsetUpper.has(upper) && !setUpper.has(upper);
  });

  const sensitiveNames = new Set([
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "DEEPSEEK_API_KEY",
    "OPENCODE_API_KEY",
    "OPENCODE_AUTH_CONTENT",
    "GH_TOKEN",
    "GITHUB_TOKEN",
  ]);

  const injected: Array<ResolvedProviderInstanceEnvironment[number]> = setEntries.map(
    ([name, value]) => ({
      name,
      value,
      sensitive: sensitiveNames.has(name.toUpperCase()),
    }),
  );

  // Also explicitly zero-out unset ambient keys as empty strings ONLY when needed by drivers
  // that read process.env directly; envUnset is also honored by `applyAccountInjectionToEnv`.
  const nextEnvironment: ResolvedProviderInstanceEnvironment = [...filtered, ...injected];

  const baseConfig =
    input.config !== null && typeof input.config === "object" && !Array.isArray(input.config)
      ? (input.config as Record<string, unknown>)
      : null;
  const nextConfig =
    baseConfig !== null && Object.keys(input.injection.configPatch).length > 0
      ? ({ ...baseConfig, ...input.injection.configPatch } as Config)
      : input.config;

  return {
    environment: nextEnvironment,
    config: nextConfig,
  };
}

const make = Effect.gen(function* () {
  const store = yield* ProviderAccountStore.ProviderAccountStore;
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const envIdentity = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironmentIdentity);

  const getEnvironmentId = Effect.gen(function* () {
    if (Option.isSome(envIdentity)) {
      return yield* envIdentity.value.getEnvironmentId.pipe(
        Effect.mapError(
          () =>
            new ProviderAccountError({
              code: "persistence-error",
              detail: "Could not resolve the environment for the selected provider account.",
            }),
        ),
      );
    }
    return EnvironmentId.make("local");
  });

  const resolveActiveOverride: ProviderAccountRuntimeResolverShape["resolveActiveOverride"] =
    Effect.fn("ProviderAccountRuntimeResolver.resolveActiveOverride")(function* (input) {
      const providerKind = classifyProviderAccountKind(
        input.instanceConfig.driver,
        input.instanceConfig.config,
      );
      if (providerKind === null) return Option.none();
      const environmentId = yield* getEnvironmentId;
      if (isManagedChatGptCodex(input.instanceConfig.driver, input.instanceConfig.config)) {
        yield* assertManagedCodexUsesInstanceLogin(store, environmentId, input.instanceId);
        return Option.none();
      }
      const routeOpt = yield* store.getRoute(environmentId, input.instanceId);
      const unavailable = () =>
        new ProviderAccountError({
          code: "switch-failed",
          instanceId: input.instanceId,
          detail: "The selected account is missing, paused, or does not belong to this instance.",
        });
      if (Option.isNone(routeOpt)) {
        const accounts = yield* store.listAccountsByInstance(environmentId, input.instanceId);
        if (
          accounts.some(
            (account) => !account.isDefaultMigrated || account.profilePath || account.secretRef,
          )
        )
          return yield* unavailable();
        return Option.none();
      }
      const routedId = routeOpt.value.activeAccountId;
      if (
        routeOpt.value.driverKind !== input.instanceConfig.driver ||
        !routedId ||
        routeOpt.value.pausedAccountIds.includes(routedId)
      )
        return yield* unavailable();
      const accountOpt = yield* store.getAccountById(routedId);
      if (Option.isNone(accountOpt)) return yield* unavailable();
      const account = accountOpt.value;
      if (
        account.status === "paused" ||
        account.environmentId !== environmentId ||
        account.providerInstanceId !== input.instanceId ||
        account.driverKind !== input.instanceConfig.driver ||
        account.providerKind !== providerKind
      )
        return yield* unavailable();
      // Legacy default-migrated placeholder without a managed slot or encrypted secret
      // preserves the exact historical instance config/environment without alteration.
      if (account.isDefaultMigrated && !account.profilePath && !account.secretRef) {
        return Option.none();
      }
      if (isExternalOpenCodeConfig(input.instanceConfig.driver, input.instanceConfig.config))
        return yield* unavailable();
      const injection = yield* buildAccountRuntimeInjection({
        account,
        instanceConfig: input.instanceConfig,
      }).pipe(
        Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
        Effect.provideService(Path.Path, path),
        Effect.provideService(FileSystem.FileSystem, fs),
      );
      return Option.some({ account, injection });
    });

  return ProviderAccountRuntimeResolver.of({
    resolveActiveOverride,
  });
});

export const layer = Layer.effect(ProviderAccountRuntimeResolver, make);
