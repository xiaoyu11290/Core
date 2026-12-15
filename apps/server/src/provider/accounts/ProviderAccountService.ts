// @effect-diagnostics nodeBuiltinImport:off - Random account ID suffix uses node:crypto.
import * as NodeCrypto from "node:crypto";
import {
  EnvironmentId,
  ProviderAccountError,
  ProviderAccountId,
  ProviderInstanceId,
  type ProviderAccount,
  type ProviderAccountAuthMethod,
  type ProviderAccountExecutionBinding,
  type ProviderAccountFailoverEvent,
  type ProviderAccountFailoverReason,
  type RunId,
  type ProviderAccountQuotaSnapshot,
  type ProviderAccountRoute,
  type ProviderAccountsAddInput,
  type ProviderAccountsAddResult,
  type ProviderAccountsBeginSignInInput,
  type ProviderAccountsSignInInput,
  type ProviderAccountsSignInSession,
  type ProviderAccountsSubmitSignInCodeInput,
  type ProviderAccountsInstanceSummary,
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
  type ProviderAccountWithQuota,
  type ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  type ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as Semaphore from "effect/Semaphore";
import { HttpClient } from "effect/http";

import {
  assertManagedCodexUsesInstanceLogin,
  isManagedChatGptCodex,
  MANAGED_CODEX_ACCOUNT_NOTE,
} from "./ManagedCodexAccountBoundary.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ProviderInstanceRegistryMutator from "../ProviderInstanceRegistryMutator.ts";
import { deriveProviderInstanceConfigMap } from "../ProviderInstanceRegistryHydration.ts";
import * as ProviderRegistry from "../ProviderRegistry.ts";
import {
  buildAccountRuntimeInjection,
  capabilitiesForProvider,
  classifyProviderAccountKind,
  isDeepSeekGatewayConfig,
  prepareManagedAccountSlot,
  probeProviderAccountQuota,
  ProviderAccountProbeHooks,
  validateProviderAccount,
  validAccountTokenSnapshot,
  type AccountRuntimeInjection,
} from "./ProviderAccountAdapters.ts";
import {
  computeCooldownUntilMs,
  orderedBackups,
  usesIndependentAccount,
  quotaCooldown,
  quotaIsFresh,
  unavailableReason,
  resolveFailoverPolicy,
} from "./ProviderAccountFailover.ts";
import {
  managedAccountSlotPath,
  removeManagedAccountSlot,
  verifyManagedAccountSlot,
  writeManagedSlotFile,
} from "./ManagedAccountSlot.ts";
import { activateCommittedToken, prepareTokenFile } from "./ProviderAccountCredentialFile.ts";
import {
  makeProviderAccountSecretRef,
  readAccountSecret,
  removeAccountSecret,
  writeAccountSecret,
} from "./ProviderAccountSecretVault.ts";
import {
  makeCodexIdentityVerifier,
  managedCodexOAuth,
  readManagedCodexFile,
  managedCodexIdToken,
} from "./CodexManagedIdentity.ts";
import * as AntigravityInstallation from "../AntigravityInstallation.ts";
import {
  prepareAntigravityProfile,
  parseAntigravityAuthorizationUrl,
  buildAntigravityAcpSpawnInput,
} from "../antigravityAuthSupport.ts";
import {
  validateAntigravityCallbackUrl,
  forwardAntigravityCallback,
} from "../antigravityCallback.ts";
import { makeAntigravityAcpRuntime } from "../acp/AntigravityAcpSupport.ts";
import { runAccountSignInProcess } from "./ProviderAccountSignInProcess.ts";
import { executionQuota, needsQuotaRead, windowQuota } from "./ProviderAccountQuota.ts";
import * as ProviderAccountStore from "./ProviderAccountStore.ts";

export interface ProviderAccountServiceShape {
  readonly listAccounts: (
    input: ProviderAccountsListInput,
  ) => Effect.Effect<ProviderAccountsListResult, ProviderAccountError>;

  readonly addAccount: (
    input: ProviderAccountsAddInput,
  ) => Effect.Effect<ProviderAccountsAddResult, ProviderAccountError>;

  readonly beginSignIn: (
    input: ProviderAccountsBeginSignInInput,
    owner: string,
  ) => Effect.Effect<ProviderAccountsSignInSession, ProviderAccountError>;

  readonly getSignInSession: (
    input: ProviderAccountsSignInInput,
    owner: string,
  ) => Effect.Effect<ProviderAccountsSignInSession, ProviderAccountError>;

  readonly submitSignInCode: (
    input: ProviderAccountsSubmitSignInCodeInput,
    owner: string,
  ) => Effect.Effect<ProviderAccountsSignInSession, ProviderAccountError>;

  readonly cancelSignIn: (
    input: ProviderAccountsSignInInput,
    owner: string,
  ) => Effect.Effect<ProviderAccountsSignInSession, ProviderAccountError>;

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

  readonly refreshAfterTurn: (binding: ProviderAccountExecutionBinding) => Effect.Effect<void>;
  readonly refreshQuota: (
    input: ProviderAccountsRefreshQuotaInput,
  ) => Effect.Effect<ProviderAccountsRefreshQuotaResult, ProviderAccountError>;

  /** Returns the isolated runtime injection for the active account of `instanceId`, if any. */
  readonly resolveActiveInjection: (instanceId: ProviderInstanceId) => Effect.Effect<
    Option.Option<{
      readonly account: ProviderAccount;
      readonly injection: AccountRuntimeInjection;
    }>,
    ProviderAccountError
  >;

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
  readonly settleContinuation: (
    threadId: ThreadId,
    idempotencyKey: string,
  ) => Effect.Effect<void, ProviderAccountError>;
  readonly getRunFailover: (
    instanceId: ProviderInstanceId,
    threadId: ThreadId,
    runId: RunId,
  ) => Effect.Effect<ProviderAccountFailoverEvent | undefined, ProviderAccountError>;
  readonly changes: Stream.Stream<void>;
  readonly failover: (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly rootRunId: RunId;
    readonly binding: ProviderAccountExecutionBinding;
    readonly reason: ProviderAccountFailoverReason;
    readonly retryAtMs?: number | null;
    readonly exhaustedWindow?: "weekly" | "session" | undefined;
    readonly hasNativeHistory: boolean;
    readonly safeToResume: boolean;
  }) => Effect.Effect<ProviderAccountFailoverEvent | undefined, ProviderAccountError>;
}

export class ProviderAccountService extends Context.Service<
  ProviderAccountService,
  ProviderAccountServiceShape
>()("t3/provider/accounts/ProviderAccountService") {}

function generateAccountId(providerKind: string): ProviderAccountId {
  const shortHex = NodeCrypto.randomBytes(6).toString("hex");
  return ProviderAccountId.make(`${providerKind}-${shortHex}`);
}

function defaultAuthMethodForExistingInstance(
  providerKind: ReturnType<typeof classifyProviderAccountKind>,
  driverKind: ProviderDriverKind,
  config: unknown,
): ProviderAccountAuthMethod {
  if (providerKind === "deepseek" && isDeepSeekGatewayConfig(driverKind, config)) {
    return "api-key";
  }
  if (providerKind === "codex" || providerKind === "claude" || providerKind === "antigravity") {
    return "oauth";
  }
  return "cli-managed";
}

function defaultDisplayLabel(
  instanceId: ProviderInstanceId,
  instanceConfig: ProviderInstanceConfig,
): string {
  return instanceConfig.displayName?.trim() || `Default (${instanceId})`;
}

const make = Effect.gen(function* () {
  const serviceScope = yield* Effect.scope;
  const host = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const antigravityInstallation = yield* Effect.serviceOption(
    AntigravityInstallation.AntigravityInstallation,
  );
  const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
  const random = yield* Effect.serviceOption(SecureRandom.SecureRandom);

  const store = yield* ProviderAccountStore.ProviderAccountStore;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const digest = yield* Digest.Digest;
  const envIdentity = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironmentIdentity);
  const mutatorOpt = yield* Effect.serviceOption(
    ProviderInstanceRegistryMutator.ProviderInstanceRegistryMutator,
  );
  const providerRegistryOpt = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const probeHooksOpt = yield* Effect.serviceOption(ProviderAccountProbeHooks);
  const probeHooks: ProviderAccountProbeHooks["Service"] = Option.getOrElse(
    probeHooksOpt,
    () => ({}),
  );

  const verifyCodexIdentityToken =
    probeHooks.verifyCodexIdentityToken ?? (yield* makeCodexIdentityVerifier);

  // Serializes all account mutations and switches to prevent concurrent route/version races.
  const mutationLock = yield* Semaphore.make(1);
  const changes = yield* PubSub.sliding<void>(1);
  const manual = new Map<ProviderInstanceId, { epoch: number; pending: number }>();
  let automaticProbe:
    | { instanceId: ProviderInstanceId; cancel: Deferred.Deferred<void> }
    | undefined;
  const withPerson = <A, E>(instanceId: ProviderInstanceId, effect: Effect.Effect<A, E>) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const priority = manual.get(instanceId) ?? { epoch: 0, pending: 0 };
        manual.set(instanceId, priority);
        priority.epoch++;
        priority.pending++;
        if (automaticProbe?.instanceId === instanceId) {
          yield* Deferred.succeed(automaticProbe.cancel, undefined);
        }
        return yield* restore(mutationLock.withPermit(effect)).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              priority.pending--;
            }),
          ),
        );
      }),
    );

  const getEnvironmentId = Effect.gen(function* () {
    if (Option.isSome(envIdentity)) {
      return yield* envIdentity.value.getEnvironmentId.pipe(
        Effect.mapError(
          () =>
            new ProviderAccountError({
              code: "persistence-error",
              detail: "Could not determine the environment for this provider account.",
            }),
        ),
      );
    }
    return EnvironmentId.make("local");
  });

  const getConfigMap = (): Effect.Effect<ProviderInstanceConfigMap, ProviderAccountError> =>
    serverSettings.getSettings.pipe(
      Effect.map(deriveProviderInstanceConfigMap),
      Effect.mapError(
        () =>
          new ProviderAccountError({
            code: "persistence-error",
            detail: "Could not read server settings to resolve provider instances.",
          }),
      ),
    );

  const resolveInstanceEntry = Effect.fn("ProviderAccountService.resolveInstanceEntry")(function* (
    instanceId: ProviderInstanceId,
  ) {
    const map = yield* getConfigMap();
    const entry = map[instanceId];
    if (!entry) {
      return yield* new ProviderAccountError({
        code: "instance-not-found",
        instanceId,
        detail: `Provider instance '${instanceId}' was not found.`,
      });
    }
    if (isManagedChatGptCodex(entry.driver, entry.config)) {
      return yield* new ProviderAccountError({
        code: "unsupported-operation",
        instanceId,
        detail: MANAGED_CODEX_ACCOUNT_NOTE,
      });
    }
    const providerKind = classifyProviderAccountKind(entry.driver, entry.config);
    if (providerKind === null) {
      return yield* new ProviderAccountError({
        code: "unsupported-provider",
        instanceId,
        detail: `Provider instance '${instanceId}' (driver '${entry.driver}') does not support multi-account management.`,
      });
    }
    return {
      instanceId,
      config: entry,
      driverKind: entry.driver,
      providerKind,
      capabilities: capabilitiesForProvider(providerKind, entry.driver, entry.config),
    };
  });

  /**
   * Ensures every existing provider instance has a backward-compatible default migrated
   * account + route in SQLite without altering existing settings.json or thread history.
   */
  const ensureInstanceSeeded = Effect.fn("ProviderAccountService.ensureInstanceSeeded")(
    function* (input: {
      readonly environmentId: EnvironmentId;
      readonly instanceId: ProviderInstanceId;
      readonly config: ProviderInstanceConfig;
      readonly driverKind: ProviderDriverKind;
      readonly providerKind: NonNullable<ReturnType<typeof classifyProviderAccountKind>>;
    }) {
      const existingAccounts = yield* store.listAccountsByInstance(
        input.environmentId,
        input.instanceId,
      );
      const existingRoute = yield* store.getRoute(input.environmentId, input.instanceId);

      if (existingAccounts.length === 0 && Option.isNone(existingRoute)) {
        const seeded = yield* ProviderAccountStore.makeInitialMigratedAccount({
          environmentId: input.environmentId,
          instanceId: input.instanceId,
          driverKind: input.driverKind,
          providerKind: input.providerKind,
          label: defaultDisplayLabel(input.instanceId, input.config),
          authMethod: defaultAuthMethodForExistingInstance(
            input.providerKind,
            input.driverKind,
            input.config.config,
          ),
          profilePath: null,
        });
        yield* store.upsertAccount(seeded.account);
        yield* store.upsertRoute(seeded.route);
        return { accounts: [seeded.account], route: seeded.route };
      }

      if (Option.isNone(existingRoute)) {
        const now = DateTime.formatIso(yield* DateTime.now);
        const route: ProviderAccountRoute = {
          scopeKey: ProviderAccountStore.routeScopeKey(input.environmentId, input.instanceId),
          environmentId: input.environmentId,
          providerInstanceId: input.instanceId,
          driverKind: input.driverKind,
          activeAccountId: null,
          orderAccountIds: existingAccounts.map((a) => a.id),
          pausedAccountIds: existingAccounts
            .filter((account) => account.status === "paused")
            .map((account) => account.id),
          failoverPolicy: null,
          version: 1,
          updatedAt: now,
        };
        yield* store.upsertRoute(route);
        return { accounts: existingAccounts, route };
      }

      return { accounts: existingAccounts, route: existingRoute.value };
    },
  );

  const rebuildAndRefreshInstance = Effect.fn("ProviderAccountService.rebuildAndRefreshInstance")(
    function* (instanceId: ProviderInstanceId) {
      if (Option.isSome(mutatorOpt)) {
        yield* mutatorOpt.value.rebuild([instanceId]).pipe(Effect.ignoreCause);
      }
      if (Option.isSome(providerRegistryOpt)) {
        yield* providerRegistryOpt.value
          .refreshInstance(instanceId, { afterRebuild: Option.isSome(mutatorOpt) })
          .pipe(Effect.ignoreCause);
      }
    },
  );

  const provideAdapterServices = <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<
    A,
    E,
    Exclude<
      R,
      | FileSystem.FileSystem
      | Path.Path
      | HttpClient.HttpClient
      | Digest.Digest
      | ServerSecretStore.ServerSecretStore
      | ProviderAccountProbeHooks
    >
  > =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provideService(Digest.Digest, digest),
      Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
      Effect.provideService(ProviderAccountProbeHooks, probeHooks),
    ) as never;

  // Called under the account mutation lock. Incomplete cleanup blocks reuse of the same ID,
  // and is retried on account management reads (indexed, bounded, no startup directory scan).
  const finishRemoval = Effect.fn("ProviderAccountService.finishRemoval")(function* (
    entry: ProviderAccountStore.PendingAccountRemoval,
  ) {
    if (Option.isSome(yield* store.getAccountById(entry.accountId))) {
      return yield* new ProviderAccountError({
        code: "slot-security-violation",
        detail: "Refusing to clean an active account.",
      });
    }
    if (entry.slotPath) {
      yield* provideAdapterServices(
        removeManagedAccountSlot({
          stateDir: serverConfig.stateDir,
          driverKind: entry.driverKind,
          accountId: entry.accountId,
          slotPath: entry.slotPath,
        }),
      );
    }
    if (entry.secretRevision !== null) {
      yield* secretStore
        .remove(
          makeProviderAccountSecretRef(entry.driverKind, entry.accountId, entry.secretRevision),
        )
        .pipe(
          Effect.mapError(
            () =>
              new ProviderAccountError({
                code: "secret-error",
                detail: "Could not remove the retired credential.",
              }),
          ),
        );
    }
    yield* store.finishRemoval(entry.accountId);
  });
  const deferredCleanup = (entry: ProviderAccountStore.PendingAccountRemoval) =>
    finishRemoval(entry).pipe(
      Effect.catch(() =>
        Effect.logWarning("Provider account removed; private storage cleanup deferred.", {
          accountId: entry.accountId,
        }),
      ),
    );

  // Entries are journaled before staging a new envelope. On recovery the committed database
  // reference determines the winner, whether we crashed before or after the route transaction.
  // The mutation lock serializes the reference check with account creation, rotation and removal.
  const cleanRevision = Effect.fn("ProviderAccountService.cleanRevision")(function* (
    entry: ProviderAccountStore.PendingRevision,
  ) {
    const ref = makeProviderAccountSecretRef(entry.driverKind, entry.accountId, entry.revision);
    const current = yield* store.getAccountById(entry.accountId);
    if (Option.isNone(current) || current.value.secretRef !== ref) {
      yield* secretStore.remove(ref).pipe(
        Effect.mapError(
          () =>
            new ProviderAccountError({
              code: "secret-error",
              detail: "Could not retire an unused credential revision.",
            }),
        ),
      );
    }
    yield* store.finishRevision(entry);
  });
  const reconcileRevision = (entry: ProviderAccountStore.PendingRevision) =>
    cleanRevision(entry).pipe(
      Effect.catch(() =>
        Effect.logWarning("Private credential cleanup deferred.", { accountId: entry.accountId }),
      ),
    );

  type Probe = Effect.Success<ReturnType<typeof probeProviderAccountQuota>>;
  type ProbeResult = {
    account: ProviderAccount;
    quota: ProviderAccountQuotaSnapshot;
    verified: boolean;
  };
  const probes = new Map<string, Fiber.Fiber<ProbeResult, ProviderAccountError>>();
  const probeSlots = yield* Semaphore.make(3);
  const isWindowAccount = (account: ProviderAccount) =>
    account.providerKind === "codex" || account.providerKind === "claude";

  const commitProbe = Effect.fn("ProviderAccountService.commitProbe")(function* (
    original: ProviderAccount,
    result: Probe,
    automatic: boolean,
  ) {
    const account = Option.getOrUndefined(yield* store.getAccountById(original.id));
    if (
      !account ||
      account.createdAt !== original.createdAt ||
      account.credentialRevision !== original.credentialRevision ||
      account.providerInstanceId !== original.providerInstanceId ||
      account.cooldownUntilMs !== original.cooldownUntilMs
    ) {
      return yield* new ProviderAccountError({
        code: "quota-probe-failed",
        detail: "The account changed while its quota was being checked. Please retry.",
      });
    }
    let quota = result.quota;
    const previous = Option.getOrUndefined(
      yield* store.getQuotaForRevision(account.id, account.credentialRevision),
    );
    const cooling = (account.cooldownUntilMs ?? 0) > Date.parse(quota.checkedAt);
    // A failed or partial read cannot refute a window the provider just exhausted.
    if (cooling && previous?.state === "rate-limited" && quota.state !== "stale-token") {
      const missing = previous.windows.filter(
        (w) =>
          w.usedPercent >= 100 &&
          w.resetsAt &&
          Date.parse(w.resetsAt) > Date.parse(quota.checkedAt) &&
          !quota.windows.some((next) => next.kind === w.kind),
      );
      if (
        missing.length ||
        (automatic && previous.source === "execution" && !quota.windows.length)
      ) {
        quota = windowQuota(
          account,
          quota.checkedAt,
          [...missing, ...quota.windows],
          previous.source ?? "execution",
          {
            rateLimited: true,
            retryAtMs: account.cooldownUntilMs!,
            ...(quota.errorMessage ? { errorMessage: quota.errorMessage } : {}),
          },
        );
      }
    }
    const updated: ProviderAccount = {
      ...account,
      ...(result.statusHint && account.status !== "paused" ? { status: result.statusHint } : {}),
      ...(result.identityUpdate
        ? { accountIdentity: { ...account.accountIdentity, ...result.identityUpdate } }
        : {}),
      ...(quota.state === "rate-limited" && quota.retryAtMs != null
        ? { cooldownUntilMs: quota.retryAtMs }
        : quota.state === "ok" && isWindowAccount(account) && (!automatic || !cooling)
          ? { cooldownUntilMs: null }
          : {}),
      updatedAt: quota.checkedAt,
    };
    yield* store.transaction(
      Effect.gen(function* () {
        yield* store.pruneStaleQuotas(account.id, account.credentialRevision);
        yield* store.upsertQuota(quota);
        yield* store.upsertAccount(updated);
      }),
    );
    yield* PubSub.publish(changes, undefined);
    return { account: updated, quota, verified: result.statusHint === "active" };
  });

  const runtimeQuota = Effect.fn("ProviderAccountService.runtimeQuota")(function* (
    account: ProviderAccount,
    binding: ProviderAccountExecutionBinding,
  ) {
    if (Option.isNone(providerRegistryOpt)) return;
    const provider = (yield* providerRegistryOpt.value.getProviders).find(
      (p) =>
        p.instanceId === account.providerInstanceId &&
        p.accountBinding?.accountId === account.id &&
        p.accountBinding.credentialRevision === account.credentialRevision,
    );
    const limits = provider?.usageLimits;
    if (
      !limits ||
      limits.unavailable ||
      limits.checkedAt <= binding.boundAt ||
      limits.checkedAt <= account.updatedAt ||
      !limits.windows.some((w) => w.kind === "session") ||
      !limits.windows.some((w) => w.kind === "weekly")
    )
      return;
    const quota = windowQuota(account, limits.checkedAt, limits.windows, "provider-runtime");
    if (
      quota.windows.length === limits.windows.length &&
      quotaIsFresh(quota, yield* Clock.currentTimeMillis)
    )
      return quota;
  });

  const probeAccount = Effect.fn("ProviderAccountService.probeAccount")(function* (
    account: ProviderAccount,
    instanceConfig: ProviderInstanceConfig,
    trigger?: "reset" | ProviderAccountExecutionBinding,
  ) {
    const key = `${account.id}:${account.credentialRevision}:${account.cooldownUntilMs}`;
    const pending = probes.get(key);
    if (pending) {
      const shared = yield* Fiber.join(pending);
      // A passive runtime update cannot verify credentials for a concurrent manual check.
      if (trigger || shared.quota.source !== "provider-runtime") return shared;
      const followUp = probes.get(key);
      if (followUp) return yield* Fiber.join(followUp);
    }
    const work = Effect.gen(function* () {
      const read = provideAdapterServices(probeProviderAccountQuota({ account, instanceConfig }));
      if (!isWindowAccount(account)) {
        return yield* read.pipe(
          Effect.timeoutOrElse({
            duration: "14 seconds",
            orElse: () =>
              Effect.fail(
                new ProviderAccountError({
                  code: "quota-probe-failed",
                  detail: "Account quota check timed out. Please retry.",
                }),
              ),
          }),
          Effect.flatMap((result) => commitProbe(account, result, false)),
          mutationLock.withPermit,
        );
      }
      const runtime =
        trigger && trigger !== "reset" ? yield* runtimeQuota(account, trigger) : undefined;
      const result: Probe | undefined = runtime ? { quota: runtime } : undefined;
      const response =
        result ??
        (yield* read.pipe(
          Effect.timeoutOrElse({
            duration: "14 seconds",
            orElse: () =>
              DateTime.now.pipe(
                Effect.map((at) => ({
                  quota: windowQuota(account, DateTime.formatIso(at), [], "timeout", {
                    errorMessage: "Quota check timed out.",
                  }),
                })),
              ),
          }),
          probeSlots.withPermit,
        ));
      return yield* commitProbe(
        account,
        response,
        trigger !== undefined && trigger !== "reset",
      ).pipe(mutationLock.withPermit);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          probes.delete(key);
        }),
      ),
      Effect.forkIn(serviceScope, { uninterruptible: false }),
    );
    const fiber = yield* work;
    probes.set(key, fiber);
    return yield* Fiber.join(fiber);
  });

  const inBackground = <A>(work: Effect.Effect<A, ProviderAccountError>) =>
    work.pipe(
      Effect.catch(() => Effect.logWarning("Could not refresh provider account quota.")),
      Effect.forkIn(serviceScope, { uninterruptible: false }),
      Effect.asVoid,
    );

  const readIfExpired = Effect.fn("ProviderAccountService.readIfExpired")(function* (
    account: ProviderAccount,
    config: ProviderInstanceConfig,
    quota: ProviderAccountQuotaSnapshot | undefined,
  ) {
    if (
      isWindowAccount(account) &&
      account.profilePath &&
      account.status !== "paused" &&
      needsQuotaRead(quota, account, yield* Clock.currentTimeMillis)
    ) {
      yield* inBackground(probeAccount(account, config, "reset"));
    }
  });

  const refreshAfterTurn: ProviderAccountServiceShape["refreshAfterTurn"] = (binding) =>
    inBackground(
      Effect.gen(function* () {
        const account = Option.getOrUndefined(yield* store.getAccountById(binding.accountId));
        if (
          !account ||
          !isWindowAccount(account) ||
          !account.profilePath ||
          account.status === "paused" ||
          account.providerInstanceId !== binding.providerInstanceId ||
          account.credentialRevision !== binding.credentialRevision
        )
          return;
        const config = (yield* getConfigMap())[binding.providerInstanceId];
        if (config) yield* probeAccount(account, config, binding);
      }),
    );

  const listAccounts: ProviderAccountServiceShape["listAccounts"] = Effect.fn(
    "ProviderAccountService.listAccounts",
  )(function* (input) {
    const environmentId = yield* getEnvironmentId;
    const map = yield* getConfigMap();
    const entries = Object.entries(map).flatMap(([rawId, config]) => {
      const instanceId = ProviderInstanceId.make(rawId);
      if (input.instanceId !== undefined && instanceId !== input.instanceId) return [];
      if (input.driverKind !== undefined && config.driver !== input.driverKind) return [];
      const providerKind = classifyProviderAccountKind(config.driver, config.config);
      if (providerKind === null) return [];
      return [{ instanceId, config, driverKind: config.driver, providerKind }];
    });

    if (input.instanceId !== undefined && entries.length === 0) {
      // Trigger clear instance-not-found or unsupported-provider error.
      yield* resolveInstanceEntry(input.instanceId);
    }

    const includeQuotas = input.includeQuotas !== false;
    const binding =
      input.threadId === undefined
        ? undefined
        : Option.getOrUndefined(yield* store.getThreadBinding(input.threadId));
    const instances: Array<ProviderAccountsInstanceSummary> = [];
    for (const entry of entries) {
      // Listing a ChatGPT-only instance must never create a competing CLI account route.
      if (isManagedChatGptCodex(entry.driverKind, entry.config.config)) continue;
      const { accounts, route } = yield* mutationLock.withPermit(
        store
          .pendingRemovals({
            scope: ProviderAccountStore.routeScopeKey(environmentId, entry.instanceId),
          })
          .pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, deferredCleanup, { discard: true })),
            Effect.andThen(
              store.pendingRevisions(
                ProviderAccountStore.routeScopeKey(environmentId, entry.instanceId),
              ),
            ),
            Effect.flatMap((rows) => Effect.forEach(rows, reconcileRevision, { discard: true })),
            Effect.andThen(ensureInstanceSeeded({ environmentId, ...entry })),
          ),
      );
      const pausedSet = new Set(route.pausedAccountIds);
      const orderIndex = new Map(route.orderAccountIds.map((id, idx) => [id, idx] as const));
      const orderedAccounts = [...accounts].toSorted((a, b) => {
        const ia = orderIndex.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const ib = orderIndex.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        return ia !== ib ? ia - ib : a.createdAt.localeCompare(b.createdAt);
      });

      const withQuota: Array<ProviderAccountWithQuota> = [];
      for (const account of orderedAccounts) {
        const quotaOpt = includeQuotas
          ? yield* store.getQuotaForRevision(account.id, account.credentialRevision)
          : Option.none<ProviderAccountQuotaSnapshot>();
        if (Option.isSome(quotaOpt) && !pausedSet.has(account.id))
          yield* readIfExpired(account, entry.config, quotaOpt.value);
        withQuota.push({
          account,
          quota: Option.getOrNull(quotaOpt),
          isActive: route.activeAccountId === account.id,
          isPaused: pausedSet.has(account.id),
        });
      }

      instances.push({
        instanceId: entry.instanceId,
        ...(binding?.providerInstanceId === entry.instanceId &&
        binding.driverKind === entry.driverKind
          ? { threadAccountId: binding.accountId }
          : {}),
        driverKind: entry.driverKind,
        providerKind: entry.providerKind,
        capabilities: capabilitiesForProvider(
          entry.providerKind,
          entry.driverKind,
          entry.config.config,
        ),
        route,
        accounts: withQuota,
        recentFailovers: yield* store.recentFailovers(route.scopeKey),
      });
    }

    return { instances };
  });

  const addAccount = (
    input: ProviderAccountsAddInput,
    signedIn?: {
      readonly driverKind: ProviderDriverKind;
      readonly profilePath?: string;
      readonly reconnect?: { readonly accountId: ProviderAccountId; readonly revision: number };
    },
  ) =>
    withPerson(
      input.instanceId,
      Effect.gen(function* () {
        const environmentId = yield* getEnvironmentId;
        const resolved = yield* resolveInstanceEntry(input.instanceId);
        if (resolved.providerKind === "codex" && input.managedClientId !== undefined) {
          return yield* new ProviderAccountError({
            code: "unsupported-operation",
            instanceId: input.instanceId,
            detail: MANAGED_CODEX_ACCOUNT_NOTE,
          });
        }
        if (
          !resolved.capabilities.canAddAccount ||
          (signedIn && signedIn.driverKind !== resolved.driverKind)
        ) {
          return yield* new ProviderAccountError({
            code: "unsupported-operation",
            instanceId: input.instanceId,
            detail:
              resolved.capabilities.notes ??
              `Adding managed accounts is not supported for '${input.instanceId}'.`,
          });
        }

        const { accounts, route: currentRoute } = yield* ensureInstanceSeeded({
          environmentId,
          instanceId: resolved.instanceId,
          config: resolved.config,
          driverKind: resolved.driverKind,
          providerKind: resolved.providerKind,
        });

        const accountId = input.accountId ?? generateAccountId(resolved.providerKind);
        const pendingRemovals = yield* store.pendingRemovals({ id: accountId });
        const scope = ProviderAccountStore.routeScopeKey(environmentId, resolved.instanceId);
        for (const pending of pendingRemovals) {
          if (pending.scope !== scope)
            return yield* new ProviderAccountError({
              code: "account-already-exists",
              detail: "Account ID is reserved for pending cleanup.",
            });
          yield* finishRemoval(pending);
        }
        const existing = yield* store.getAccountById(accountId);
        if (Option.isSome(existing)) {
          return yield* new ProviderAccountError({
            code: "account-already-exists",
            instanceId: input.instanceId,
            accountId,
            detail: `Account '${accountId}' already exists.`,
          });
        }

        const secretPayload =
          input.apiKey || input.tokenSnapshotJson || input.managedClientId
            ? {
                ...(input.apiKey ? { apiKey: input.apiKey } : {}),
                ...(input.tokenSnapshotJson ? { tokenSnapshotJson: input.tokenSnapshotJson } : {}),
                ...(input.managedClientId ? { managedClientId: input.managedClientId } : {}),
              }
            : undefined;

        if (input.authMethod === "profile-dir" && !input.sourceProfilePath?.trim()) {
          return yield* new ProviderAccountError({
            code: "invalid-input",
            accountId,
            detail: "Select a profile directory for this account.",
          });
        }
        // Journal the exact Core-owned resources before any credential or profile write. The
        // external profile supplied by a person must never be a cleanup target.
        const slotPath =
          input.authMethod === "profile-dir"
            ? null
            : (yield* provideAdapterServices(
                managedAccountSlotPath(serverConfig.stateDir, resolved.driverKind, accountId),
              )).slot;
        if (slotPath !== null) {
          const occupied = yield* fs.exists(slotPath).pipe(
            Effect.mapError(
              () =>
                new ProviderAccountError({
                  code: "slot-security-violation",
                  accountId,
                  detail: "Could not verify that the new account slot is unused.",
                }),
            ),
          );
          if (occupied && signedIn?.profilePath === slotPath) {
            yield* provideAdapterServices(
              verifyManagedAccountSlot({
                stateDir: serverConfig.stateDir,
                driverKind: resolved.driverKind,
                accountId,
                slotPath,
              }),
            );
          } else if (occupied || signedIn?.profilePath !== undefined) {
            return yield* new ProviderAccountError({
              code: "slot-security-violation",
              accountId,
              detail: "Account directory already exists; choose a new account ID.",
            });
          }
        }
        yield* store.enqueueRemoval({
          accountId,
          driverKind: resolved.driverKind,
          scope,
          slotPath,
          secretRevision: secretPayload ? 1 : null,
        });

        let secretRef: string | null = null;
        if (secretPayload) {
          secretRef = yield* writeAccountSecret({
            driverKind: resolved.driverKind,
            accountId,
            revision: 1,
            payload: secretPayload,
          }).pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore));
        }

        const prepared =
          signedIn?.profilePath && !secretPayload
            ? { profilePath: signedIn.profilePath }
            : yield* provideAdapterServices(
                prepareManagedAccountSlot({
                  stateDir: serverConfig.stateDir,
                  driverKind: resolved.driverKind,
                  providerKind: resolved.providerKind,
                  instanceConfig: resolved.config,
                  accountId,
                  authMethod: input.authMethod,
                  ...(input.sourceProfilePath
                    ? { sourceProfilePath: input.sourceProfilePath }
                    : {}),
                  ...(secretPayload ? { secretPayload } : {}),
                }),
              );

        const now = DateTime.formatIso(yield* DateTime.now);
        const initialStatus =
          secretPayload || input.authMethod === "profile-dir" ? "active" : "needs-reauth";
        let account: ProviderAccount = {
          id: accountId,
          environmentId,
          driverKind: resolved.driverKind,
          providerKind: resolved.providerKind,
          providerInstanceId: resolved.instanceId,
          label: input.label,
          authMethod: input.authMethod,
          profilePath: prepared.profilePath,
          secretRef,
          credentialRevision: 1,
          accountIdentity: input.identityHint
            ? Object.fromEntries(
                Object.entries(input.identityHint).filter(
                  ([key]) => key !== "codexVerifiedIdentityHash",
                ),
              )
            : null,
          status: initialStatus,
          cooldownUntilMs: null,
          isDefaultMigrated: false,
          createdAt: now,
          updatedAt: now,
        };
        let verifiedQuota: ProviderAccountQuotaSnapshot | undefined;
        const harnessProfile =
          account.driverKind === "acpRegistry" &&
          account.providerKind === "deepseek" &&
          input.authMethod === "profile-dir";
        if (signedIn || harnessProfile) {
          const validate = provideAdapterServices(
            validateProviderAccount({
              account,
              instanceConfig: resolved.config,
              verifyAccount: true,
            }),
          );
          const outcome = yield* validate.pipe(Effect.timeoutOption("20 seconds"), Effect.option);
          const verified = Option.flatten(outcome);
          if (
            Option.isNone(verified) ||
            !verified.value.valid ||
            verified.value.status !== "active"
          ) {
            if (secretRef) {
              yield* removeAccountSecret(secretRef).pipe(
                Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
                Effect.ignore,
              );
            }
            return yield* new ProviderAccountError({
              code: "invalid-input",
              instanceId: input.instanceId,
              detail: "The provider could not verify this account.",
            });
          }
          verifiedQuota = verified.value.quota;
          account = {
            ...account,
            status: "active",
            accountIdentity: verified.value.identity ?? null,
          };

          if (signedIn && managedCodexOAuth(account)) {
            const candidates = accounts.filter(managedCodexOAuth);
            const reconnect = signedIn.reconnect;
            const target = reconnect
              ? candidates.find((a) => a.id === reconnect.accountId)
              : undefined;
            const invalid = (detail: string) =>
              new ProviderAccountError({
                code: "invalid-input",
                instanceId: input.instanceId,
                detail,
              });
            if (reconnect && (!target || target.credentialRevision !== reconnect.revision)) {
              return yield* invalid(
                "The selected account changed during sign-in. No account was updated.",
              );
            }
            const readFile = (row: ProviderAccount) =>
              provideAdapterServices(readManagedCodexFile(serverConfig.stateDir, row));
            const freshFile = yield* readFile(account);
            const token = managedCodexIdToken(freshFile);
            const fingerprint = token
              ? yield* verifyCodexIdentityToken(token, false, verified.value.identity?.subjectHash)
              : undefined;
            let matched: ProviderAccount | undefined;
            let unresolved = false;
            for (const old of target ? [target] : candidates) {
              if (!fingerprint) {
                unresolved = true;
                break;
              }
              // Older rows had no trusted persisted identity. Only a signed token in a
              // verified managed slot can establish continuity, never a user-supplied hint.
              let prior = old.accountIdentity?.codexVerifiedIdentityHash;
              if (!prior) {
                const file = yield* readFile(old);
                const historicalToken = managedCodexIdToken(file);
                if (historicalToken) prior = yield* verifyCodexIdentityToken(historicalToken, true);
              }
              if (!prior) {
                unresolved = true;
                continue;
              }
              if (prior !== fingerprint) continue;
              if (matched)
                return yield* invalid(
                  "More than one saved account matches. Sign in again from the specific account row.",
                );
              matched = old;
            }
            if (reconnect && !matched) {
              return yield* invalid(
                "Could not confirm the same Codex user and workspace. The saved account was not changed.",
              );
            }
            if (!reconnect && !matched && unresolved) {
              return yield* invalid(
                "A saved Codex identity could not be verified. No duplicate was created. Check the connection and use Sign in again on the saved account.",
              );
            }
            if (fingerprint)
              account = {
                ...account,
                accountIdentity: {
                  ...account.accountIdentity,
                  codexVerifiedIdentityHash: fingerprint,
                },
              };
            if (matched && freshFile !== undefined) {
              const previousFile = yield* readFile(matched);
              const restored: ProviderAccount = {
                ...matched,
                accountIdentity: { ...matched.accountIdentity, ...account.accountIdentity },
                credentialRevision: matched.credentialRevision + 1,
                status: currentRoute.pausedAccountIds.includes(matched.id) ? "paused" : "active",
                cooldownUntilMs: null,
                updatedAt: now,
              };
              const write = (content: string) =>
                provideAdapterServices(
                  writeManagedSlotFile({
                    stateDir: serverConfig.stateDir,
                    driverKind: matched!.driverKind,
                    accountId: matched!.id,
                    slotPath: matched!.profilePath!,
                    relativePath: "auth.json",
                    content,
                  }),
                );
              yield* write(freshFile);
              yield* store
                .transaction(
                  store
                    .upsertAccount(restored)
                    .pipe(
                      Effect.andThen(
                        store.pruneStaleQuotas(restored.id, restored.credentialRevision),
                      ),
                    ),
                )
                .pipe(
                  Effect.onError(() =>
                    previousFile !== undefined
                      ? write(previousFile).pipe(Effect.asVoid, Effect.orDie)
                      : fs.remove(path.join(restored.profilePath!, "auth.json")).pipe(Effect.orDie),
                  ),
                );
              if (currentRoute.activeAccountId === restored.id)
                yield* rebuildAndRefreshInstance(resolved.instanceId);
              return { account: restored, route: currentRoute };
            }
          } else if (signedIn?.reconnect) {
            return yield* new ProviderAccountError({
              code: "invalid-input",
              detail: "This sign-in cannot restore a managed Codex OAuth account.",
            });
          }
        }

        const shouldActivate = input.activate === true || currentRoute.activeAccountId === null;
        const nextOrder = currentRoute.orderAccountIds.includes(accountId)
          ? currentRoute.orderAccountIds
          : [...currentRoute.orderAccountIds, accountId];
        const nextRoute: ProviderAccountRoute = {
          ...currentRoute,
          activeAccountId: shouldActivate ? accountId : currentRoute.activeAccountId,
          orderAccountIds: nextOrder,
          version: currentRoute.version + 1,
          updatedAt: now,
        };
        // A rejected/interrupted add keeps its reservation. Management reads or same-ID
        // retry clean only the verified slot/envelope before the ID can be reused.
        yield* store.transaction(
          store
            .upsertAccount(account)
            .pipe(
              Effect.andThen(verifiedQuota ? store.upsertQuota(verifiedQuota) : Effect.void),
              Effect.andThen(store.upsertRoute(nextRoute)),
              Effect.andThen(store.finishRemoval(accountId)),
            ),
        );

        if (shouldActivate) {
          yield* rebuildAndRefreshInstance(resolved.instanceId);
        }

        return {
          account,
          route: nextRoute,
          ...(prepared.loginInstruction ? { loginInstruction: prepared.loginInstruction } : {}),
        };
      }),
    );

  const validateAccount: ProviderAccountServiceShape["validateAccount"] = Effect.fn(
    "ProviderAccountService.validateAccount",
  )(
    function* (input) {
      const resolved = yield* resolveInstanceEntry(input.instanceId);
      const accountOpt = yield* store.getAccountById(input.accountId);
      if (Option.isNone(accountOpt) || accountOpt.value.providerInstanceId !== input.instanceId) {
        return yield* new ProviderAccountError({
          code: "account-not-found",
          instanceId: input.instanceId,
          accountId: input.accountId,
          detail: `Account '${input.accountId}' not found on instance '${input.instanceId}'.`,
        });
      }
      const account = accountOpt.value;
      if (
        (account.providerKind === "codex" && probeHooks.probeCodex) ||
        (account.providerKind === "claude" && probeHooks.probeClaude)
      ) {
        const checked = yield* probeAccount(account, resolved.config);
        return {
          account: checked.account,
          valid: checked.verified,
          ...(!checked.verified
            ? { reason: checked.quota.errorMessage ?? "Account verification was unavailable." }
            : {}),
        };
      }
      return yield* mutationLock.withPermit(
        Effect.gen(function* () {
          const current = yield* store.getAccountById(input.accountId);
          if (Option.isNone(current) || current.value.providerInstanceId !== input.instanceId) {
            return yield* new ProviderAccountError({
              code: "account-not-found",
              detail: "Account no longer available.",
            });
          }
          const account = current.value;
          const outcome = yield* provideAdapterServices(
            validateProviderAccount({
              account,
              instanceConfig: resolved.config,
              ...(managedCodexOAuth(account) ? { verifyAccount: true } : {}),
            }),
          );
          const now = DateTime.formatIso(yield* DateTime.now);
          const updated: ProviderAccount = {
            ...account,
            status:
              (outcome.status === "unknown" && !outcome.quota) || account.status === "paused"
                ? account.status
                : outcome.status,
            accountIdentity: outcome.identity
              ? { ...account.accountIdentity, ...outcome.identity }
              : account.accountIdentity,
            updatedAt: now,
          };
          yield* store.transaction(
            Effect.gen(function* () {
              yield* store.upsertAccount(updated);
              if (outcome.quota) yield* store.upsertQuota(outcome.quota);
              if (managedCodexOAuth(account) && outcome.valid && outcome.status === "active") {
                const oldQuota = yield* store.getQuotaForRevision(
                  account.id,
                  account.credentialRevision,
                );
                if (Option.isSome(oldQuota) && oldQuota.value.state === "stale-token") {
                  yield* store.deleteAllQuotasForAccount(account.id);
                }
              }
            }),
          );
          yield* PubSub.publish(changes, undefined);
          return {
            account: updated,
            valid: outcome.valid,
            ...(outcome.reason ? { reason: outcome.reason } : {}),
          };
        }),
      );
    },
    Effect.timeoutOrElse({
      duration: "18 seconds",
      orElse: () =>
        Effect.fail(
          new ProviderAccountError({
            code: "validation-failed",
            detail: "Account verification timed out. Please retry.",
          }),
        ),
    }),
  );

  const updateAccount: ProviderAccountServiceShape["updateAccount"] = (input) =>
    withPerson(
      input.instanceId,
      Effect.gen(function* () {
        const environmentId = yield* getEnvironmentId;
        const resolved = yield* resolveInstanceEntry(input.instanceId);
        const { accounts, route: currentRoute } = yield* ensureInstanceSeeded({
          environmentId,
          instanceId: resolved.instanceId,
          config: resolved.config,
          driverKind: resolved.driverKind,
          providerKind: resolved.providerKind,
        });

        const now = DateTime.formatIso(yield* DateTime.now);
        let updatedAccount: ProviderAccount | undefined;
        let stagedSecret: string | undefined;
        const revisions: ProviderAccountStore.PendingRevision[] = [];
        let nativeActivationId: string | undefined;

        let nextOrder = [...currentRoute.orderAccountIds];
        let nextPaused = new Set(currentRoute.pausedAccountIds);
        let nextActiveId = currentRoute.activeAccountId;
        let nextFailoverPolicy = currentRoute.failoverPolicy ?? null;
        let shouldRebuild = false;

        if (input.orderAccountIds !== undefined) {
          const validIds = new Set(accounts.map((a) => a.id));
          for (const id of input.orderAccountIds) {
            if (!validIds.has(id)) {
              return yield* new ProviderAccountError({
                code: "account-not-found",
                instanceId: input.instanceId,
                accountId: id,
                detail: `Cannot order unknown account '${id}' on instance '${input.instanceId}'.`,
              });
            }
          }
          const deduped = Array.from(new Set(input.orderAccountIds));
          const missing = accounts.map((a) => a.id).filter((id) => !deduped.includes(id));
          nextOrder = [...deduped, ...missing];
        }

        if (input.failoverPolicy !== undefined) {
          nextFailoverPolicy = input.failoverPolicy;
        }

        if (input.accountId !== undefined) {
          const targetOpt = yield* store.getAccountById(input.accountId);
          if (
            Option.isNone(targetOpt) ||
            targetOpt.value.providerInstanceId !== input.instanceId ||
            targetOpt.value.environmentId !== environmentId
          ) {
            return yield* new ProviderAccountError({
              code: "account-not-found",
              instanceId: input.instanceId,
              accountId: input.accountId,
              detail: `Account '${input.accountId}' not found on instance '${input.instanceId}'.`,
            });
          }
          let target = targetOpt.value;
          const rotatingCredentials =
            input.apiKey !== undefined || input.tokenSnapshotJson !== undefined;
          let nextRevision = target.credentialRevision;
          let nextSecretRef = target.secretRef ?? null;

          if (rotatingCredentials) {
            nextRevision = target.credentialRevision + 1;
            const supersededSecret = target.secretRef;
            const previous = supersededSecret
              ? Option.getOrUndefined(
                  yield* readAccountSecret(supersededSecret, target.id).pipe(
                    Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
                  ),
                )
              : undefined;
            if (previous?.nativeActivationId && previous.tokenSnapshotJson) {
              yield* activateCommittedToken(
                target,
                previous.nativeActivationId,
                previous.tokenSnapshotJson,
              );
            }
            if (input.tokenSnapshotJson !== undefined) {
              if (!validAccountTokenSnapshot(input.tokenSnapshotJson))
                return yield* new ProviderAccountError({
                  code: "invalid-input",
                  accountId: target.id,
                  detail: "Expected a nonempty token snapshot object.",
                });
              nativeActivationId = yield* provideAdapterServices(
                prepareTokenFile(serverConfig.stateDir, target),
              );
            }
            const { nativeActivationId: _lastActivation, ...previousFields } = previous ?? {};
            const payload = {
              ...previousFields,
              ...(input.apiKey !== undefined ? { apiKey: input.apiKey } : {}),
              ...(input.tokenSnapshotJson !== undefined
                ? { tokenSnapshotJson: input.tokenSnapshotJson }
                : {}),
              ...(nativeActivationId ? { nativeActivationId } : {}),
            };
            if (target.authMethod === "api-key" && !payload.apiKey?.trim())
              return yield* new ProviderAccountError({
                code: "invalid-input",
                accountId: target.id,
                detail: "Expected a nonempty API key.",
              });
            const journal = (revision: number): ProviderAccountStore.PendingRevision => ({
              accountId: target.id,
              driverKind: target.driverKind,
              scope: currentRoute.scopeKey,
              revision,
            });
            revisions.push(journal(nextRevision));
            if (target.secretRef) revisions.push(journal(target.credentialRevision));
            yield* store.transaction(
              Effect.forEach(revisions, store.enqueueRevision, { discard: true }),
            );
            nextSecretRef = yield* writeAccountSecret({
              driverKind: resolved.driverKind,
              accountId: target.id,
              revision: nextRevision,
              payload,
            }).pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore));
            stagedSecret = nextSecretRef;
            if (currentRoute.activeAccountId === target.id) {
              shouldRebuild = true;
            }
          }

          if (input.paused === true) {
            nextPaused.add(target.id);
            if (nextActiveId === target.id) {
              // A pause must never implicitly charge a different identity. Let the person choose.
              nextActiveId = null;
              shouldRebuild = true;
            }
          } else if (input.paused === false) {
            nextPaused.delete(target.id);
          }

          target = {
            ...target,
            ...(input.label !== undefined ? { label: input.label } : {}),
            secretRef: nextSecretRef,
            credentialRevision: nextRevision,
            ...(rotatingCredentials && target.providerKind === "codex"
              ? { accountIdentity: null }
              : {}),
            status:
              input.paused === true
                ? "paused"
                : input.paused === false
                  ? "active"
                  : rotatingCredentials
                    ? "active"
                    : target.status,
            ...(input.clearCooldown || rotatingCredentials ? { cooldownUntilMs: null } : {}),
            updatedAt: now,
          };
          updatedAccount = target;
        }

        const nextRoute: ProviderAccountRoute = {
          ...currentRoute,
          activeAccountId: nextActiveId,
          orderAccountIds: nextOrder,
          pausedAccountIds: Array.from(nextPaused),
          failoverPolicy: nextFailoverPolicy,
          version: currentRoute.version + 1,
          updatedAt: now,
        };
        // Commit route, account reference and quota revision together. Until it commits the
        // old native file/envelope stay usable. Roll back only a provably uncommitted envelope.
        const account = updatedAccount;
        yield* store
          .transaction(
            Effect.gen(function* () {
              if (account) {
                if (input.clearCooldown) yield* store.deleteAllQuotasForAccount(account.id);
                else if (stagedSecret)
                  yield* store.pruneStaleQuotas(account.id, account.credentialRevision);
                yield* store.upsertAccount(account);
              }
              yield* store.upsertRoute(nextRoute);
            }),
          )
          .pipe(
            Effect.tapError(() => Effect.forEach(revisions, reconcileRevision, { discard: true })),
          );
        yield* Effect.forEach(revisions, reconcileRevision, { discard: true });
        if (account && nativeActivationId && input.tokenSnapshotJson) {
          // On failure the committed envelope stays intact; every runtime read retries before
          // it can use this revision. Retire the old driver even when activation is blocked.
          yield* activateCommittedToken(account, nativeActivationId, input.tokenSnapshotJson).pipe(
            Effect.tapError(() =>
              shouldRebuild ? rebuildAndRefreshInstance(resolved.instanceId) : Effect.void,
            ),
          );
        }

        if (shouldRebuild) {
          yield* rebuildAndRefreshInstance(resolved.instanceId);
        }

        return {
          ...(updatedAccount ? { account: updatedAccount } : {}),
          route: nextRoute,
        };
      }),
    );

  const removeAccount: ProviderAccountServiceShape["removeAccount"] = (input) =>
    withPerson(
      input.instanceId,
      Effect.gen(function* () {
        const environmentId = yield* getEnvironmentId;
        const resolved = yield* resolveInstanceEntry(input.instanceId);
        const { accounts, route: currentRoute } = yield* ensureInstanceSeeded({
          environmentId,
          instanceId: resolved.instanceId,
          config: resolved.config,
          driverKind: resolved.driverKind,
          providerKind: resolved.providerKind,
        });
        const target = accounts.find((a) => a.id === input.accountId);
        if (!target) {
          return yield* new ProviderAccountError({
            code: "account-not-found",
            instanceId: input.instanceId,
            accountId: input.accountId,
            detail: `Account '${input.accountId}' not found on instance '${input.instanceId}'.`,
          });
        }

        const nextOrder = currentRoute.orderAccountIds.filter((id) => id !== target.id);
        const nextPaused = currentRoute.pausedAccountIds.filter((id) => id !== target.id);
        const pausedSet = new Set(nextPaused);
        const wasActive = currentRoute.activeAccountId === target.id;
        const nowMs = yield* Clock.currentTimeMillis;
        const availableIds = new Set(
          accounts
            .filter(
              (account) => account.status === "active" && (account.cooldownUntilMs ?? 0) <= nowMs,
            )
            .map((account) => account.id),
        );
        const nextActive = wasActive
          ? (nextOrder.find((id) => !pausedSet.has(id) && availableIds.has(id)) ?? null)
          : currentRoute.activeAccountId;

        const now = DateTime.formatIso(yield* DateTime.now);
        const nextRoute: ProviderAccountRoute = {
          ...currentRoute,
          activeAccountId: nextActive,
          orderAccountIds: nextOrder,
          pausedAccountIds: nextPaused,
          version: currentRoute.version + 1,
          updatedAt: now,
        };
        const cleanup: ProviderAccountStore.PendingAccountRemoval = {
          accountId: target.id,
          driverKind: target.driverKind,
          scope: currentRoute.scopeKey,
          slotPath: target.authMethod === "profile-dir" ? null : (target.profilePath ?? null),
          secretRevision: target.secretRef ? target.credentialRevision : null,
        };
        yield* store.transaction(
          store
            .enqueueRemoval(cleanup)
            .pipe(
              Effect.andThen(store.deleteAccount(target.id)),
              Effect.andThen(store.upsertRoute(nextRoute)),
            ),
        );
        if (wasActive) {
          yield* rebuildAndRefreshInstance(resolved.instanceId);
        }

        yield* deferredCleanup(cleanup);
        return {
          removedAccountId: target.id,
          route: nextRoute,
        };
      }),
    );

  const switchAccount: ProviderAccountServiceShape["switchAccount"] = (input) =>
    withPerson(
      input.instanceId,
      Effect.gen(function* () {
        const environmentId = yield* getEnvironmentId;
        const resolved = yield* resolveInstanceEntry(input.instanceId);
        if (!resolved.capabilities.canSwitchActive) {
          return yield* new ProviderAccountError({
            code: "unsupported-operation",
            instanceId: input.instanceId,
            accountId: input.accountId,
            detail:
              resolved.capabilities.notes ??
              `Switching active account is unsupported for '${input.instanceId}'.`,
          });
        }
        const { accounts, route: currentRoute } = yield* ensureInstanceSeeded({
          environmentId,
          instanceId: resolved.instanceId,
          config: resolved.config,
          driverKind: resolved.driverKind,
          providerKind: resolved.providerKind,
        });

        const target = accounts.find((a) => a.id === input.accountId);
        if (!target) {
          return yield* new ProviderAccountError({
            code: "account-not-found",
            instanceId: input.instanceId,
            accountId: input.accountId,
            detail: `Account '${input.accountId}' not found on instance '${input.instanceId}'.`,
          });
        }

        const pausedSet = new Set(currentRoute.pausedAccountIds);
        if (pausedSet.has(target.id) || target.status === "paused") {
          if (input.unpauseIfPaused !== true) {
            return yield* new ProviderAccountError({
              code: "account-paused",
              instanceId: input.instanceId,
              accountId: input.accountId,
              detail: `Account '${target.label}' is paused. Unpause it before switching.`,
            });
          }
          pausedSet.delete(target.id);
        }

        const previousAccountId = currentRoute.activeAccountId;
        const now = DateTime.formatIso(yield* DateTime.now);
        const prunedCount = yield* store.pruneStaleQuotas(target.id, target.credentialRevision);
        let staleQuotaInvalidated = prunedCount > 0;
        // Also clear cached quota of the previous account if switching away so next view probes cleanly
        if (previousAccountId !== null && previousAccountId !== target.id) {
          const prevAccount = accounts.find((a) => a.id === previousAccountId);
          if (prevAccount) {
            const prevPruned = yield* store.pruneStaleQuotas(
              prevAccount.id,
              prevAccount.credentialRevision,
            );
            staleQuotaInvalidated = staleQuotaInvalidated || prevPruned > 0;
          }
        }

        const updatedTarget: ProviderAccount = {
          ...target,
          status: target.status === "paused" ? "active" : target.status,
          updatedAt: now,
        };
        yield* store.upsertAccount(updatedTarget);

        const nextOrder = currentRoute.orderAccountIds.includes(target.id)
          ? currentRoute.orderAccountIds
          : [...currentRoute.orderAccountIds, target.id];
        const nextRoute: ProviderAccountRoute = {
          ...currentRoute,
          activeAccountId: target.id,
          orderAccountIds: nextOrder,
          pausedAccountIds: Array.from(pausedSet),
          version: currentRoute.version + 1,
          updatedAt: now,
        };
        // Commit and install the route before another send can acquire the account lock.
        yield* store
          .upsertRoute(nextRoute)
          .pipe(
            Effect.andThen(rebuildAndRefreshInstance(resolved.instanceId)),
            Effect.andThen(PubSub.publish(changes, undefined)),
            Effect.uninterruptible,
          );

        return {
          previousAccountId,
          activeAccount: updatedTarget,
          route: nextRoute,
          staleQuotaInvalidated,
        };
      }),
    );

  const refreshQuota: ProviderAccountServiceShape["refreshQuota"] = Effect.fn(
    "ProviderAccountService.refreshQuota",
  )(
    function* (input) {
      const environmentId = yield* getEnvironmentId;
      const resolved = yield* resolveInstanceEntry(input.instanceId);
      const { accounts, route } = yield* mutationLock.withPermit(
        ensureInstanceSeeded({
          environmentId,
          instanceId: resolved.instanceId,
          config: resolved.config,
          driverKind: resolved.driverKind,
          providerKind: resolved.providerKind,
        }),
      );

      const pausedSet = new Set(route.pausedAccountIds);
      const targets =
        input.accountId !== undefined
          ? accounts.filter((account) => account.id === input.accountId)
          : accounts.filter((account) => !pausedSet.has(account.id));

      if (input.accountId !== undefined && targets.length === 0) {
        return yield* new ProviderAccountError({
          code: "account-not-found",
          instanceId: input.instanceId,
          accountId: input.accountId,
          detail: `Account '${input.accountId}' not found on instance '${input.instanceId}'.`,
        });
      }

      const quotas = yield* Effect.forEach(
        targets,
        (account) =>
          probeAccount(account, resolved.config).pipe(Effect.map((result) => result.quota)),
        { concurrency: 3 },
      );
      return { instanceId: resolved.instanceId, quotas };
    },
    Effect.timeoutOrElse({
      duration: "45 seconds",
      orElse: () =>
        Effect.fail(
          new ProviderAccountError({
            code: "quota-probe-failed",
            detail: "Account quota refresh timed out. Please retry.",
          }),
        ),
    }),
  );

  const resolveActiveInjection: ProviderAccountServiceShape["resolveActiveInjection"] = Effect.fn(
    "ProviderAccountService.resolveActiveInjection",
  )(function* (instanceId) {
    const environmentId = yield* getEnvironmentId;
    const map = yield* getConfigMap();
    const instanceConfig = map[instanceId];
    if (!instanceConfig) return Option.none();
    if (isManagedChatGptCodex(instanceConfig.driver, instanceConfig.config)) {
      yield* assertManagedCodexUsesInstanceLogin(store, environmentId, instanceId);
      return Option.none();
    }
    const providerKind = classifyProviderAccountKind(instanceConfig.driver, instanceConfig.config);
    if (providerKind === null) return Option.none();
    const routeOpt = yield* store.getRoute(environmentId, instanceId);
    if (Option.isNone(routeOpt)) return Option.none();
    const route = routeOpt.value;
    const account =
      route.activeAccountId === null
        ? undefined
        : Option.getOrUndefined(yield* store.getAccountById(route.activeAccountId));
    if (
      !account ||
      account.providerInstanceId !== instanceId ||
      account.environmentId !== environmentId ||
      account.status === "paused" ||
      route.pausedAccountIds.includes(account.id)
    ) {
      return yield* new ProviderAccountError({
        code: "account-not-found",
        instanceId,
        detail: "The account route has no available active account.",
      });
    }
    const injection = yield* provideAdapterServices(
      buildAccountRuntimeInjection({ account, instanceConfig }),
    );
    return Option.some({ account, injection });
  });

  const bindThreadExecution: ProviderAccountServiceShape["bindThreadExecution"] = Effect.fn(
    "ProviderAccountService.bindThreadExecution",
  )(function* (input) {
    const environmentId = yield* getEnvironmentId;
    const map = yield* getConfigMap();
    const instanceConfig = map[input.instanceId];
    if (!instanceConfig) return Option.none();
    if (isManagedChatGptCodex(instanceConfig.driver, instanceConfig.config)) {
      yield* assertManagedCodexUsesInstanceLogin(store, environmentId, input.instanceId);
      return Option.none();
    }
    const providerKind = classifyProviderAccountKind(instanceConfig.driver, instanceConfig.config);
    if (
      providerKind === null ||
      !capabilitiesForProvider(providerKind, instanceConfig.driver, instanceConfig.config)
        .canSwitchActive
    )
      return Option.none();

    const { accounts, route } = yield* ensureInstanceSeeded({
      environmentId,
      instanceId: input.instanceId,
      config: instanceConfig,
      driverKind: instanceConfig.driver,
      providerKind,
    });
    const activeAccount =
      route.activeAccountId !== null
        ? accounts.find((a) => a.id === route.activeAccountId)
        : undefined;
    if (
      !activeAccount ||
      activeAccount.status === "paused" ||
      route.pausedAccountIds.includes(activeAccount.id)
    ) {
      return yield* new ProviderAccountError({
        code: activeAccount ? "account-paused" : "account-not-found",
        instanceId: input.instanceId,
        detail:
          "No active provider account is available. Select an unpaused account before starting a turn.",
      });
    }

    if (isWindowAccount(activeAccount) && activeAccount.profilePath) {
      const quota = yield* store.getQuotaForRevision(
        activeAccount.id,
        activeAccount.credentialRevision,
      );
      yield* readIfExpired(activeAccount, instanceConfig, Option.getOrUndefined(quota));
    }
    const binding: ProviderAccountExecutionBinding = {
      accountId: activeAccount.id,
      credentialRevision: activeAccount.credentialRevision,
      providerInstanceId: input.instanceId,
      driverKind: instanceConfig.driver,
      boundAt: DateTime.formatIso(yield* DateTime.now),
      routeVersion: route.version,
      managed: !activeAccount.isDefaultMigrated,
    };
    if (input.persist !== false) yield* store.upsertThreadBinding(input.threadId, binding);
    return Option.some(binding);
  }, mutationLock.withPermit);

  const getThreadExecutionBinding: ProviderAccountServiceShape["getThreadExecutionBinding"] = (
    threadId,
  ) => store.getThreadBinding(threadId);

  const failureRetryAt: ProviderAccountServiceShape["failureRetryAt"] = Effect.fn(
    "ProviderAccountService.failureRetryAt",
  )(function* (binding, retryAtMs) {
    const route = yield* store.getRoute(yield* getEnvironmentId, binding.providerInstanceId);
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

  const failover: ProviderAccountServiceShape["failover"] = (input) =>
    Effect.suspend(() => {
      const instanceId = input.binding.providerInstanceId;
      const priority = manual.get(instanceId);
      const epoch = priority?.epoch ?? 0;
      const personHasPriority = () => {
        const current = manual.get(instanceId);
        return (current?.epoch ?? 0) !== epoch || (current?.pending ?? 0) > 0;
      };
      return mutationLock.withPermit(
        Effect.gen(function* () {
          const environmentId = yield* getEnvironmentId;
          const config = (yield* getConfigMap())[instanceId];
          if (!config) return;
          const providerKind = classifyProviderAccountKind(config.driver, config.config);
          if (
            providerKind === null ||
            !capabilitiesForProvider(providerKind, config.driver, config.config).canSwitchActive
          )
            return;
          const { accounts, route } = yield* ensureInstanceSeeded({
            environmentId,
            instanceId,
            driverKind: config.driver,
            config,
            providerKind,
          });
          const failed = accounts.find((account) => account.id === input.binding.accountId);
          if (
            !failed ||
            !usesIndependentAccount(failed) ||
            failed.credentialRevision !== input.binding.credentialRevision
          )
            return;
          const idempotencyKey = NodeCrypto.createHash("sha256")
            .update(`${input.threadId}\0${input.runId}\0${failed.id}\0${failed.credentialRevision}`)
            .digest("hex");
          const attempts = yield* store.turnFailovers(
            route.scopeKey,
            input.threadId,
            input.rootRunId,
          );
          if (attempts.some((event) => event.idempotencyKey === idempotencyKey)) return;
          const nowMs = yield* Clock.currentTimeMillis;
          const createdAt = DateTime.formatIso(yield* DateTime.now);
          const policy = resolveFailoverPolicy(route);
          const stale = input.reason === "stale-token";
          const priorQuota = Option.getOrUndefined(
            yield* store.getQuotaForRevision(failed.id, failed.credentialRevision),
          );
          const runtime =
            !stale && isWindowAccount(failed)
              ? yield* runtimeQuota(failed, input.binding)
              : undefined;
          const exhausted =
            runtime?.state === "rate-limited" &&
            runtime.retryAtMs != null &&
            (!input.exhaustedWindow ||
              runtime.windows.some((w) => w.kind === input.exhaustedWindow && w.usedPercent >= 100))
              ? runtime
              : undefined;
          const resetAtMs =
            priorQuota?.state === "rate-limited"
              ? (priorQuota.retryAtMs ??
                (priorQuota.resetAt ? Date.parse(priorQuota.resetAt) : null))
              : null;
          const cooldownUntilMs = stale
            ? null
            : Math.max(
                failed.cooldownUntilMs ?? 0,
                computeCooldownUntilMs({
                  nowMs,
                  retryAtMs: exhausted?.retryAtMs ?? input.retryAtMs ?? resetAtMs,
                  policy,
                }),
              );
          const routeMoved = () =>
            personHasPriority() ||
            route.activeAccountId !== failed.id ||
            input.binding.routeVersion !== route.version;
          const verify = Effect.fn("ProviderAccountService.verifyBackup")(function* (
            account: ProviderAccount,
            refreshToken = false,
          ) {
            const cancel = yield* Deferred.make<void>();
            if (personHasPriority()) return Option.none();
            automaticProbe = { instanceId, cancel };
            return yield* provideAdapterServices(
              probeProviderAccountQuota({ account, instanceConfig: config, refreshToken }),
            ).pipe(
              Effect.option,
              Effect.timeoutOrElse({
                duration: "15 seconds",
                orElse: () => Effect.succeedNone,
              }),
              Effect.raceFirst(Deferred.await(cancel).pipe(Effect.as(Option.none()))),
              Effect.ensuring(
                Effect.sync(() => {
                  automaticProbe = undefined;
                }),
              ),
            );
          });
          const recentRefresh =
            priorQuota?.source === "credential-refresh" && quotaIsFresh(priorQuota, nowMs)
              ? priorQuota
              : undefined;
          const usedBeforeRefresh =
            recentRefresh !== undefined &&
            Date.parse(input.binding.boundAt) <= Date.parse(recentRefresh.checkedAt);
          const refresh =
            stale &&
            !routeMoved() &&
            recentRefresh === undefined &&
            (priorQuota?.state !== "stale-token" || !quotaIsFresh(priorQuota, nowMs)) &&
            failed.profilePath &&
            ((failed.providerKind === "codex" && probeHooks.probeCodex !== undefined) ||
              failed.providerKind === "antigravity") &&
            failed.authMethod !== "api-key"
              ? yield* verify(failed, true)
              : undefined;
          const refreshed =
            stale &&
            (usedBeforeRefresh || (refresh?._tag === "Some" && refresh.value.refreshed === true));
          const refreshUncertain =
            refresh !== undefined &&
            !refreshed &&
            (Option.isNone(refresh) || refresh.value.quota.state !== "stale-token");

          let target: ProviderAccount | undefined;
          let blockedBy: ProviderAccountFailoverEvent["blockedBy"] = null;
          let nextRetryAtMs = cooldownUntilMs;
          const noteRetry = (value: number) => {
            if (value > nowMs) nextRetryAtMs = Math.min(nextRetryAtMs ?? value, value);
          };
          const backups = orderedBackups(route, accounts, failed.id);
          const used = new Set(
            attempts.flatMap((event) =>
              event.toAccountId === null ? [] : [event.fromAccountId, event.toAccountId],
            ),
          );
          if (routeMoved()) {
            blockedBy = "manualPriority";
          } else if (refreshUncertain) {
            blockedBy = "couldNotCheck";
          } else if (refreshed) {
            blockedBy = null;
          } else if (!(stale ? policy.autoSwitchOnStaleToken : policy.autoSwitchOnExhausted)) {
            blockedBy = "policyDisabled";
          } else if (
            attempts.filter((event) => event.toAccountId !== null).length >=
            policy.maxAutoSwitchesPerTurn
          ) {
            blockedBy = "turnLimit";
          } else {
            const skipped: Array<NonNullable<ProviderAccountFailoverEvent["blockedBy"]>> = [];
            for (const account of backups) {
              if (account.status === "error") {
                skipped.push("couldNotCheck");
                continue;
              }
              if (used.has(account.id)) {
                skipped.push("turnLimit");
                continue;
              }
              if (route.pausedAccountIds.includes(account.id) || account.status === "paused") {
                skipped.push("allPaused");
                continue;
              }
              const cached = Option.getOrUndefined(
                yield* store.getQuotaForRevision(account.id, account.credentialRevision),
              );
              if (account.status === "needs-reauth" || cached?.state === "stale-token") {
                skipped.push("notSignedIn");
                continue;
              }
              const until = Math.max(
                account.cooldownUntilMs ?? 0,
                quotaCooldown(cached, nowMs) ?? 0,
              );
              if (until > nowMs) {
                noteRetry(until);
                skipped.push("allCoolingDown");
                continue;
              }
              if (
                (input.hasNativeHistory &&
                  (providerKind !== "claude" ||
                    !failed.profilePath ||
                    !account.profilePath ||
                    failed.authMethod === "profile-dir" ||
                    account.authMethod === "profile-dir")) ||
                (policy.respectOrganizationPolicy &&
                  failed.accountIdentity?.orgId !== undefined &&
                  failed.accountIdentity.orgId !== account.accountIdentity?.orgId)
              ) {
                skipped.push("historyCannotMove");
                continue;
              }
              if (!cached || cached.state !== "ok" || !quotaIsFresh(cached, nowMs)) {
                const probe = yield* verify(account);
                if (routeMoved()) break;
                if (Option.isNone(probe)) {
                  skipped.push("couldNotCheck");
                  continue;
                }
                const { quota } = probe.value;
                yield* store.upsertQuota(quota);
                if (quota.state === "rate-limited") {
                  const retry = quotaCooldown(quota, nowMs);
                  if (retry !== null) noteRetry(retry);
                  skipped.push("allCoolingDown");
                  continue;
                }
                if (quota.state === "stale-token") {
                  yield* store.upsertAccount({
                    ...account,
                    status: "needs-reauth",
                    updatedAt: createdAt,
                  });
                  skipped.push("notSignedIn");
                  continue;
                }
                if (quota.state !== "ok") {
                  skipped.push("couldNotCheck");
                  continue;
                }
              }
              target = account;
              break;
            }
            if (!target) blockedBy = unavailableReason(skipped);
          }
          const event = yield* store
            .transaction(
              Effect.gen(function* () {
                if (!refreshUncertain)
                  yield* store.upsertAccount({
                    ...failed,
                    ...(stale && failed.status !== "paused"
                      ? { status: refreshed ? ("active" as const) : ("needs-reauth" as const) }
                      : {}),
                    ...(stale ? {} : { cooldownUntilMs }),
                    updatedAt: createdAt,
                  });
                if (refresh?._tag === "Some" && refreshed) {
                  yield* store.upsertQuota({
                    ...refresh.value.quota,
                    source: "credential-refresh",
                  });
                } else if (stale && !refreshed && !refreshUncertain) {
                  yield* store.upsertQuota({
                    accountId: failed.id,
                    credentialRevision: failed.credentialRevision,
                    state: "stale-token",
                    windows: [],
                    checkedAt: createdAt,
                    source: "execution",
                  });
                }
                if (cooldownUntilMs !== null && isWindowAccount(failed)) {
                  yield* store.upsertQuota(
                    exhausted ??
                      executionQuota(
                        failed,
                        priorQuota,
                        createdAt,
                        cooldownUntilMs,
                        input.exhaustedWindow,
                      ),
                  );
                }
                if (routeMoved()) {
                  target = undefined;
                  blockedBy = "manualPriority";
                }
                if (target)
                  yield* store.upsertRoute({
                    ...route,
                    activeAccountId: target.id,
                    version: route.version + 1,
                    updatedAt: createdAt,
                  });
                const event: ProviderAccountFailoverEvent = {
                  idempotencyKey,
                  threadId: input.threadId,
                  runId: input.runId,
                  rootRunId: input.rootRunId,
                  fromAccountId: failed.id,
                  fromLabel: failed.label,
                  toAccountId: target?.id ?? null,
                  toLabel: target?.label ?? null,
                  ...(target ? { targetRouteVersion: route.version + 1 } : {}),
                  reason: input.reason,
                  blockedBy,
                  cooldownUntilMs,
                  nextRetryAtMs: target ? null : nextRetryAtMs,
                  resumedMode: target
                    ? input.safeToResume
                      ? "automatic"
                      : "checkpoint"
                    : refreshed && blockedBy === null
                      ? "refreshed"
                      : "waiting",
                  requiresConfirmation: !input.safeToResume || blockedBy === "historyCannotMove",
                  createdAt,
                };
                yield* store.appendFailover(route.scopeKey, event);
                return event;
              }),
            )
            .pipe(
              Effect.tap((committed) =>
                target || committed.resumedMode === "refreshed"
                  ? rebuildAndRefreshInstance(instanceId)
                  : Effect.void,
              ),
              Effect.tap(() => PubSub.publish(changes, undefined)),
              Effect.uninterruptible,
            );
          if (!stale && !exhausted && isWindowAccount(failed))
            yield* refreshAfterTurn(input.binding);
          return event;
        }),
      );
    });

  interface PendingSignIn {
    readonly owner: string;
    readonly instanceId: ProviderInstanceId;
    snapshot: ProviderAccountsSignInSession;
    apiKey?: Deferred.Deferred<string>;
    submit?: ((code: string) => Effect.Effect<boolean>) | undefined;
    fiber?: Fiber.Fiber<void>;
    expiresAt: number;
  }
  const pendingSignIns = new Map<string, PendingSignIn>();
  const getSignIn = Effect.fn("ProviderAccountService.getSignIn")(function* (
    input: ProviderAccountsSignInInput,
    owner: string,
  ) {
    const entry = pendingSignIns.get(input.sessionId);
    if (!entry || entry.owner !== owner || entry.expiresAt < (yield* Clock.currentTimeMillis)) {
      return yield* new ProviderAccountError({
        code: "invalid-input",
        detail: "This sign-in session has expired or is unavailable.",
      });
    }
    return entry;
  });

  const beginSignIn: ProviderAccountServiceShape["beginSignIn"] = Effect.fn(
    "ProviderAccountService.beginSignIn",
  )(function* (input, owner) {
    const resolved = yield* resolveInstanceEntry(input.instanceId);
    const method =
      input.authMethod ??
      (resolved.providerKind === "deepseek"
        ? "api-key"
        : resolved.providerKind === "copilot"
          ? "device-code"
          : "oauth");
    const key = method === "api-key";
    if (input.apiKey && (!key || input.apiKey.length > 8192)) {
      return yield* new ProviderAccountError({
        code: "invalid-input",
        detail: "Invalid API key sign-in request.",
      });
    }
    const { capabilities, providerKind, driverKind } = resolved;
    if (
      !capabilities.canAddAccount ||
      !(key
        ? capabilities.canImportApiKey
        : (method === "oauth" && capabilities.canLoginOAuth) ||
          (method === "device-code" && capabilities.canLoginDeviceCode))
    ) {
      return yield* new ProviderAccountError({
        code: "unsupported-operation",
        instanceId: input.instanceId,
        detail: "This sign-in method is unavailable for the provider instance.",
      });
    }

    let reconnect: { accountId: ProviderAccountId; revision: number } | undefined;
    if (input.reconnectAccountId !== undefined) {
      const row = yield* store.getAccountById(input.reconnectAccountId);
      if (
        Option.isNone(row) ||
        row.value.environmentId !== (yield* getEnvironmentId) ||
        row.value.providerInstanceId !== input.instanceId ||
        !managedCodexOAuth(row.value) ||
        (method !== "oauth" && method !== "device-code")
      ) {
        return yield* new ProviderAccountError({
          code: "invalid-input",
          detail: "This is not a managed Codex OAuth account on this instance.",
        });
      }
      reconnect = { accountId: row.value.id, revision: row.value.credentialRevision };
    }
    const id = NodeCrypto.randomUUID();
    const apiKey = yield* Deferred.make<string>();
    const entry: PendingSignIn = {
      owner,
      instanceId: input.instanceId,
      snapshot: { sessionId: id, status: "starting" },
      expiresAt: Number.POSITIVE_INFINITY,
      apiKey,
    };
    const now = yield* Clock.currentTimeMillis;
    for (const [oldId, old] of pendingSignIns) {
      if (old.expiresAt < now) pendingSignIns.delete(oldId);
    }
    if (
      pendingSignIns.size >= 128 ||
      [...pendingSignIns.values()].some(
        (session) =>
          session.owner === owner &&
          session.instanceId === input.instanceId &&
          session.snapshot.status !== "completed" &&
          !Number.isFinite(session.expiresAt),
      )
    ) {
      return yield* new ProviderAccountError({
        code: "unsupported-operation",
        instanceId: input.instanceId,
        detail:
          "A sign-in is already in progress or the session limit has been reached. Cancel it or try again shortly.",
      });
    }

    const accountId = generateAccountId(providerKind);
    let slot: string | undefined;
    let processDone: Promise<string | undefined> | undefined;
    const failure = (detail: string) =>
      new ProviderAccountError({
        code: "invalid-input",
        instanceId: input.instanceId,
        detail,
      });
    const work = Effect.gen(function* () {
      let secret = input.apiKey;
      const prepared = yield* provideAdapterServices(
        prepareManagedAccountSlot({
          stateDir: serverConfig.stateDir,
          driverKind,
          providerKind,
          instanceConfig: resolved.config,
          accountId,
          authMethod: method,
        }),
      ).pipe(Effect.uninterruptible);
      slot = prepared.profilePath;
      if (key) {
        if (!secret) {
          entry.snapshot = { sessionId: id, status: "awaiting_code", acceptsCodeInput: true };
          secret = yield* Deferred.await(apiKey);
        }
      } else if (providerKind === "antigravity") {
        if (
          Option.isNone(antigravityInstallation) ||
          Option.isNone(spawner) ||
          Option.isNone(random)
        ) {
          return yield* failure("The Antigravity runtime is unavailable.");
        }
        const installation = antigravityInstallation.value;
        const childProcessSpawner = spawner.value;
        const secureRandom = random.value;
        const profilePath = prepared.profilePath;
        const configured = resolved.config.config;
        const binaryPath =
          typeof configured === "object" &&
          configured !== null &&
          "binaryPath" in configured &&
          typeof configured.binaryPath === "string"
            ? configured.binaryPath
            : "";
        yield* Effect.gen(function* () {
          const baseEnv = { PATH: host.PATH, HOME: profilePath };
          const executable = yield* installation.acquire(binaryPath, baseEnv);
          const profile = yield* prepareAntigravityProfile({
            profileDirectory: profilePath,
            baseEnv,
            userHome: profilePath,
          });
          const runtime = yield* makeAntigravityAcpRuntime({
            cwd: profilePath,
            runtimeVersion: executable.version,
            authenticateOnAuthRequired: true,
            childProcessSpawner,
            spawn: buildAntigravityAcpSpawnInput({
              installation: executable,
              profile,
              cwd: profilePath,
              baseEnv,
            }),
            onAuthorizationUrl: (url) =>
              parseAntigravityAuthorizationUrl(url).pipe(
                Effect.tap((pending) =>
                  Effect.sync(() => {
                    entry.snapshot = {
                      sessionId: id,
                      status: "awaiting_browser",
                      authUrl: pending.authorizationUrl,
                      acceptsCodeInput: true,
                    };
                    entry.submit = (code) =>
                      validateAntigravityCallbackUrl(input.instanceId, pending, code).pipe(
                        Effect.flatMap((callback) =>
                          forwardAntigravityCallback(input.instanceId, callback),
                        ),
                        Effect.as(true),
                        Effect.orElseSucceed(() => false),
                      );
                  }),
                ),
              ),
          });
          yield* runtime.start();
        }).pipe(
          Effect.scoped,
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, childProcessSpawner),
          Effect.provideService(SecureRandom.SecureRandom, secureRandom),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.mapError(() => failure("Antigravity could not complete Google sign-in.")),
        );
      } else {
        const fallback =
          providerKind === "copilot"
            ? {
                command: "gh",
                args: [
                  "auth",
                  "login",
                  "--hostname",
                  "github.com",
                  "--git-protocol",
                  "https",
                  "--web",
                  "--insecure-storage",
                ],
                environmentOverrides: {
                  GH_CONFIG_DIR: path.join(slot, "gh-config"),
                  GH_PROMPT_DISABLED: "1",
                },
              }
            : undefined;
        const instruction = prepared.loginInstruction ?? fallback;
        if (!instruction) return yield* failure("No browser sign-in is available.");
        const configured = resolved.config.config;
        const binary =
          typeof configured === "object" &&
          configured !== null &&
          "binaryPath" in configured &&
          typeof configured.binaryPath === "string"
            ? configured.binaryPath.trim()
            : "";
        const acceptsCodeInput =
          providerKind === "claude" || (providerKind === "codex" && method !== "device-code");
        secret = yield* Effect.tryPromise({
          try: (signal) => {
            processDone = runAccountSignInProcess({
              instruction: {
                ...instruction,
                args:
                  providerKind === "codex" && method !== "device-code"
                    ? ["login"]
                    : providerKind === "opencode"
                      ? [...instruction.args, "opencode", "--method", "device"]
                      : instruction.args,
              },
              slot: prepared.profilePath,
              platform,
              host,
              ...(binary && !fallback
                ? {
                    executable:
                      binary.startsWith("~/") && host.HOME
                        ? path.join(host.HOME, binary.slice(2))
                        : binary,
                  }
                : {}),
              signal,
              onAuthorization: ({ url, userCode }) => {
                if (entry.snapshot.status === "cancelled") return;
                entry.snapshot = {
                  sessionId: id,
                  status: "awaiting_browser",
                  authUrl: url,
                  acceptsCodeInput,
                  ...(userCode ? { userCode } : {}),
                };
              },
              onInput: (submit) => {
                if (acceptsCodeInput) entry.submit = (code) => Effect.promise(() => submit(code));
              },
            });
            return processDone;
          },
          catch: () =>
            failure(
              providerKind === "copilot"
                ? "GitHub CLI sign-in was unavailable. Add the account using a GitHub token."
                : "The provider CLI could not complete sign-in. Check that it is installed and try again.",
            ),
        });
      }
      entry.submit = undefined;
      entry.snapshot = { sessionId: id, status: "verifying" };
      const result = yield* addAccount(
        {
          instanceId: input.instanceId,
          accountId,
          label: input.label ?? `Account ${accountId.slice(-6)}`,
          authMethod: secret ? "api-key" : method,
          ...(secret ? { apiKey: secret } : {}),
          ...(input.activate !== undefined ? { activate: input.activate } : {}),
        },
        {
          driverKind,
          ...(slot ? { profilePath: slot } : {}),
          ...(reconnect ? { reconnect } : {}),
        },
      ).pipe(Effect.uninterruptible);
      entry.snapshot = {
        sessionId: id,
        status: "completed",
        ...(result.account.id !== accountId ? { reconnected: true } : {}),
        account: result.account,
        route: result.route,
      };
      yield* PubSub.publish(changes, undefined);
      if (result.account.status !== "paused")
        yield* refreshQuota({ instanceId: input.instanceId, accountId: result.account.id }).pipe(
          Effect.ignore,
        );
      yield* PubSub.publish(changes, undefined);
    }).pipe(
      Effect.timeout("10 minutes"),
      Effect.catch((error) =>
        Effect.sync(() => {
          if (entry.snapshot.status !== "completed" && entry.snapshot.status !== "cancelled") {
            entry.snapshot = {
              sessionId: id,
              status: "failed",
              error:
                "code" in error && error.code === "invalid-input"
                  ? error.detail
                  : "Sign-in did not complete. Please try again.",
            };
          }
        }),
      ),
      Effect.ensuring(
        Effect.gen(function* () {
          if (processDone) yield* Effect.promise(() => processDone!.catch(() => {}));
          const persisted = yield* store.getAccountById(accountId).pipe(Effect.option);
          if (slot && Option.isSome(persisted) && Option.isNone(persisted.value)) {
            yield* removeManagedAccountSlot({
              accountId,
              stateDir: serverConfig.stateDir,
              driverKind,
              slotPath: slot,
            }).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, path),
              Effect.ignore,
            );
          }
          entry.submit = undefined;
          delete entry.apiKey;
          delete entry.fiber;
          entry.expiresAt = (yield* Clock.currentTimeMillis) + 60_000;
        }),
      ),
    );

    pendingSignIns.set(id, entry);
    entry.fiber = yield* work.pipe(Effect.forkIn(serviceScope, { uninterruptible: false }));
    return entry.snapshot;
  }, Effect.uninterruptible);

  const getSignInSession: ProviderAccountServiceShape["getSignInSession"] = (input, owner) =>
    getSignIn(input, owner).pipe(Effect.map((entry) => entry.snapshot));

  const submitSignInCode: ProviderAccountServiceShape["submitSignInCode"] = Effect.fn(
    "ProviderAccountService.submitSignInCode",
  )(function* (input, owner) {
    const entry = yield* getSignIn(input, owner);
    const accepted =
      input.code.length <= 8192 &&
      (entry.snapshot.status === "awaiting_code" && entry.apiKey
        ? yield* Deferred.succeed(entry.apiKey, input.code)
        : entry.snapshot.status === "awaiting_browser" && entry.submit
          ? yield* entry.submit(input.code)
          : false);
    if (!accepted) {
      return yield* new ProviderAccountError({
        code: "invalid-input",
        detail: "This sign-in session did not accept the submitted code or callback URL.",
      });
    }
    return entry.snapshot;
  });

  const cancelSignIn: ProviderAccountServiceShape["cancelSignIn"] = Effect.fn(
    "ProviderAccountService.cancelSignIn",
  )(function* (input, owner) {
    const entry = yield* getSignIn(input, owner);
    if (["starting", "awaiting_browser", "awaiting_code"].includes(entry.snapshot.status)) {
      entry.snapshot = { sessionId: input.sessionId, status: "cancelled" };
      if (entry.fiber) yield* Fiber.interrupt(entry.fiber);
    }
    return entry.snapshot;
  });

  return ProviderAccountService.of({
    listAccounts,
    addAccount,
    beginSignIn,
    getSignInSession,
    submitSignInCode,
    cancelSignIn,
    validateAccount,
    updateAccount,
    removeAccount,
    switchAccount,
    refreshQuota,
    refreshAfterTurn,
    resolveActiveInjection,
    bindThreadExecution,
    getThreadExecutionBinding,
    saveThreadExecutionBinding: store.upsertThreadBinding,
    failureRetryAt,
    settleContinuation: store.settleContinuation,
    getRunFailover: Effect.fn("ProviderAccountService.getRunFailover")(
      function* (instanceId, threadId, runId) {
        const scope = ProviderAccountStore.routeScopeKey(yield* getEnvironmentId, instanceId);
        return yield* store.runFailover(scope, threadId, runId);
      },
    ),
    changes: Stream.fromPubSub(changes),
    failover,
  });
});

export const layer = Layer.effect(ProviderAccountService, make);
