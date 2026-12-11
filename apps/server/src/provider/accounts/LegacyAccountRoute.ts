import {
  EnvironmentId,
  ProviderAccountError,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { isManagedChatGptCodex } from "./ManagedCodexAccountBoundary.ts";
import {
  classifyProviderAccountKind,
  isExternalOpenCodeConfig,
} from "./ProviderAccountAdapters.ts";
import type { ProviderAccountStoreShape } from "./ProviderAccountStore.ts";

export const LEGACY_ACCOUNT_RECONNECT =
  "The selected provider account is unavailable. Add or reconnect a separate Agent connection for the intended account in Settings. No other account was selected.";

export const legacyAccountEnvironmentId = Effect.gen(function* () {
  const identity = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironmentIdentity);
  return Option.isSome(identity)
    ? yield* identity.value.getEnvironmentId.pipe(
        Effect.mapError(
          () =>
            new ProviderAccountError({
              code: "persistence-error",
              detail: "Could not resolve the environment for the selected provider account.",
            }),
        ),
      )
    : EnvironmentId.make("local");
});

// Never seed, repair or pick the first remaining account. Old bindings and native sessions
// continue only on the stored selection. An unconfigured independent Agent still uses its own login.
export const readLegacyAccountRoute = Effect.fn("readLegacyAccountRoute")(function* (
  store: Pick<ProviderAccountStoreShape, "getRoute" | "getAccountById" | "hasStoredManagedAccount">,
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId,
  instanceConfig: ProviderInstanceConfig,
) {
  const unavailable = () =>
    new ProviderAccountError({
      code: "switch-failed",
      instanceId,
      detail: LEGACY_ACCOUNT_RECONNECT,
    });
  const stored = yield* store.getRoute(environmentId, instanceId);
  if (Option.isNone(stored)) {
    if (yield* store.hasStoredManagedAccount(environmentId, instanceId))
      return yield* unavailable();
    return Option.none();
  }
  const route = stored.value;
  if (!route.activeAccountId || route.pausedAccountIds.includes(route.activeAccountId))
    return yield* unavailable();
  const found = yield* store.getAccountById(route.activeAccountId);
  if (Option.isNone(found)) return yield* unavailable();
  const account = found.value;
  const kind = classifyProviderAccountKind(instanceConfig.driver, instanceConfig.config);
  if (
    account.status === "paused" ||
    account.status === "error" ||
    account.status === "needs-reauth" ||
    account.environmentId !== environmentId ||
    account.providerInstanceId !== instanceId ||
    account.driverKind !== instanceConfig.driver ||
    account.providerKind !== kind ||
    route.driverKind !== instanceConfig.driver ||
    route.environmentId !== environmentId ||
    route.providerInstanceId !== instanceId
  )
    return yield* unavailable();
  if (
    isManagedChatGptCodex(instanceConfig.driver, instanceConfig.config) ||
    isExternalOpenCodeConfig(instanceConfig.driver, instanceConfig.config)
  ) {
    // A managed ChatGPT sign-in or opaque external OpenCode server has its own identity.
    // Never report that a local credential slot is in effect for either one.
    if (
      !account.isDefaultMigrated ||
      account.credentialRevision !== 1 ||
      account.profilePath ||
      account.secretRef
    )
      return yield* unavailable();
    return Option.none();
  }
  return Option.some({ account, route });
});
