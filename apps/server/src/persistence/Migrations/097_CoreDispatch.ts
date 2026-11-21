import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE core_dispatch (
    id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, project_id TEXT NOT NULL, command_json TEXT NOT NULL,
    choices_json TEXT NOT NULL, deadline INTEGER, state TEXT NOT NULL, picked_json TEXT,
    error TEXT, task_id TEXT, created INTEGER NOT NULL)`;
  yield* sql`CREATE INDEX core_dispatch_thread_state ON core_dispatch(thread_id,state)`;
});
