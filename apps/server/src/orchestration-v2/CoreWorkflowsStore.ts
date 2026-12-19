import {
  CoreWorkflowDefinition,
  CoreWorkflowRun,
  CoreWorkflowRunSummary,
  CoreWorkflowsAction,
  CoreWorkflowsReceipt,
  type CoreWorkflowsQuery,
  type ProjectId,
} from "@t3tools/contracts";
import { workflowIssue } from "@t3tools/shared/coreWorkflows";
import * as Effect from "effect/Effect";
import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  activeStep,
  nextState,
  workflowStale,
  workflowError,
  workflowHash,
  type Template,
} from "./CoreWorkflowsState.ts";
import { workflowTemplates } from "./CoreWorkflowsTemplates.ts";

const decodeDefinition = Schema.decodeEffect(Schema.fromJsonString(CoreWorkflowDefinition));
const encodeDefinition = Schema.encodeEffect(Schema.fromJsonString(CoreWorkflowDefinition));
const decodeRun = Schema.decodeEffect(Schema.fromJsonString(CoreWorkflowRun));
const encodeRun = Schema.encodeEffect(Schema.fromJsonString(CoreWorkflowRun));
const encodeSummary = Schema.encodeEffect(Schema.fromJsonString(CoreWorkflowRunSummary));
const decodeSummary = Schema.decodeEffect(Schema.fromJsonString(CoreWorkflowRunSummary));
const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(CoreWorkflowsAction));
const decodeReceipt = Schema.decodeEffect(Schema.fromJsonString(CoreWorkflowsReceipt));
const encodeReceipt = Schema.encodeEffect(Schema.fromJsonString(CoreWorkflowsReceipt));

export const activeWorkflowCards = Effect.fn("CoreWorkflows.taskCards")(function* (
  scope: CoreWorkflowsQuery,
) {
  const sql = yield* SqlClient.SqlClient;
  const tables =
    yield* sql`SELECT name FROM sqlite_schema WHERE name='core_workflow_runs' AND type='table'`;
  if (!tables.length) return [];
  const rows = yield* sql<{ summary_json: string }>`SELECT summary_json FROM core_workflow_runs
    WHERE project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId} AND state NOT IN ('completed','cancelled')
    ORDER BY updated_at DESC,id LIMIT 3`;
  return yield* Effect.forEach(rows, (row) => decodeSummary(row.summary_json));
});

export const makeWorkflowStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const templates = Effect.fn("CoreWorkflows.templates")(function* (projectId: ProjectId) {
    const rows = yield* sql<{ id: string; revision: number; definition: string }>`
     SELECT id,revision,definition_json AS definition FROM core_workflow_templates
     WHERE project_id=${projectId} ORDER BY updated_at DESC,id`;
    const saved = yield* Effect.forEach(rows, (row) =>
      decodeDefinition(row.definition).pipe(
        Effect.map((data): Template => ({
          ...data,
          id: row.id,
          revision: row.revision,
          builtin: false,
        })),
      ),
    );
    return [...workflowTemplates, ...saved];
  });
  const templateAction = Effect.fn("CoreWorkflows.templateAction")(function* (
    input: Extract<CoreWorkflowsAction, { action: "save" | "delete" }>,
  ) {
    const { projectId, templateId, revision } = input;
    const list = yield* templates(projectId);
    const current = list.find((t) => t.id === templateId);
    if (current?.builtin) return yield* workflowError("内置模板不可覆盖，请先复制。");
    if (templateId && (!current || current.revision !== revision)) return yield* workflowStale();
    if (input.action === "delete") {
      yield* sql`DELETE FROM core_workflow_templates WHERE project_id=${projectId} AND id=${input.templateId}`;
      return { templateId: input.templateId };
    }
    if (!templateId && revision !== 0) return yield* workflowStale();
    if (!templateId && list.length >= workflowTemplates.length + 50)
      return yield* workflowError("本项目已有 50 个自定义模板，请先移除不再使用的模板。");
    const { definition } = input;
    const issue = workflowIssue(definition);
    if (issue) return yield* workflowError(issue);
    if (
      list.some(
        (t) =>
          t.id !== templateId &&
          t.name.trim().toLowerCase() === definition.name.trim().toLowerCase(),
      )
    )
      return yield* workflowError("模板名称已被使用，请更换名称。");
    const id = templateId ?? "tpl_" + workflowHash(input.rootThreadId + "/" + input.requestId);
    const now = yield* Clock.currentTimeMillis;
    const encoded = yield* encodeDefinition(definition);
    yield* sql`INSERT INTO core_workflow_templates(project_id,id,name,revision,definition_json,updated_at)
      VALUES(${projectId},${id},${definition.name},${revision + 1},${encoded},${now})
      ON CONFLICT(project_id,id) DO UPDATE SET name=excluded.name,revision=excluded.revision,
      definition_json=excluded.definition_json,updated_at=excluded.updated_at`;
    return { templateId: id };
  });
  const saveRun = Effect.fn("CoreWorkflows.saveRun")(function* (run: CoreWorkflowRun) {
    const updated: CoreWorkflowRun = {
      ...run,
      revision: run.revision + 1,
      state: nextState(run),
      updatedAt: yield* Clock.currentTimeMillis,
      completed: run.steps.filter((step) => step.state === "completed").length,
    };
    const inFlight = run.steps.filter(activeStep).length;
    const summary = yield* encodeSummary(updated);
    const body = yield* encodeRun(updated);
    if (run.revision === 0) {
      yield* sql`INSERT INTO core_workflow_runs (id,project_id,root_thread_id,state,revision,updated_at,in_flight,summary_json,run_json)
       VALUES(${run.id},${run.projectId},${run.rootThreadId},${updated.state},${updated.revision},${updated.updatedAt},${inFlight},${summary},${body})`;
    } else {
      const saved =
        yield* sql`UPDATE core_workflow_runs SET state=${updated.state},revision=${updated.revision},updated_at=${updated.updatedAt},
       in_flight=${inFlight},summary_json=${summary},run_json=${body}
       WHERE id=${run.id} AND project_id=${run.projectId} AND root_thread_id=${run.rootThreadId} AND revision=${run.revision}
       RETURNING id`;
      if (!saved.length) return yield* workflowStale();
    }
    return updated;
  });
  const run = Effect.fn("CoreWorkflows.run")(function* (scope: CoreWorkflowsQuery, id: string) {
    const [row] = yield* sql<{
      run_json: string;
    }>`SELECT run_json FROM core_workflow_runs WHERE project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId} AND id=${id}`;
    if (!row) return yield* workflowError("流程记录不存在或已切换项目。");
    return yield* decodeRun(row.run_json);
  });
  const list = Effect.fn("CoreWorkflows.list")(function* (scope: CoreWorkflowsQuery) {
    const [count] = yield* sql<{
      n: number;
    }>`SELECT COUNT(*) AS n FROM core_workflow_runs WHERE project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId}`;
    const rows = yield* sql<{ summary_json: string }>`SELECT summary_json FROM core_workflow_runs
    WHERE project_id=${scope.projectId} AND root_thread_id=${scope.rootThreadId} ORDER BY updated_at DESC,id LIMIT 15 OFFSET ${scope.offset ?? 0}`;
    return {
      runs: yield* Effect.forEach(rows, (row) => decodeSummary(row.summary_json)),
      total: count?.n ?? 0,
      run: scope.runId ? yield* run(scope, scope.runId) : null,
    };
  });
  const activeProjects = sql<{
    project_id: ProjectId;
  }>`SELECT DISTINCT project_id FROM core_workflow_runs
     WHERE state IN ('running','cancelling') OR in_flight>0`;
  const activeRuns = Effect.fn("CoreWorkflows.activeRuns")(function* (projectId: ProjectId) {
    const rows = yield* sql<{ run_json: string }>`SELECT run_json FROM core_workflow_runs
    WHERE project_id=${projectId} AND (state IN ('running','cancelling') OR in_flight>0)
    ORDER BY updated_at,id`;
    return yield* Effect.forEach(rows, (row) => decodeRun(row.run_json));
  });
  const transaction = Effect.fn("CoreWorkflows.transaction")(function* <E>(
    input: CoreWorkflowsAction,
    change: Effect.Effect<CoreWorkflowsReceipt, E>,
  ) {
    const fingerprint = workflowHash(yield* encodeRequest(input));
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [past] = yield* sql<{
          fingerprint: string;
          receipt_json: string;
        }>`SELECT fingerprint,receipt_json FROM core_workflow_receipts
       WHERE project_id=${input.projectId} AND root_thread_id=${input.rootThreadId} AND request_id=${input.requestId}`;
        if (past) {
          if (past.fingerprint !== fingerprint)
            return yield* workflowError("这个请求编号已用于不同的操作。");
          return yield* decodeReceipt(past.receipt_json);
        }
        const receipt = yield* change;
        yield* sql`INSERT INTO core_workflow_receipts(project_id,root_thread_id,request_id,fingerprint,receipt_json)
      VALUES(${input.projectId},${input.rootThreadId},${input.requestId},${fingerprint},${yield* encodeReceipt(receipt)})`;
        return receipt;
      }),
    );
  });
  return { templates, templateAction, run, list, activeProjects, activeRuns, saveRun, transaction };
});
