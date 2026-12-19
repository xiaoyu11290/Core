import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX core_binding_members ON core_task_thread_bindings(card_id,last_active_at DESC)`;
  yield* sql`CREATE INDEX core_nodes_revision ON core_task_timeline_nodes(card_id,revision_num,seq)`;
  yield* sql`CREATE INDEX core_pending_child ON core_task_timeline_nodes(root_thread_id,thread_id,created_at,node_id) WHERE sync_state='pending_claim'`;
});
