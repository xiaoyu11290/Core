import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE provider_accounts (
      id TEXT PRIMARY KEY,
      environment_id TEXT NOT NULL,
      driver_kind TEXT NOT NULL,
      provider_kind TEXT NOT NULL,
      provider_instance_id TEXT NOT NULL,
      label TEXT NOT NULL,
      auth_method TEXT NOT NULL,
      profile_path TEXT,
      secret_ref TEXT,
      credential_revision INTEGER NOT NULL DEFAULT 1,
      account_identity_json TEXT,
      status TEXT NOT NULL DEFAULT 'unknown',
      cooldown_until_ms INTEGER,
      is_default_migrated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX idx_provider_accounts_env_instance
    ON provider_accounts(environment_id, provider_instance_id)
  `;

  yield* sql`
    CREATE INDEX idx_provider_accounts_driver_kind
    ON provider_accounts(driver_kind)
  `;

  yield* sql`
    CREATE TABLE provider_account_routes (
      scope_key TEXT PRIMARY KEY,
      environment_id TEXT NOT NULL,
      provider_instance_id TEXT NOT NULL,
      driver_kind TEXT NOT NULL,
      active_account_id TEXT,
      order_account_ids_json TEXT NOT NULL DEFAULT '[]',
      paused_account_ids_json TEXT NOT NULL DEFAULT '[]',
      failover_policy_json TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE UNIQUE INDEX idx_provider_account_routes_env_instance
    ON provider_account_routes(environment_id, provider_instance_id)
  `;

  yield* sql`
    CREATE TABLE provider_account_quota (
      account_id TEXT NOT NULL,
      credential_revision INTEGER NOT NULL,
      state TEXT NOT NULL,
      windows_json TEXT NOT NULL DEFAULT '[]',
      balances_json TEXT,
      reset_at TEXT,
      checked_at TEXT NOT NULL,
      retry_at_ms INTEGER,
      error_message TEXT,
      source TEXT,
      PRIMARY KEY (account_id, credential_revision),
      FOREIGN KEY (account_id) REFERENCES provider_accounts(id) ON DELETE CASCADE
    )
  `;

  yield* sql`
    CREATE INDEX idx_provider_account_quota_checked_at
    ON provider_account_quota(checked_at)
  `;

  yield* sql`
    CREATE TABLE provider_account_thread_bindings (
      thread_id TEXT PRIMARY KEY,
      provider_instance_id TEXT NOT NULL,
      driver_kind TEXT NOT NULL,
      account_id TEXT NOT NULL,
      credential_revision INTEGER NOT NULL,
      bound_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX idx_provider_account_thread_bindings_instance
    ON provider_account_thread_bindings(provider_instance_id, account_id)
  `;
});
