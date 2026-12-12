import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE core_dispatch ADD COLUMN batch_id TEXT`;
  yield* sql`ALTER TABLE core_dispatch ADD COLUMN batch_position INTEGER`;
  yield* sql`CREATE UNIQUE INDEX core_dispatch_batch ON core_dispatch(batch_id,batch_position) WHERE batch_id IS NOT NULL`;
});
