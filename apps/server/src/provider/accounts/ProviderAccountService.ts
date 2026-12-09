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
  type ProviderAccountQuotaSnapshot,
  type ProviderAccountRoute,
  type ProviderAccountsAddInput,
  type ProviderAccountsAddResult,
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
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import { HttpClient } from "effect/http";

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
  type AccountRuntimeInjection,
} from "./ProviderAccountAdapters.ts";
import {
  computeCooldownUntilMs,
  evaluateFailoverCandidate,
  resolveFailoverPolicy,
  type FailoverDecision,
  type FailoverTriggerReason,
} from "./ProviderAccountFailover.ts";
import { removeManagedAccountSlot, writeManagedSlotFile } from "./ManagedAccountSlot.ts";
import { removeAccountSecret, writeAccountSecret } from "./ProviderAccountSecretVault.ts";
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
  }) => Effect.Effect<Option.Option<ProviderAccountExecutionBinding>, ProviderAccountError>;

  readonly getThreadExecutionBinding: (
    threadId: ThreadId,
  ) => Effect.Effect<Option.Option<ProviderAccountExecutionBinding>, ProviderAccountError>;

  /** Phase 2 failover hook: records cooldown/reauth state and evaluates next backup account. */
  readonly recordAccountFailureAndPlanFailover: (input: {
    readonly instanceId: ProviderInstanceId;
    readonly accountId: ProviderAccountId;
    readonly trigger: FailoverTriggerReason;
    readonly retryAtMs?: number | null;
    readonly failoversAlreadyPerformed?: number;
    readonly organizationAllowsFailover?: boolean;
  }) => Effect.Effect<FailoverDecision, ProviderAccountError>;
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
  const probeHooks = Option.getOrElse(probeHooksOpt, () => ({}));

  // Serializes all account mutations and switches to prevent concurrent route/version races.
  const mutationLock = yield* Semaphore.make(1);

  const getEnvironmentId = Effect.gen(function* () {
    if (Option.isSome(envIdentity)) {
      return yield* envIdentity.value.getEnvironmentId.pipe(
        Effect.orElseSucceed(() => EnvironmentId.make("local")),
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

      if (existingAccounts.length === 0) {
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
        const first = existingAccounts[0]!;
        const route: ProviderAccountRoute = {
          scopeKey: ProviderAccountStore.routeScopeKey(input.environmentId, input.instanceId),
          environmentId: input.environmentId,
          providerInstanceId: input.instanceId,
          driverKind: input.driverKind,
          activeAccountId: first.id,
          orderAccountIds: existingAccounts.map((a) => a.id),
          pausedAccountIds: [],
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
        yield* providerRegistryOpt.value.refreshInstance(instanceId).pipe(Effect.ignoreCause);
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
    const instances: Array<ProviderAccountsInstanceSummary> = [];
    for (const entry of entries) {
      const { accounts, route } = yield* ensureInstanceSeeded({
        environmentId,
        ...entry,
      });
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
        withQuota.push({
          account,
          quota: Option.getOrNull(quotaOpt),
          isActive: route.activeAccountId === account.id,
          isPaused: pausedSet.has(account.id),
        });
      }

      instances.push({
        instanceId: entry.instanceId,
        driverKind: entry.driverKind,
        providerKind: entry.providerKind,
        capabilities: capabilitiesForProvider(
          entry.providerKind,
          entry.driverKind,
          entry.config.config,
        ),
        route,
        accounts: withQuota,
      });
    }

    return { instances };
  });

  const addAccount: ProviderAccountServiceShape["addAccount"] = (input) =>
    mutationLock.withPermit(
      Effect.gen(function* () {
        const environmentId = yield* getEnvironmentId;
        const resolved = yield* resolveInstanceEntry(input.instanceId);
        if (!resolved.capabilities.canAddAccount) {
          return yield* new ProviderAccountError({
            code: "unsupported-operation",
            instanceId: input.instanceId,
            detail:
              resolved.capabilities.notes ??
              `Adding managed accounts is not supported for '${input.instanceId}'.`,
          });
        }

        const { route: currentRoute } = yield* ensureInstanceSeeded({
          environmentId,
          instanceId: resolved.instanceId,
          config: resolved.config,
          driverKind: resolved.driverKind,
          providerKind: resolved.providerKind,
        });

        const accountId = input.accountId ?? generateAccountId(resolved.providerKind);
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

        let secretRef: string | null = null;
        if (secretPayload) {
          secretRef = yield* writeAccountSecret({
            driverKind: resolved.driverKind,
            accountId,
            revision: 1,
            payload: secretPayload,
          }).pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore));
        }

        const prepared = yield* provideAdapterServices(
          prepareManagedAccountSlot({
            stateDir: serverConfig.stateDir,
            driverKind: resolved.driverKind,
            providerKind: resolved.providerKind,
            instanceConfig: resolved.config,
            accountId,
            authMethod: input.authMethod,
            ...(input.sourceProfilePath ? { sourceProfilePath: input.sourceProfilePath } : {}),
            ...(secretPayload ? { secretPayload } : {}),
          }),
        );

        const now = DateTime.formatIso(yield* DateTime.now);
        const initialStatus =
          secretPayload || input.authMethod === "profile-dir" ? "active" : "needs-reauth";
        const account: ProviderAccount = {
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
          accountIdentity: input.identityHint ?? null,
          status: initialStatus,
          cooldownUntilMs: null,
          isDefaultMigrated: false,
          createdAt: now,
          updatedAt: now,
        };
        yield* store.upsertAccount(account);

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
        yield* store.upsertRoute(nextRoute);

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
  )(function* (input) {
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
    const outcome = yield* provideAdapterServices(
      validateProviderAccount({
        account,
        instanceConfig: resolved.config,
      }),
    );
    const now = DateTime.formatIso(yield* DateTime.now);
    const updated: ProviderAccount = {
      ...account,
      status: outcome.status,
      accountIdentity: outcome.identity
        ? { ...account.accountIdentity, ...outcome.identity }
        : account.accountIdentity,
      updatedAt: now,
    };
    yield* store.upsertAccount(updated);
    return {
      account: updated,
      valid: outcome.valid,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
    };
  });

  const updateAccount: ProviderAccountServiceShape["updateAccount"] = (input) =>
    mutationLock.withPermit(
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
          if (Option.isNone(targetOpt) || targetOpt.value.providerInstanceId !== input.instanceId) {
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
            const oldSecretRef = target.secretRef;
            nextSecretRef = yield* writeAccountSecret({
              driverKind: resolved.driverKind,
              accountId: target.id,
              revision: nextRevision,
              payload: {
                ...(input.apiKey !== undefined ? { apiKey: input.apiKey } : {}),
                ...(input.tokenSnapshotJson !== undefined
                  ? { tokenSnapshotJson: input.tokenSnapshotJson }
                  : {}),
              },
            }).pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore));

            if (oldSecretRef && oldSecretRef !== nextSecretRef) {
              yield* removeAccountSecret(oldSecretRef).pipe(
                Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
              );
            }

            if (target.profilePath && input.tokenSnapshotJson !== undefined) {
              const relativeTarget =
                resolved.providerKind === "codex"
                  ? "auth.json"
                  : resolved.providerKind === "antigravity"
                    ? path.join("antigravity-acp", "acp_token.json")
                    : resolved.providerKind === "opencode"
                      ? path.join("data", "opencode", "auth.json")
                      : resolved.providerKind === "claude"
                        ? ".credentials.json"
                        : null;
              if (relativeTarget) {
                yield* provideAdapterServices(
                  writeManagedSlotFile({
                    stateDir: serverConfig.stateDir,
                    driverKind: resolved.driverKind,
                    accountId: target.id,
                    slotPath: target.profilePath,
                    relativePath: relativeTarget,
                    content: input.tokenSnapshotJson,
                  }),
                );
              }
            }
            yield* store.pruneStaleQuotas(target.id, nextRevision);
            if (currentRoute.activeAccountId === target.id) {
              shouldRebuild = true;
            }
          }

          if (input.paused === true) {
            nextPaused.add(target.id);
          } else if (input.paused === false) {
            nextPaused.delete(target.id);
          }

          target = {
            ...target,
            ...(input.label !== undefined ? { label: input.label } : {}),
            secretRef: nextSecretRef,
            credentialRevision: nextRevision,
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
          yield* store.upsertAccount(target);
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
        yield* store.upsertRoute(nextRoute);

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
    mutationLock.withPermit(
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

        if (target.profilePath && target.authMethod !== "profile-dir") {
          yield* provideAdapterServices(
            removeManagedAccountSlot({
              stateDir: serverConfig.stateDir,
              driverKind: resolved.driverKind,
              accountId: target.id,
              slotPath: target.profilePath,
            }),
          );
        }

        if (target.secretRef) {
          yield* removeAccountSecret(target.secretRef).pipe(
            Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
          );
        }

        yield* store.deleteAccount(target.id);

        const nextOrder = currentRoute.orderAccountIds.filter((id) => id !== target.id);
        const nextPaused = currentRoute.pausedAccountIds.filter((id) => id !== target.id);
        const pausedSet = new Set(nextPaused);
        const wasActive = currentRoute.activeAccountId === target.id;
        const nextActive = wasActive
          ? (nextOrder.find((id) => !pausedSet.has(id)) ?? nextOrder[0] ?? null)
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
        yield* store.upsertRoute(nextRoute);

        if (wasActive) {
          yield* rebuildAndRefreshInstance(resolved.instanceId);
        }

        return {
          removedAccountId: target.id,
          route: nextRoute,
        };
      }),
    );

  const switchAccount: ProviderAccountServiceShape["switchAccount"] = (input) =>
    mutationLock.withPermit(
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
        yield* store.upsertRoute(nextRoute);

        // Rebuild instance so new turns/sessions receive the switched account's isolated environment.
        // Already running threads keep their pinned binding in `provider_account_thread_bindings`.
        yield* rebuildAndRefreshInstance(resolved.instanceId);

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
  )(function* (input) {
    const environmentId = yield* getEnvironmentId;
    const resolved = yield* resolveInstanceEntry(input.instanceId);
    const { accounts, route } = yield* ensureInstanceSeeded({
      environmentId,
      instanceId: resolved.instanceId,
      config: resolved.config,
      driverKind: resolved.driverKind,
      providerKind: resolved.providerKind,
    });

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

    const quotas: Array<ProviderAccountQuotaSnapshot> = [];
    for (const account of targets) {
      const result = yield* provideAdapterServices(
        probeProviderAccountQuota({
          account,
          instanceConfig: resolved.config,
        }),
      );
      yield* store.pruneStaleQuotas(account.id, account.credentialRevision);
      yield* store.upsertQuota(result.quota);
      quotas.push(result.quota);

      if (result.identityUpdate || result.statusHint || result.quota.retryAtMs != null) {
        const now = DateTime.formatIso(yield* DateTime.now);
        yield* store.upsertAccount({
          ...account,
          ...(result.statusHint ? { status: result.statusHint } : {}),
          ...(result.identityUpdate
            ? {
                accountIdentity: {
                  ...account.accountIdentity,
                  ...result.identityUpdate,
                },
              }
            : {}),
          ...(result.quota.state === "rate-limited" && result.quota.retryAtMs != null
            ? { cooldownUntilMs: result.quota.retryAtMs }
            : result.quota.state === "ok"
              ? { cooldownUntilMs: null }
              : {}),
          updatedAt: now,
        });
      }
    }

    return {
      instanceId: resolved.instanceId,
      quotas,
    };
  });

  const resolveActiveInjection: ProviderAccountServiceShape["resolveActiveInjection"] = Effect.fn(
    "ProviderAccountService.resolveActiveInjection",
  )(function* (instanceId) {
    const environmentId = yield* getEnvironmentId;
    const map = yield* getConfigMap();
    const instanceConfig = map[instanceId];
    if (!instanceConfig) return Option.none();
    const providerKind = classifyProviderAccountKind(instanceConfig.driver, instanceConfig.config);
    if (providerKind === null) return Option.none();
    const routeOpt = yield* store.getRoute(environmentId, instanceId);
    if (Option.isNone(routeOpt) || routeOpt.value.activeAccountId === null) {
      return Option.none();
    }
    const accountOpt = yield* store.getAccountById(routeOpt.value.activeAccountId);
    if (Option.isNone(accountOpt)) return Option.none();
    const account = accountOpt.value;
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
    const providerKind = classifyProviderAccountKind(instanceConfig.driver, instanceConfig.config);
    if (providerKind === null) return Option.none();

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
    if (!activeAccount) return Option.none();

    const binding: ProviderAccountExecutionBinding = {
      accountId: activeAccount.id,
      credentialRevision: activeAccount.credentialRevision,
      providerInstanceId: input.instanceId,
      driverKind: instanceConfig.driver,
      boundAt: DateTime.formatIso(yield* DateTime.now),
    };
    yield* store.upsertThreadBinding(input.threadId, binding);
    return Option.some(binding);
  });

  const getThreadExecutionBinding: ProviderAccountServiceShape["getThreadExecutionBinding"] = (
    threadId,
  ) => store.getThreadBinding(threadId);

  const recordAccountFailureAndPlanFailover: ProviderAccountServiceShape["recordAccountFailureAndPlanFailover"] =
    (input) =>
      mutationLock.withPermit(
        Effect.gen(function* () {
          const environmentId = yield* getEnvironmentId;
          const resolved = yield* resolveInstanceEntry(input.instanceId);
          const { accounts, route } = yield* ensureInstanceSeeded({
            environmentId,
            instanceId: resolved.instanceId,
            config: resolved.config,
            driverKind: resolved.driverKind,
            providerKind: resolved.providerKind,
          });
          const nowMs = yield* Clock.currentTimeMillis;
          const nowIso = DateTime.formatIso(yield* DateTime.now);
          const policy = resolveFailoverPolicy(route);

          const updatedAccounts: Array<ProviderAccount> = [];
          for (const account of accounts) {
            if (account.id !== input.accountId) {
              updatedAccounts.push(account);
              continue;
            }
            const nextAccount: ProviderAccount =
              input.trigger === "stale-token"
                ? { ...account, status: "needs-reauth", updatedAt: nowIso }
                : input.trigger === "rate-limited" || input.trigger === "quota-exhausted"
                  ? {
                      ...account,
                      cooldownUntilMs: computeCooldownUntilMs({
                        nowMs,
                        retryAtMs: input.retryAtMs ?? null,
                        policy,
                      }),
                      updatedAt: nowIso,
                    }
                  : account;
            if (nextAccount !== account) {
              yield* store.upsertAccount(nextAccount);
            }
            updatedAccounts.push(nextAccount);
          }

          const quotasByAccountId = new Map<ProviderAccountId, ProviderAccountQuotaSnapshot>();
          for (const account of updatedAccounts) {
            const quotaOpt = yield* store.getQuotaForRevision(
              account.id,
              account.credentialRevision,
            );
            if (Option.isSome(quotaOpt)) {
              quotasByAccountId.set(account.id, quotaOpt.value);
            }
          }

          return evaluateFailoverCandidate({
            route,
            accounts: updatedAccounts,
            quotasByAccountId,
            currentAccountId: input.accountId,
            trigger: input.trigger,
            nowMs,
            ...(input.failoversAlreadyPerformed !== undefined
              ? { failoversAlreadyPerformed: input.failoversAlreadyPerformed }
              : {}),
            ...(input.organizationAllowsFailover !== undefined
              ? { organizationAllowsFailover: input.organizationAllowsFailover }
              : {}),
          });
        }),
      );

  return ProviderAccountService.of({
    listAccounts,
    addAccount,
    validateAccount,
    updateAccount,
    removeAccount,
    switchAccount,
    refreshQuota,
    resolveActiveInjection,
    bindThreadExecution,
    getThreadExecutionBinding,
    recordAccountFailureAndPlanFailover,
  });
});

export const layer = Layer.effect(ProviderAccountService, make);
