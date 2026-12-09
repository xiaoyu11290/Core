import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE provider_account_thread_bindings ADD COLUMN route_version INTEGER`;
  yield* sql`
    CREATE TABLE provider_account_failover_events (
      scope_key TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      root_run_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      resume_pending INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (scope_key, idempotency_key)
    )
  `;
  yield* sql`CREATE INDEX idx_provider_account_failover_pending ON provider_account_failover_events(thread_id) WHERE resume_pending = 1`;
  yield* sql`CREATE INDEX idx_provider_account_failover_run ON provider_account_failover_events(thread_id, run_id)`;
  yield* sql`
    CREATE INDEX idx_provider_account_failover_turn
    ON provider_account_failover_events(scope_key, thread_id, root_run_id)
  `;
});
