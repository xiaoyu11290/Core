import {
  EnvironmentId,
  ProviderAccount,
  ProviderAccountError,
  ProviderAccountExecutionBinding,
  ProviderAccountFailoverPolicy,
  ProviderAccountFailoverEvent,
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
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const eventJson = Schema.fromJsonString(ProviderAccountFailoverEvent);
const decodeEvent = Schema.decodeUnknownSync(eventJson);
const encodeEvent = Schema.encodeSync(eventJson);

const decodeIdentity = Schema.decodeUnknownOption(Schema.fromJsonString(ProviderAccountIdentity));
const encodeIdentity = Schema.encodeSync(Schema.fromJsonString(ProviderAccountIdentity));
const decodeAccountIdArray = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ProviderAccountId)),
);
const encodeAccountIdArray = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(ProviderAccountId)),
);
const decodeFailoverPolicy = Schema.decodeUnknownOption(
  Schema.fromJsonString(ProviderAccountFailoverPolicy),
);
const encodeFailoverPolicy = Schema.encodeSync(
  Schema.fromJsonString(ProviderAccountFailoverPolicy),
);
const decodeWindows = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ServerProviderUsageWindow)),
);
const encodeWindows = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(ServerProviderUsageWindow)),
);
const decodeBalances = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ProviderAccountBalanceAmount)),
);
const encodeBalances = Schema.encodeSync(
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

export function routeScopeKey(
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

export interface PendingAccountRemoval {
  readonly accountId: ProviderAccountId;
  readonly scope: string;
  readonly driverKind: ProviderDriverKind;
  readonly slotPath: string | null;
  readonly secretRevision: number | null;
}
export interface PendingRevision {
  readonly accountId: ProviderAccountId;
  readonly scope: string;
  readonly driverKind: ProviderDriverKind;
  readonly revision: number;
}
export interface ProviderAccountStoreShape {
  readonly enqueueRevision: (entry: PendingRevision) => Effect.Effect<void, ProviderAccountError>;
  readonly pendingRevisions: (
    scope: string,
  ) => Effect.Effect<readonly PendingRevision[], ProviderAccountError>;
  readonly finishRevision: (entry: PendingRevision) => Effect.Effect<void, ProviderAccountError>;
  readonly enqueueRemoval: (
    entry: PendingAccountRemoval,
  ) => Effect.Effect<void, ProviderAccountError>;
  readonly pendingRemovals: (
    filter: { scope: string } | { id: ProviderAccountId },
  ) => Effect.Effect<readonly PendingAccountRemoval[], ProviderAccountError>;
  readonly finishRemoval: (id: ProviderAccountId) => Effect.Effect<void, ProviderAccountError>;
  readonly transaction: <A>(
    effect: Effect.Effect<A, ProviderAccountError>,
  ) => Effect.Effect<A, ProviderAccountError>;
  readonly appendFailover: (
    scopeKey: string,
    event: ProviderAccountFailoverEvent,
  ) => Effect.Effect<void, ProviderAccountError>;
  readonly recentFailovers: (
    scopeKey: string,
  ) => Effect.Effect<ReadonlyArray<ProviderAccountFailoverEvent>, ProviderAccountError>;
  readonly settleContinuation: (
    threadId: ThreadId,
    idempotencyKey: string,
  ) => Effect.Effect<void, ProviderAccountError>;
  readonly runFailover: (
    scopeKey: string,
    threadId: ThreadId,
    runId: string,
  ) => Effect.Effect<ProviderAccountFailoverEvent | undefined, ProviderAccountError>;
  readonly turnFailovers: (
    scopeKey: string,
    threadId: ThreadId,
    rootRunId: string,
  ) => Effect.Effect<ReadonlyArray<ProviderAccountFailoverEvent>, ProviderAccountError>;

  readonly listAccountsByInstance: (
    environmentId: EnvironmentId,
    providerInstanceId: ProviderInstanceId,
  ) => Effect.Effect<ReadonlyArray<ProviderAccount>, ProviderAccountError>;

  readonly getAccountById: (
    accountId: ProviderAccountId,
  ) => Effect.Effect<Option.Option<ProviderAccount>, ProviderAccountError>;

  readonly upsertAccount: (account: ProviderAccount) => Effect.Effect<void, ProviderAccountError>;

  readonly deleteAccount: (
    accountId: ProviderAccountId,
  ) => Effect.Effect<void, ProviderAccountError>;

  readonly getRoute: (
    environmentId: EnvironmentId,
    providerInstanceId: ProviderInstanceId,
  ) => Effect.Effect<Option.Option<ProviderAccountRoute>, ProviderAccountError>;

  readonly upsertRoute: (route: ProviderAccountRoute) => Effect.Effect<void, ProviderAccountError>;

  readonly getQuotaForRevision: (
    accountId: ProviderAccountId,
    credentialRevision: number,
  ) => Effect.Effect<Option.Option<ProviderAccountQuotaSnapshot>, ProviderAccountError>;

  readonly upsertQuota: (
    quota: ProviderAccountQuotaSnapshot,
  ) => Effect.Effect<void, ProviderAccountError>;

  readonly pruneStaleQuotas: (
    accountId: ProviderAccountId,
    currentRevision: number,
  ) => Effect.Effect<number, ProviderAccountError>;

  readonly deleteAllQuotasForAccount: (
    accountId: ProviderAccountId,
  ) => Effect.Effect<void, ProviderAccountError>;

  readonly upsertThreadBinding: (
    threadId: ThreadId,
    binding: ProviderAccountExecutionBinding,
  ) => Effect.Effect<void, ProviderAccountError>;

  readonly getThreadBinding: (
    threadId: ThreadId,
  ) => Effect.Effect<Option.Option<ProviderAccountExecutionBinding>, ProviderAccountError>;
}

export class ProviderAccountStore extends Context.Service<
  ProviderAccountStore,
  ProviderAccountStoreShape
>()("t3/provider/accounts/ProviderAccountStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const listAccountsByInstance: ProviderAccountStoreShape["listAccountsByInstance"] = (
    environmentId,
    providerInstanceId,
  ) =>
    sql<AccountRow>`
      SELECT
        id, environment_id, driver_kind, provider_kind, provider_instance_id,
        label, auth_method, profile_path, secret_ref, credential_revision,
        account_identity_json, status, cooldown_until_ms, is_default_migrated,
        created_at, updated_at
      FROM provider_accounts
      WHERE environment_id = ${environmentId} AND provider_instance_id = ${providerInstanceId}
      ORDER BY created_at ASC, id ASC
    `.pipe(
      Effect.map((rows) => rows.map(rowToAccount)),
      Effect.mapError(() =>
        persistenceFailure(`Failed to list accounts for instance '${providerInstanceId}'.`),
      ),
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

  const upsertAccount: ProviderAccountStoreShape["upsertAccount"] = (account) => {
    const identityJson =
      account.accountIdentity != null ? encodeIdentity(account.accountIdentity) : null;
    return sql`
      INSERT INTO provider_accounts (
        id, environment_id, driver_kind, provider_kind, provider_instance_id,
        label, auth_method, profile_path, secret_ref, credential_revision,
        account_identity_json, status, cooldown_until_ms, is_default_migrated,
        created_at, updated_at
      ) VALUES (
        ${account.id},
        ${account.environmentId},
        ${account.driverKind},
        ${account.providerKind},
        ${account.providerInstanceId},
        ${account.label},
        ${account.authMethod},
        ${account.profilePath ?? null},
        ${account.secretRef ?? null},
        ${account.credentialRevision},
        ${identityJson},
        ${account.status},
        ${account.cooldownUntilMs ?? null},
        ${account.isDefaultMigrated ? 1 : 0},
        ${account.createdAt},
        ${account.updatedAt}
      )
      ON CONFLICT(id) DO UPDATE SET
        label = excluded.label,
        auth_method = excluded.auth_method,
        profile_path = excluded.profile_path,
        secret_ref = excluded.secret_ref,
        credential_revision = excluded.credential_revision,
        account_identity_json = excluded.account_identity_json,
        status = excluded.status,
        cooldown_until_ms = excluded.cooldown_until_ms,
        updated_at = excluded.updated_at
    `.pipe(
      Effect.asVoid,
      Effect.mapError(() => persistenceFailure(`Failed to save account '${account.id}'.`)),
    );
  };

  const deleteAccount: ProviderAccountStoreShape["deleteAccount"] = Effect.fn(
    "ProviderAccountStore.deleteAccount",
  )(function* (accountId) {
    yield* Effect.gen(function* () {
      yield* sql`DELETE FROM provider_account_quota WHERE account_id = ${accountId}`;
      yield* sql`DELETE FROM provider_accounts WHERE id = ${accountId}`;
    }).pipe(Effect.mapError(() => persistenceFailure(`Failed to delete account '${accountId}'.`)));
  });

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

  const upsertRoute: ProviderAccountStoreShape["upsertRoute"] = (route) => {
    const orderJson = encodeAccountIdArray(route.orderAccountIds);
    const pausedJson = encodeAccountIdArray(route.pausedAccountIds);
    const failoverJson =
      route.failoverPolicy != null ? encodeFailoverPolicy(route.failoverPolicy) : null;
    return sql`
      INSERT INTO provider_account_routes (
        scope_key, environment_id, provider_instance_id, driver_kind,
        active_account_id, order_account_ids_json, paused_account_ids_json,
        failover_policy_json, version, updated_at
      ) VALUES (
        ${route.scopeKey},
        ${route.environmentId},
        ${route.providerInstanceId},
        ${route.driverKind},
        ${route.activeAccountId},
        ${orderJson},
        ${pausedJson},
        ${failoverJson},
        ${route.version},
        ${route.updatedAt}
      )
      ON CONFLICT(scope_key) DO UPDATE SET
        active_account_id = excluded.active_account_id,
        order_account_ids_json = excluded.order_account_ids_json,
        paused_account_ids_json = excluded.paused_account_ids_json,
        failover_policy_json = excluded.failover_policy_json,
        version = excluded.version,
        updated_at = excluded.updated_at
    `.pipe(
      Effect.asVoid,
      Effect.mapError(() =>
        persistenceFailure(`Failed to save account route for '${route.providerInstanceId}'.`),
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

  const upsertQuota: ProviderAccountStoreShape["upsertQuota"] = (quota) => {
    const windowsJson = encodeWindows(quota.windows);
    const balancesJson = quota.balances !== undefined ? encodeBalances(quota.balances) : null;
    return sql`
      INSERT INTO provider_account_quota (
        account_id, credential_revision, state, windows_json, balances_json,
        reset_at, checked_at, retry_at_ms, error_message, source
      ) VALUES (
        ${quota.accountId},
        ${quota.credentialRevision},
        ${quota.state},
        ${windowsJson},
        ${balancesJson},
        ${quota.resetAt ?? null},
        ${quota.checkedAt},
        ${quota.retryAtMs ?? null},
        ${quota.errorMessage ?? null},
        ${quota.source ?? null}
      )
      ON CONFLICT(account_id, credential_revision) DO UPDATE SET
        state = excluded.state,
        windows_json = excluded.windows_json,
        balances_json = excluded.balances_json,
        reset_at = excluded.reset_at,
        checked_at = excluded.checked_at,
        retry_at_ms = excluded.retry_at_ms,
        error_message = excluded.error_message,
        source = excluded.source
    `.pipe(
      Effect.asVoid,
      Effect.mapError(() => persistenceFailure(`Failed to store quota for '${quota.accountId}'.`)),
    );
  };

  const pruneStaleQuotas: ProviderAccountStoreShape["pruneStaleQuotas"] = Effect.fn(
    "ProviderAccountStore.pruneStaleQuotas",
  )(function* (accountId, currentRevision) {
    return yield* Effect.gen(function* () {
      const stale = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count
        FROM provider_account_quota
        WHERE account_id = ${accountId} AND credential_revision < ${currentRevision}
      `;
      const count = Number(stale[0]?.count ?? 0);
      if (count > 0) {
        yield* sql`
          DELETE FROM provider_account_quota
          WHERE account_id = ${accountId} AND credential_revision < ${currentRevision}
        `;
      }
      return count;
    }).pipe(
      Effect.mapError(() => persistenceFailure(`Failed to prune stale quotas for '${accountId}'.`)),
    );
  });

  const deleteAllQuotasForAccount: ProviderAccountStoreShape["deleteAllQuotasForAccount"] = (
    accountId,
  ) =>
    sql`DELETE FROM provider_account_quota WHERE account_id = ${accountId}`.pipe(
      Effect.asVoid,
      Effect.mapError(() => persistenceFailure(`Failed to clear quotas for '${accountId}'.`)),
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
    enqueueRevision: Effect.fn("ProviderAccountStore.enqueueRevision")((entry: PendingRevision) =>
      sql`INSERT OR IGNORE INTO provider_account_revision_cleanup(account_id,scope_key,driver_kind,revision)
        VALUES (${entry.accountId},${entry.scope},${entry.driverKind},${entry.revision})`.pipe(
        Effect.asVoid,
        Effect.mapError(() => persistenceFailure("Could not journal credential rotation.")),
      ),
    ),
    pendingRevisions: Effect.fn("ProviderAccountStore.pendingRevisions")((scope: string) =>
      sql<{
        account_id: string;
        driver_kind: string;
        revision: number;
      }>`SELECT account_id,driver_kind,revision
        FROM provider_account_revision_cleanup WHERE scope_key=${scope} ORDER BY rowid LIMIT 16`.pipe(
        Effect.map((rows) =>
          rows.map((row) => ({
            accountId: ProviderAccountId.make(row.account_id),
            driverKind: ProviderDriverKind.make(row.driver_kind),
            revision: row.revision,
            scope,
          })),
        ),
        Effect.mapError(() => persistenceFailure("Could not read credential rotation journal.")),
      ),
    ),
    finishRevision: Effect.fn("ProviderAccountStore.finishRevision")((entry: PendingRevision) =>
      sql`DELETE FROM provider_account_revision_cleanup WHERE account_id=${entry.accountId}
        AND driver_kind=${entry.driverKind} AND revision=${entry.revision} AND scope_key=${entry.scope}`.pipe(
        Effect.asVoid,
        Effect.mapError(() => persistenceFailure("Could not finish credential rotation cleanup.")),
      ),
    ),
    enqueueRemoval: Effect.fn("ProviderAccountStore.enqueueRemoval")(
      (entry: PendingAccountRemoval) =>
        sql`INSERT INTO provider_account_cleanup
      (account_id, scope_key, driver_kind, slot_path, secret_revision)
      VALUES (${entry.accountId}, ${entry.scope}, ${entry.driverKind}, ${entry.slotPath}, ${entry.secretRevision})`.pipe(
          Effect.asVoid,
          Effect.mapError(() => persistenceFailure("Could not enqueue account cleanup.")),
        ),
    ),
    pendingRemovals: Effect.fn("ProviderAccountStore.pendingRemovals")(
      (filter: { scope: string } | { id: ProviderAccountId }) =>
        sql<{
          account_id: string;
          scope_key: string;
          driver_kind: string;
          slot_path: string | null;
          secret_revision: number | null;
        }>`
      SELECT account_id, scope_key, driver_kind, slot_path, secret_revision FROM provider_account_cleanup
      WHERE ${"id" in filter ? sql`account_id = ${filter.id}` : sql`scope_key = ${filter.scope}`} ORDER BY rowid LIMIT 16`.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              accountId: ProviderAccountId.make(row.account_id),
              scope: row.scope_key,
              driverKind: ProviderDriverKind.make(row.driver_kind),
              slotPath: row.slot_path,
              secretRevision: row.secret_revision,
            })),
          ),
          Effect.mapError(() => persistenceFailure("Could not read pending account cleanup.")),
        ),
    ),
    finishRemoval: Effect.fn("ProviderAccountStore.finishRemoval")((id: ProviderAccountId) =>
      sql`DELETE FROM provider_account_cleanup WHERE account_id = ${id}`.pipe(
        Effect.asVoid,
        Effect.mapError(() => persistenceFailure("Could not finish account cleanup.")),
      ),
    ),
    transaction: Effect.fn("ProviderAccountStore.transaction")(
      <A>(effect: Effect.Effect<A, ProviderAccountError>) =>
        sql.withTransaction(effect).pipe(
          Effect.catchTags({
            SqlError: () => Effect.fail(persistenceFailure("Account transaction failed.")),
          }),
        ),
    ),
    appendFailover: Effect.fn("ProviderAccountStore.appendFailover")(
      (scopeKey: string, event: ProviderAccountFailoverEvent) =>
        sql`
      INSERT INTO provider_account_failover_events
        (scope_key, idempotency_key, thread_id, root_run_id, run_id, payload_json, resume_pending)
      VALUES
        (${scopeKey}, ${event.idempotencyKey}, ${event.threadId}, ${event.rootRunId}, ${event.runId}, ${encodeEvent(event)}, ${event.resumedMode === "automatic" ? 1 : 0})
    `.pipe(
          Effect.asVoid,
          Effect.mapError(() => persistenceFailure("Failed to save account failover.")),
        ),
    ),
    recentFailovers: Effect.fn("ProviderAccountStore.recentFailovers")((scopeKey: string) =>
      sql<{ payload_json: string }>`
      SELECT payload_json FROM provider_account_failover_events
      WHERE scope_key = ${scopeKey} ORDER BY rowid DESC LIMIT 20
    `.pipe(
        Effect.map((rows) => rows.map((row) => decodeEvent(row.payload_json))),
        Effect.mapError(() => persistenceFailure("Failed to read recent account failovers.")),
      ),
    ),
    settleContinuation: Effect.fn("ProviderAccountStore.settleContinuation")(
      (threadId: ThreadId, idempotencyKey: string) =>
        sql`
        UPDATE provider_account_failover_events SET resume_pending = 0
        WHERE thread_id = ${threadId} AND idempotency_key = ${idempotencyKey}
      `.pipe(
          Effect.asVoid,
          Effect.mapError(() => persistenceFailure("Failed to settle account continuation.")),
        ),
    ),
    runFailover: Effect.fn("ProviderAccountStore.runFailover")(
      (scopeKey: string, threadId: ThreadId, runId: string) =>
        sql<{ payload_json: string }>`
        SELECT payload_json FROM provider_account_failover_events
        WHERE thread_id = ${threadId} AND run_id = ${runId} AND scope_key = ${scopeKey}
        ORDER BY rowid DESC LIMIT 1
      `.pipe(
          Effect.map((rows) => (rows[0] ? decodeEvent(rows[0].payload_json) : undefined)),
          Effect.mapError(() => persistenceFailure("Failed to read run account failover.")),
        ),
    ),
    turnFailovers: Effect.fn("ProviderAccountStore.turnFailovers")(
      (scopeKey: string, threadId: ThreadId, rootRunId: string) =>
        sql<{ payload_json: string }>`
      SELECT payload_json FROM provider_account_failover_events
      WHERE scope_key = ${scopeKey} AND thread_id = ${threadId} AND root_run_id = ${rootRunId}
      ORDER BY rowid
    `.pipe(
          Effect.map((rows) => rows.map((row) => decodeEvent(row.payload_json))),
          Effect.mapError(() => persistenceFailure("Failed to read turn account failovers.")),
        ),
    ),
    listAccountsByInstance,
    getAccountById,
    upsertAccount,
    deleteAccount,
    getRoute,
    upsertRoute,
    getQuotaForRevision,
    upsertQuota,
    pruneStaleQuotas,
    deleteAllQuotasForAccount,
    upsertThreadBinding,
    getThreadBinding,
  });
});

export const layer = Layer.effect(ProviderAccountStore, make);

function makeDefaultMigratedAccountId(instanceId: ProviderInstanceId): ProviderAccountId {
  const sanitized = instanceId.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 50);
  return ProviderAccountId.make(`default-${sanitized}`);
}

export const makeInitialMigratedAccount = Effect.fn(
  "ProviderAccountStore.makeInitialMigratedAccount",
)(function* (input: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly providerKind: ProviderAccountProviderKind;
  readonly label: string;
  readonly authMethod: ProviderAccountAuthMethod;
  readonly profilePath?: string | null;
}) {
  const now = DateTime.formatIso(yield* DateTime.now);
  const id = makeDefaultMigratedAccountId(input.instanceId);
  const account: ProviderAccount = {
    id,
    environmentId: input.environmentId,
    driverKind: input.driverKind,
    providerKind: input.providerKind,
    providerInstanceId: input.instanceId,
    label: input.label,
    authMethod: input.authMethod,
    profilePath: input.profilePath ?? null,
    secretRef: null,
    credentialRevision: 1,
    accountIdentity: null,
    status: "active",
    cooldownUntilMs: null,
    isDefaultMigrated: true,
    createdAt: now,
    updatedAt: now,
  };
  const route: ProviderAccountRoute = {
    scopeKey: routeScopeKey(input.environmentId, input.instanceId),
    environmentId: input.environmentId,
    providerInstanceId: input.instanceId,
    driverKind: input.driverKind,
    activeAccountId: id,
    orderAccountIds: [id],
    pausedAccountIds: [],
    failoverPolicy: null,
    version: 1,
    updatedAt: now,
  };
  return { account, route };
});
