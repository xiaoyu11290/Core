import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// NULL means no usage object (including a malformed legacy payload). The smallest valid Julian
// date is 0, so -1 sorts missing/unparseable dates last. 1e99 marks unusual strings for a lazy
// read-time fallback. In particular SQLite refuses to index julianday('now')/('subsec').
export const addShellUsageDate = `
  ALTER TABLE orchestration_v2_projection_provider_turns
  ADD COLUMN shell_usage_date REAL GENERATED ALWAYS AS (
    CASE WHEN json_valid(payload_json) THEN
      CASE WHEN json_type(payload_json, '$.tokenUsage') = 'object' THEN
        CASE
          WHEN json_extract(payload_json, '$.tokenUsage.updatedAt') IS NULL THEN -1.0
          WHEN CAST(json_extract(payload_json, '$.tokenUsage.updatedAt') AS TEXT) GLOB '[0-9+-]*'
            THEN coalesce(julianday(json_extract(payload_json, '$.tokenUsage.updatedAt')), -1.0)
          ELSE 1e99
        END
      END
    END
  ) VIRTUAL
`;
export const addShellUsageIndex = `
  CREATE INDEX orchestration_v2_provider_turns_shell_usage_idx
  ON orchestration_v2_projection_provider_turns(provider_thread_id, shell_usage_date DESC, ordinal DESC)
  WHERE shell_usage_date IS NOT NULL
`;

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe(addShellUsageDate);
  yield* sql.unsafe(addShellUsageIndex);
});
