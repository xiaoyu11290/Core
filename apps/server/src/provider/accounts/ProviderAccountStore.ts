import {
  EnvironmentId,
  ProviderAccount,
  ProviderAccountError,
  ProviderAccountExecutionBinding,
  ProviderAccountFailoverPolicy,
  ProviderAccountId,
  ProviderAccountIdentity,
  ProviderAccountQuotaSnapshot,
  ProviderAccountRoute,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProviderUsageWindow,
  ProviderAccountBalanceAmount,
  ThreadId,
  type ProviderAccountAuthMethod,
  type ProviderAccountProviderKind,
  type ProviderAccountQuotaState,
  type ProviderAccountStatus,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeIdentity = Schema.decodeUnknownOption(Schema.fromJsonString(ProviderAccountIdentity));
const decodeAccountIdArray = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ProviderAccountId)),
);
const decodeFailoverPolicy = Schema.decodeUnknownOption(
  Schema.fromJsonString(ProviderAccountFailoverPolicy),
);
const decodeWindows = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ServerProviderUsageWindow)),
);
const decodeBalances = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ProviderAccountBalanceAmount)),
);

interface AccountRow {
  readonly id: string;
  readonly environment_id: string;
  readonly driver_kind: string;
  readonly provider_kind: string;
  readonly provider_instance_id: string;
  readonly label: string;
  readonly auth_method: string;
  readonly profile_path: string | null;
  readonly secret_ref: string | null;
  readonly credential_revision: number;
  readonly account_identity_json: string | null;
  readonly status: string;
  readonly cooldown_until_ms: number | null;
  readonly is_default_migrated: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RouteRow {
  readonly scope_key: string;
  readonly environment_id: string;
  readonly provider_instance_id: string;
  readonly driver_kind: string;
  readonly active_account_id: string | null;
  readonly order_account_ids_json: string;
  readonly paused_account_ids_json: string;
  readonly failover_policy_json: string | null;
  readonly version: number;
  readonly updated_at: string;
}

interface QuotaRow {
  readonly account_id: string;
  readonly credential_revision: number;
  readonly state: string;
  readonly windows_json: string;
  readonly balances_json: string | null;
  readonly reset_at: string | null;
  readonly checked_at: string;
  readonly retry_at_ms: number | null;
  readonly error_message: string | null;
  readonly source: string | null;
}

interface ThreadBindingRow {
  readonly thread_id: string;
  readonly provider_instance_id: string;
  readonly driver_kind: string;
  readonly account_id: string;
  readonly credential_revision: number;
  readonly bound_at: string;
  readonly route_version: number | null;
}

function routeScopeKey(
  environmentId: EnvironmentId,
  providerInstanceId: ProviderInstanceId,
): string {
  return `${environmentId}:${providerInstanceId}`;
}

function rowToAccount(row: AccountRow): ProviderAccount {
  const identity =
    row.account_identity_json !== null
      ? Option.getOrNull(decodeIdentity(row.account_identity_json))
      : null;
  return {
    id: ProviderAccountId.make(row.id),
    environmentId: EnvironmentId.make(row.environment_id),
    driverKind: ProviderDriverKind.make(row.driver_kind),
    providerKind: row.provider_kind as ProviderAccountProviderKind,
    providerInstanceId: ProviderInstanceId.make(row.provider_instance_id),
    label: row.label,
    authMethod: row.auth_method as ProviderAccountAuthMethod,
    profilePath: row.profile_path,
    secretRef: row.secret_ref,
    credentialRevision: row.credential_revision,
    accountIdentity: identity,
    status: row.status as ProviderAccountStatus,
    cooldownUntilMs: row.cooldown_until_ms,
    isDefaultMigrated: row.is_default_migrated === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToRoute(row: RouteRow): ProviderAccountRoute {
  return {
    scopeKey: row.scope_key,
    environmentId: EnvironmentId.make(row.environment_id),
    providerInstanceId: ProviderInstanceId.make(row.provider_instance_id),
    driverKind: ProviderDriverKind.make(row.driver_kind),
    activeAccountId:
      row.active_account_id !== null ? ProviderAccountId.make(row.active_account_id) : null,
    orderAccountIds: Option.getOrElse(decodeAccountIdArray(row.order_account_ids_json), () => []),
    pausedAccountIds: Option.getOrElse(decodeAccountIdArray(row.paused_account_ids_json), () => []),
    failoverPolicy:
      row.failover_policy_json !== null
        ? Option.getOrNull(decodeFailoverPolicy(row.failover_policy_json))
        : null,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

function rowToQuota(row: QuotaRow): ProviderAccountQuotaSnapshot {
  const balances =
    row.balances_json !== null
      ? Option.getOrUndefined(decodeBalances(row.balances_json))
      : undefined;
  return {
    accountId: ProviderAccountId.make(row.account_id),
    credentialRevision: row.credential_revision,
    state: row.state as ProviderAccountQuotaState,
    windows: Option.getOrElse(decodeWindows(row.windows_json), () => []),
    ...(balances !== undefined ? { balances } : {}),
    resetAt: row.reset_at,
    checkedAt: row.checked_at,
    retryAtMs: row.retry_at_ms,
    errorMessage: row.error_message,
    source: row.source,
  };
}

function rowToThreadBinding(row: ThreadBindingRow): ProviderAccountExecutionBinding {
  return {
    accountId: ProviderAccountId.make(row.account_id),
    credentialRevision: row.credential_revision,
    providerInstanceId: ProviderInstanceId.make(row.provider_instance_id),
    driverKind: ProviderDriverKind.make(row.driver_kind),
    boundAt: row.bound_at,
    ...(row.route_version === null ? {} : { routeVersion: row.route_version }),
  };
}

function persistenceFailure(detail: string): ProviderAccountError {
  return new ProviderAccountError({ code: "persistence-error", detail });
}

export interface ProviderAccountStoreShape {
  readonly hasStoredManagedAccount: (
    environmentId: EnvironmentId,
    instanceId: ProviderInstanceId,
  ) => Effect.Effect<boolean, ProviderAccountError>;
  readonly getAccountById: (
    accountId: ProviderAccountId,
  ) => Effect.Effect<Option.Option<ProviderAccount>, ProviderAccountError>;
  readonly getRoute: (
    environmentId: EnvironmentId,
    instanceId: ProviderInstanceId,
  ) => Effect.Effect<Option.Option<ProviderAccountRoute>, ProviderAccountError>;
  readonly getQuotaForRevision: (
    accountId: ProviderAccountId,
    credentialRevision: number,
  ) => Effect.Effect<Option.Option<ProviderAccountQuotaSnapshot>, ProviderAccountError>;
  readonly getThreadBinding: (
    threadId: ThreadId,
  ) => Effect.Effect<Option.Option<ProviderAccountExecutionBinding>, ProviderAccountError>;
  readonly upsertThreadBinding: (
    threadId: ThreadId,
    binding: ProviderAccountExecutionBinding,
  ) => Effect.Effect<void, ProviderAccountError>;
}

export class ProviderAccountStore extends Context.Service<
  ProviderAccountStore,
  ProviderAccountStoreShape
>()("t3/provider/accounts/ProviderAccountStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const hasStoredManagedAccount: ProviderAccountStoreShape["hasStoredManagedAccount"] = (
    environmentId,
    instanceId,
  ) =>
    sql<{ exists_flag: number }>`SELECT EXISTS(SELECT 1 FROM provider_accounts
      WHERE environment_id = ${environmentId} AND provider_instance_id = ${instanceId}
        AND (is_default_migrated = 0 OR profile_path IS NOT NULL OR secret_ref IS NOT NULL)) AS exists_flag`.pipe(
      Effect.map((rows) => rows[0]?.exists_flag === 1),
      Effect.mapError(() => persistenceFailure("Could not verify the previous account selection.")),
    );

  const getAccountById: ProviderAccountStoreShape["getAccountById"] = (accountId) =>
    sql<AccountRow>`
      SELECT
        id, environment_id, driver_kind, provider_kind, provider_instance_id,
        label, auth_method, profile_path, secret_ref, credential_revision,
        account_identity_json, status, cooldown_until_ms, is_default_migrated,
        created_at, updated_at
      FROM provider_accounts
      WHERE id = ${accountId}
      LIMIT 1
    `.pipe(
      Effect.map((rows) => (rows[0] ? Option.some(rowToAccount(rows[0])) : Option.none())),
      Effect.mapError(() => persistenceFailure(`Failed to read account '${accountId}'.`)),
    );

  const getRoute: ProviderAccountStoreShape["getRoute"] = (environmentId, providerInstanceId) => {
    const scopeKey = routeScopeKey(environmentId, providerInstanceId);
    return sql<RouteRow>`
      SELECT
        scope_key, environment_id, provider_instance_id, driver_kind,
        active_account_id, order_account_ids_json, paused_account_ids_json,
        failover_policy_json, version, updated_at
      FROM provider_account_routes
      WHERE scope_key = ${scopeKey}
      LIMIT 1
    `.pipe(
      Effect.map((rows) => (rows[0] ? Option.some(rowToRoute(rows[0])) : Option.none())),
      Effect.mapError(() =>
        persistenceFailure(`Failed to read account route for '${providerInstanceId}'.`),
      ),
    );
  };

  const getQuotaForRevision: ProviderAccountStoreShape["getQuotaForRevision"] = (
    accountId,
    credentialRevision,
  ) =>
    sql<QuotaRow>`
      SELECT
        account_id, credential_revision, state, windows_json, balances_json,
        reset_at, checked_at, retry_at_ms, error_message, source
      FROM provider_account_quota
      WHERE account_id = ${accountId} AND credential_revision = ${credentialRevision}
      LIMIT 1
    `.pipe(
      Effect.map((rows) => (rows[0] ? Option.some(rowToQuota(rows[0])) : Option.none())),
      Effect.mapError(() => persistenceFailure(`Failed to read quota for '${accountId}'.`)),
    );

  const upsertThreadBinding: ProviderAccountStoreShape["upsertThreadBinding"] = (
    threadId,
    binding,
  ) =>
    sql`
      INSERT INTO provider_account_thread_bindings (
        thread_id, provider_instance_id, driver_kind, account_id, credential_revision, bound_at, route_version
      ) VALUES (
        ${threadId},
        ${binding.providerInstanceId},
        ${binding.driverKind},
        ${binding.accountId},
        ${binding.credentialRevision},
        ${binding.boundAt},
        ${binding.routeVersion ?? null}
      )
      ON CONFLICT(thread_id) DO UPDATE SET
        provider_instance_id = excluded.provider_instance_id,
        driver_kind = excluded.driver_kind,
        account_id = excluded.account_id,
        credential_revision = excluded.credential_revision,
        bound_at = excluded.bound_at,
        route_version = excluded.route_version
    `.pipe(
      Effect.asVoid,
      Effect.mapError(() =>
        persistenceFailure(`Failed to persist execution binding for thread '${threadId}'.`),
      ),
    );

  const getThreadBinding: ProviderAccountStoreShape["getThreadBinding"] = (threadId) =>
    sql<ThreadBindingRow>`
      SELECT
        thread_id, provider_instance_id, driver_kind, account_id, credential_revision, bound_at, route_version
      FROM provider_account_thread_bindings
      WHERE thread_id = ${threadId}
      LIMIT 1
    `.pipe(
      Effect.map((rows) => (rows[0] ? Option.some(rowToThreadBinding(rows[0])) : Option.none())),
      Effect.mapError(() =>
        persistenceFailure(`Failed to load execution binding for thread '${threadId}'.`),
      ),
    );

  return ProviderAccountStore.of({
    hasStoredManagedAccount,
    getAccountById,
    getRoute,
    getQuotaForRevision,
    getThreadBinding,
    upsertThreadBinding,
  });
});

export const layer = Layer.effect(ProviderAccountStore, make);
