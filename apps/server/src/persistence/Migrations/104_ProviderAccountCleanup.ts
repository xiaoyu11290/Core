import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Outbox for retiring a managed slot/envelope only AFTER its route/account transaction commits.
// No token, key or user-owned profile path is stored here.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE provider_account_cleanup (
    account_id TEXT PRIMARY KEY, scope_key TEXT NOT NULL, driver_kind TEXT NOT NULL,
    slot_path TEXT, secret_revision INTEGER
  )`;
  yield* sql`CREATE INDEX idx_provider_account_cleanup_scope ON provider_account_cleanup(scope_key)`;
  yield* sql`CREATE TABLE provider_account_revision_cleanup (
    account_id TEXT NOT NULL, scope_key TEXT NOT NULL, driver_kind TEXT NOT NULL,
    revision INTEGER NOT NULL, PRIMARY KEY(account_id, driver_kind, revision)
  )`;
  yield* sql`CREATE INDEX idx_provider_account_revision_cleanup_scope
    ON provider_account_revision_cleanup(scope_key)`;
});
