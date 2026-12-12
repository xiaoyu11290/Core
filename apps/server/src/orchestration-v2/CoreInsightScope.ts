import { CoreProjectError, type ProjectId, type ThreadId } from "@t3tools/contracts";
// @effect-diagnostics nodeBuiltinImport:off -- byte-compatible SHA-256 for project files and review revisions.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerSettingsService } from "../serverSettings.ts";

export const insightError = (message: string) => new CoreProjectError({ message });
const isError = Schema.is(CoreProjectError);
export const insightFailure = (cause: unknown) =>
  isError(cause) ? cause : insightError("读取项目记录失败，请刷新后重试。");
export const digestText = (s: string) =>
  NodeCrypto.createHash("sha256").update(s, "utf8").digest("hex");
export const encodeInsight = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
export const makeInsightScope = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettingsService;
  return Effect.fn("CoreInsights.scope")(function* ({
    projectId,
    rootThreadId,
  }: {
    projectId: ProjectId;
    rootThreadId: ThreadId;
  }) {
    const config = yield* settings.getSettings;
    const coordinator = config.projectCoordinators[projectId];
    if (!coordinator?.enabled || coordinator.rootThreadId !== rootThreadId)
      return yield* insightError("项目主对话已变更，请重新选择项目。");
    const [project] = yield* sql<{ root: string }>`
      SELECT p.workspace_root AS root
      FROM projection_projects p JOIN orchestration_v2_projection_threads t ON p.project_id=t.project_id
      WHERE p.project_id=${projectId} AND p.archived_at IS NULL AND p.deleted_at IS NULL
      AND t.thread_id=${rootThreadId} AND t.archived_at IS NULL AND t.deleted_at IS NULL
      AND json_extract(t.payload_json,'$.lineage.parentThreadId') IS NULL
      AND json_extract(t.payload_json,'$.forkedFrom') IS NULL
      AND json_extract(t.payload_json,'$.delegatedFrom') IS NULL`;
    if (!project) return yield* insightError("项目不存在或已归档。");
    return { config, coordinator, root: project.root };
  }, Effect.mapError(insightFailure));
});
