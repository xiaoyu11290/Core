import type {
  CoreCoordinationAction,
  CoreCoordinationQuery,
  CoreCoordinationReceipt,
  CoreCoordinationView,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerSettingsService } from "../serverSettings.ts";
import { makeExchange } from "./CoreCoordinationExchange.ts";
import { makeInbox } from "./CoreCoordinationInbox.ts";
import { coordinationFailure, encodeRows, invalid, type Scope } from "./CoreCoordinationModel.ts";

export const makeCoreCoordination = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettingsService;
  const directory = Effect.fn("CoreCoordination.directory")(function* () {
    const coordinators = (yield* settings.getSettings).projectCoordinators;
    const roots = Object.entries(coordinators).flatMap(([id, record]) =>
      record.enabled && record.rootThreadId ? [[id, record.rootThreadId]] : [],
    );
    const projects = yield* sql<{ id: ProjectId; title: string; rootThreadId: ThreadId }>`
      SELECT p.project_id AS id,p.title,t.thread_id AS rootThreadId
      FROM json_each(${encodeRows(roots)}) authorized
      JOIN projection_projects p ON p.project_id=json_extract(authorized.value,'$[0]') AND p.archived_at IS NULL AND p.deleted_at IS NULL
      JOIN orchestration_v2_projection_threads t ON t.thread_id=json_extract(authorized.value,'$[1]') AND t.project_id=p.project_id
      WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
        AND json_extract(t.payload_json,'$.lineage.parentThreadId') IS NULL
        AND json_extract(t.payload_json,'$.lineage.relationshipToParent') IS NULL
        AND coalesce(json_extract(t.payload_json,'$.lineage.sideChat'),0)=0
        AND json_extract(t.payload_json,'$.delegatedFrom') IS NULL
        AND json_extract(t.payload_json,'$.forkedFrom') IS NULL
      ORDER BY p.title COLLATE NOCASE,p.project_id`;
    return {
      projects,
      coordinators,
      bindings: new Map(projects.map((p) => [p.id, p.rootThreadId])),
    } satisfies Scope;
  }, Effect.mapError(coordinationFailure));
  const exchange = yield* makeExchange;
  const inbox = yield* makeInbox;
  const coordinationQuery = Effect.fn("CoreCoordination.query")(function* (
    input: CoreCoordinationQuery,
  ) {
    const scope = yield* directory();
    if (input.projectId && !scope.bindings.has(input.projectId))
      return yield* invalid("项目不可用，请重新选择项目。");
    const result: CoreCoordinationView =
      input.view === "exchange"
        ? yield* exchange.view(scope, input)
        : yield* inbox.view(scope, input, yield* exchange.inbox(scope, input.projectId));
    return result;
  }, Effect.mapError(coordinationFailure));
  const coordinationAction = Effect.fn("CoreCoordination.action")(function* ({
    operation,
  }: CoreCoordinationAction) {
    if ("projectId" in operation) {
      const scope = yield* directory();
      if (!scope.bindings.has(operation.projectId))
        return yield* invalid("项目不可用，请重新选择项目。");
      const exchanges =
        operation.kind === "remind" && operation.id.startsWith("exchange:")
          ? yield* exchange.inbox(scope, operation.projectId)
          : [];
      const receipt: CoreCoordinationReceipt = yield* inbox.action(scope, operation, exchanges);
      return receipt;
    }
    const receipt: CoreCoordinationReceipt = yield* exchange.action(directory, operation);
    return receipt;
  }, Effect.mapError(coordinationFailure));
  return { coordinationQuery, coordinationAction };
});
