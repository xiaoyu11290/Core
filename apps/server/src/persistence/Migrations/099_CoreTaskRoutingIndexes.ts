import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_subagents_turn_start_idx
    ON orchestration_v2_projection_subagents(thread_id, subagent_id)
    WHERE status NOT IN ('interrupted', 'failed', 'cancelled')
      AND (origin = 'provider_native' OR status != 'completed')
  `;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_subagents_assignment_idx
    ON orchestration_v2_projection_subagents(thread_id, run_id)
    WHERE origin = 'app_owned' AND status != 'cancelled'
  `;
});
