import {
  ProviderAccountError,
  type ProviderAccountExecutionBinding,
  type ProviderInstanceId,
  type ProviderAccountsAddInput,
  type ProviderAccountsAddResult,
  type ProviderAccountsListInput,
  type ProviderAccountsListResult,
  type ProviderAccountsRefreshQuotaInput,
  type ProviderAccountsRefreshQuotaResult,
  type ProviderAccountsRemoveInput,
  type ProviderAccountsRemoveResult,
  type ProviderAccountsSwitchInput,
  type ProviderAccountsSwitchResult,
  type ProviderAccountsUpdateInput,
  type ProviderAccountsUpdateResult,
  type ProviderAccountsValidateInput,
  type ProviderAccountsValidateResult,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ServerSettings from "../../serverSettings.ts";
import { deriveProviderInstanceConfigMap } from "../ProviderInstanceRegistryHydration.ts";
import { legacyAccountEnvironmentId, readLegacyAccountRoute } from "./LegacyAccountRoute.ts";
import { computeCooldownUntilMs, resolveFailoverPolicy } from "./ProviderAccountFailover.ts";
import * as ProviderAccountStore from "./ProviderAccountStore.ts";

export interface ProviderAccountServiceShape {
  readonly listAccounts: (
    input: ProviderAccountsListInput,
  ) => Effect.Effect<ProviderAccountsListResult, ProviderAccountError>;

  readonly addAccount: (
    input: ProviderAccountsAddInput,
  ) => Effect.Effect<ProviderAccountsAddResult, ProviderAccountError>;

  readonly validateAccount: (
    input: ProviderAccountsValidateInput,
  ) => Effect.Effect<ProviderAccountsValidateResult, ProviderAccountError>;

  readonly updateAccount: (
    input: ProviderAccountsUpdateInput,
  ) => Effect.Effect<ProviderAccountsUpdateResult, ProviderAccountError>;

  readonly removeAccount: (
    input: ProviderAccountsRemoveInput,
  ) => Effect.Effect<ProviderAccountsRemoveResult, ProviderAccountError>;

  readonly switchAccount: (
    input: ProviderAccountsSwitchInput,
  ) => Effect.Effect<ProviderAccountsSwitchResult, ProviderAccountError>;

  readonly refreshQuota: (
    input: ProviderAccountsRefreshQuotaInput,
  ) => Effect.Effect<ProviderAccountsRefreshQuotaResult, ProviderAccountError>;

  /** Records the launch-time `(accountId, credentialRevision)` binding for a running thread. */
  readonly bindThreadExecution: (input: {
    readonly threadId: ThreadId;
    readonly instanceId: ProviderInstanceId;
    readonly persist?: boolean;
  }) => Effect.Effect<Option.Option<ProviderAccountExecutionBinding>, ProviderAccountError>;

  readonly saveThreadExecutionBinding: (
    threadId: ThreadId,
    binding: ProviderAccountExecutionBinding,
  ) => Effect.Effect<void, ProviderAccountError>;

  readonly getThreadExecutionBinding: (
    threadId: ThreadId,
  ) => Effect.Effect<Option.Option<ProviderAccountExecutionBinding>, ProviderAccountError>;

  readonly failureRetryAt: (
    binding: ProviderAccountExecutionBinding,
    retryAtMs?: number,
  ) => Effect.Effect<number | undefined, ProviderAccountError>;
  readonly changes: Stream.Stream<void>;
}

export class ProviderAccountService extends Context.Service<
  ProviderAccountService,
  ProviderAccountServiceShape
>()("t3/provider/accounts/ProviderAccountService") {}

// Keep the previous protocol decodable for older clients. Listing used to enroll ordinary
// connections and run deferred credential cleanup; even a stale client's list must be inert.
const retired = (input: { readonly instanceId: ProviderInstanceId }) =>
  Effect.fail(
    new ProviderAccountError({
      code: "unsupported-operation",
      instanceId: input.instanceId,
      detail:
        "Backup account pools have been retired. Add a separate Agent connection in Settings instead.",
    }),
  );

const make = Effect.gen(function* () {
  const store = yield* ProviderAccountStore.ProviderAccountStore;
  const settings = yield* ServerSettings.ServerSettingsService;

  const bindThreadExecution: ProviderAccountServiceShape["bindThreadExecution"] = Effect.fn(
    "ProviderAccountService.bindThreadExecution",
  )(function* (input) {
    const config = yield* settings.getSettings.pipe(
      Effect.map((value) => deriveProviderInstanceConfigMap(value)[input.instanceId]),
      Effect.mapError(
        () =>
          new ProviderAccountError({
            code: "persistence-error",
            detail: "Could not resolve the provider connection.",
          }),
      ),
    );
    if (!config) return Option.none();
    const selected = yield* readLegacyAccountRoute(
      store,
      yield* legacyAccountEnvironmentId,
      input.instanceId,
      config,
    );
    if (Option.isNone(selected)) return Option.none();
    const { account, route } = selected.value;
    const binding: ProviderAccountExecutionBinding = {
      accountId: account.id,
      credentialRevision: account.credentialRevision,
      providerInstanceId: input.instanceId,
      driverKind: config.driver,
      boundAt: DateTime.formatIso(yield* DateTime.now),
      routeVersion: route.version,
      managed: !account.isDefaultMigrated || !!account.profilePath || !!account.secretRef,
    };
    if (input.persist !== false) yield* store.upsertThreadBinding(input.threadId, binding);
    return Option.some(binding);
  });

  const failureRetryAt: ProviderAccountServiceShape["failureRetryAt"] = Effect.fn(
    "ProviderAccountService.failureRetryAt",
  )(function* (binding, retryAtMs) {
    const route = yield* store.getRoute(
      yield* legacyAccountEnvironmentId,
      binding.providerInstanceId,
    );
    if (Option.isNone(route)) return;
    const nowMs = yield* Clock.currentTimeMillis;
    const quota = Option.getOrUndefined(
      yield* store.getQuotaForRevision(binding.accountId, binding.credentialRevision),
    );
    const known =
      quota?.state === "rate-limited"
        ? (quota.retryAtMs ?? (quota.resetAt ? Date.parse(quota.resetAt) : undefined))
        : undefined;
    return computeCooldownUntilMs({
      nowMs,
      retryAtMs: retryAtMs !== undefined && retryAtMs > nowMs ? retryAtMs : known,
      policy: resolveFailoverPolicy(route.value),
    });
  });

  return ProviderAccountService.of({
    listAccounts: Effect.fn("ProviderAccountService.listAccounts")(() =>
      Effect.succeed({ instances: [] }),
    ),
    addAccount: retired,
    validateAccount: retired,
    updateAccount: retired,
    removeAccount: retired,
    switchAccount: retired,
    refreshQuota: retired,
    changes: Stream.never,
    bindThreadExecution,
    getThreadExecutionBinding: store.getThreadBinding,
    saveThreadExecutionBinding: store.upsertThreadBinding,
    failureRetryAt,
  });
});

export const layer = Layer.effect(ProviderAccountService, make);
