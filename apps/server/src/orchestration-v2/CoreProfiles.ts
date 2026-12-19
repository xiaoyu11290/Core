import {
  type CoreModelSample,
  type CoreProfilesAction,
  type CoreProfilesQuery,
  type CoreProfilesView,
  type CoreSkillArea,
  type NodeId,
  type ProviderInstanceId,
  type ThreadId,
  coreTaskCardId,
} from "@t3tools/contracts";
import { projectReportId } from "@t3tools/shared/coreProjectMemory";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { projectWorkerCatalog } from "./projectWorkerCatalog.ts";
import {
  digestText,
  encodeInsight,
  insightError,
  insightFailure,
  makeInsightScope,
} from "./CoreInsightScope.ts";

const maxAssignments = 300;
type ProfileRow = {
  id: NodeId;
  threadId: ThreadId;
  card: string;
  title: string;
  stage: string;
  instanceId: ProviderInstanceId;
  model: string;
  started: string | null;
  ended: string | null;
  updated: string;
  status: CoreModelSample["status"];
  link: string | null;
  first: number;
  report: string | null;
  verdict: NonNullable<CoreModelSample["verdict"]>["choice"] | null;
  note: string | null;
  marked: number | null;
  tokens: number | null;
  partial: number;
  failure: string | null;
  workflowReview: string | null;
};

function classify(title: string): CoreSkillArea {
  if (/验收|检查|核对|复核|审阅|测试|review|verify|audit|\btests?\b/iu.test(title)) return "review";
  if (/幻灯|演示文稿|演示稿|ppt|slides?|powerpoint/iu.test(title)) return "slides";
  if (/统计|图表|表格|数据|图像分析|指标|excel|csv|data\b|metrics/iu.test(title)) return "data";
  if (/论文|研究|阅读笔记|方法复原|检索|调研|文献|实验|research|experiment|paper/iu.test(title))
    return "research";
  if (/插图|视觉|海报|图标|绘制|画图|图片|素材|3d|illustrat|visual|design/iu.test(title))
    return "visual";
  if (/撰写|文案|文档|润色|翻译|报告|写作|writing|document|translate/iu.test(title))
    return "writing";
  if (
    /开发|代码|实现|软件|修复|接口|前端|后端|bug|code|fix|build|implement|refactor|html/iu.test(
      title,
    )
  )
    return "code";
  return "other";
}

function failureClass(code: string | null, status: ProfileRow["status"]) {
  if (status === "completed") return null;
  if (status === "interrupted") return "interrupted";
  if (
    code &&
    [
      "provider_error",
      "usage_limit",
      "authentication",
      "context_window",
      "timeout",
      "network_error",
      "rate_limit",
      "permission_denied",
    ].includes(code)
  )
    return code;
  return "unknown";
}

export const makeCoreProfiles = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const registry = yield* ProviderRegistry;
  const scope = yield* makeInsightScope;
  const read = Effect.fn("CoreProfiles.read")(function* (input: CoreProfilesQuery) {
    const { config, coordinator } = yield* scope(input);
    const { projectId, rootThreadId } = input;
    const rows = yield* sql<ProfileRow>`
      WITH work AS (
        SELECT s.subagent_id AS id,s.child_thread_id AS threadId,
          COALESCE(json_extract(s.payload_json,'$.projectTaskThreadId'),s.child_thread_id) AS card,
          COALESCE(json_extract(s.payload_json,'$.projectTaskTitle'),json_extract(s.payload_json,'$.title'),child.title) AS title,
          COALESCE(json_extract(s.payload_json,'$.stageTitle'),json_extract(s.payload_json,'$.title'),'') AS stage,
          COALESCE(json_extract(s.payload_json,'$.providerInstanceId'),json_extract(s.payload_json,'$.modelSelection.instanceId'),s.provider) AS instanceId,
          COALESCE(NULLIF(json_extract(s.payload_json,'$.executedModel'),''),json_extract(s.payload_json,'$.modelSelection.model'),json_extract(s.payload_json,'$.model')) AS model,
          s.started_at AS started,s.completed_at AS ended,s.updated_at AS updated,s.status,s.report_revision AS report,
          NULL AS link,NULL AS runKey,NULL AS workflowReview,s.rowid AS ordinal
        FROM orchestration_v2_projection_subagents s
        JOIN orchestration_v2_projection_threads child ON child.thread_id=s.child_thread_id AND child.deleted_at IS NULL AND child.project_id=${projectId}
        LEFT JOIN orchestration_v2_projection_runs parent ON parent.thread_id=s.thread_id AND parent.run_id=s.run_id
        WHERE s.thread_id=${rootThreadId} AND s.origin='app_owned' AND s.status IN ('completed','failed','interrupted')
          AND parent.status IS NOT 'rolled_back' AND NOT (json_extract(s.payload_json,'$.createdBy') IS 'user' AND
            (json_type(s.payload_json,'$.followupToAssignmentId') IS 'text' OR json_type(s.payload_json,'$.quote') IS 'object'))
        UNION ALL
        SELECT 'step:'||w.id||':'||step.key||':'||attempt.key,t.thread_id, w.id,
          json_extract(w.run_json,'$.title'), json_extract(step.value,'$.title'),
          json_extract(attempt.value,'$.model.instanceId'), json_extract(attempt.value,'$.model.model'),
          strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(attempt.value,'$.started')/1000.0,'unixepoch'),
          strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(attempt.value,'$.finished')/1000.0,'unixepoch'),
          strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(attempt.value,'$.finished')/1000.0,'unixepoch'),
          CASE WHEN json_extract(attempt.value,'$.error') IS NULL THEN 'completed' ELSE 'failed' END,
          NULL,w.id,json_extract(attempt.value,'$.runId'),
          CASE WHEN json_extract(step.value,'$.review')=1 AND json_extract(step.value,'$.state')='completed'
             AND attempt.key=json_array_length(step.value,'$.attempts')-1 THEN 'accepted'
             WHEN json_extract(attempt.value,'$.feedback') IS NOT NULL THEN 'needs_work' END,attempt.key
        FROM core_workflow_runs w, json_each(w.run_json,'$.steps') step, json_each(step.value,'$.attempts') attempt
        JOIN orchestration_v2_projection_threads t ON t.thread_id=json_extract(attempt.value,'$.threadId') AND t.project_id=${projectId} AND t.deleted_at IS NULL
        WHERE w.project_id=${projectId} AND w.root_thread_id=${rootThreadId} AND json_extract(attempt.value,'$.finished') IS NOT NULL
          AND (json_extract(step.value,'$.state')!='cancelled' OR attempt.key<json_array_length(step.value,'$.attempts')-1)
      ), selected AS MATERIALIZED (
        SELECT *,row_number() OVER(PARTITION BY card,stage,CASE WHEN link IS NULL THEN threadId END ORDER BY started,ordinal)=1 AS first
        FROM work WHERE model IS NOT NULL AND model!='' ORDER BY updated DESC,ordinal DESC LIMIT ${maxAssignments + 1}
      ), runs AS MATERIALIZED (
        SELECT x.id,r.thread_id,r.run_id,r.ordinal
        FROM selected x
        CROSS JOIN orchestration_v2_projection_runs r ON r.thread_id=x.threadId
          AND ((x.link IS NULL AND json_extract(r.payload_json,'$.delegatedTaskId')=x.id) OR (x.link IS NOT NULL AND r.run_id=x.runKey))
        WHERE r.status!='rolled_back'
      ), counters AS (
        SELECT runs.id,
          SUM(CASE WHEN json_extract(pt.payload_json,'$.turnTokenUsage.inputTokens') IS NOT NULL OR json_extract(pt.payload_json,'$.turnTokenUsage.outputTokens') IS NOT NULL
            THEN COALESCE(json_extract(pt.payload_json,'$.turnTokenUsage.inputTokens'),0)+COALESCE(json_extract(pt.payload_json,'$.turnTokenUsage.outputTokens'),0) END) AS tokens,
          MAX(json_extract(pt.payload_json,'$.turnTokenUsage.usageStatus') IS NOT 'complete'
           OR json_extract(pt.payload_json,'$.turnTokenUsage.inputTokens') IS NULL OR json_extract(pt.payload_json,'$.turnTokenUsage.outputTokens') IS NULL) AS partial
        FROM runs JOIN orchestration_v2_projection_run_attempts a ON a.thread_id=runs.thread_id AND a.run_id=runs.run_id
        JOIN orchestration_v2_projection_provider_turns pt ON pt.thread_id=a.thread_id AND pt.run_attempt_id=a.attempt_id AND pt.provider_thread_id=a.provider_thread_id
        WHERE json_extract(pt.payload_json,'$.turnTokenUsage.localCommand') IS NOT 1 GROUP BY runs.id
      )
      SELECT x.*,c.tokens,COALESCE(c.partial,1) AS partial,o.choice AS verdict,o.note,o.reviewed_at AS marked,
       CASE WHEN x.status='failed' THEN (
        SELECT json_extract(i.payload_json,'$.failure.class') FROM runs
        JOIN orchestration_v2_projection_turn_items i ON i.thread_id=runs.thread_id AND i.run_id=runs.run_id
        WHERE runs.id=x.id AND i.type='error' ORDER BY runs.ordinal DESC,i.updated_at DESC LIMIT 1
       ) END AS failure
      FROM selected x LEFT JOIN counters c ON x.id=c.id
      LEFT JOIN core_model_outcomes o ON o.project_id=${projectId} AND o.root_thread_id=${rootThreadId}
        AND o.assignment_id=x.id AND o.revision=COALESCE(x.report,x.updated)
      ORDER BY x.updated DESC,x.ordinal DESC`;
    const samples = rows.slice(0, maxAssignments).map((r): CoreModelSample => {
      const review = coordinator.reportReviews?.[projectReportId(r.id)];
      const verdict =
        r.verdict && r.marked !== null
          ? { choice: r.verdict, note: r.note ?? "", at: r.marked }
          : null;
      const ms = r.ended && r.started ? Date.parse(r.ended) - Date.parse(r.started) : NaN;
      return {
        id: r.id,
        threadId: r.threadId,
        taskId: coreTaskCardId(r.card),
        ...(r.link ? { workflowId: r.link } : {}),
        title: r.title,
        stage: r.stage,
        instanceId: r.instanceId,
        model: r.model,
        area: classify(r.stage + " " + r.title),
        durationMs: Number.isFinite(ms) && ms >= 0 ? ms : null,
        at: r.ended ?? r.updated,
        status: r.status,
        first: !!r.first,
        review:
          r.workflowReview === "accepted" || r.workflowReview === "needs_work"
            ? r.workflowReview
            : review?.revision === r.report
              ? review.outcome
              : null,
        tokens: r.tokens,
        partial: !!r.partial,
        failure: failureClass(r.failure, r.status),
        verdict,
        revision: digestText(
          encodeInsight([r.id, r.threadId, r.status, r.model, r.report ?? r.updated, verdict]),
        ),
      };
    });
    return { rows, samples, config, coordinator, truncated: rows.length > maxAssignments };
  });

  const profilesQuery = Effect.fn("CoreProfiles.query")(function* (input: CoreProfilesQuery) {
    const { samples, truncated, config, coordinator } = yield* read(input);
    const catalog = projectWorkerCatalog(config, input.projectId, yield* registry.getProviders);
    const models: CoreProfilesView["models"][number][] = [];
    const known = new Set<string>();
    const add = (
      instanceId: ProviderInstanceId,
      model: string,
      label: string,
      provider: string,
      available: boolean,
    ) => {
      const key = encodeInsight([instanceId, model]);
      if (known.has(key)) return;
      known.add(key);
      const note =
        coordinator.modelUsageNotes?.[instanceId]?.[model]?.trim() ||
        config.coreModelUsageNotes?.[instanceId]?.[model]?.trim() ||
        "";
      models.push({ instanceId, model, label, provider, available, note });
    };
    for (const p of catalog)
      for (const m of p.models) add(p.instanceId, m.slug, m.name, p.displayName ?? p.driver, true);
    for (const s of samples) add(s.instanceId, s.model, s.model, "", false);
    return { models, samples, truncated } satisfies CoreProfilesView;
  }, Effect.mapError(insightFailure));

  const profilesAction = Effect.fn("CoreProfiles.assess")(function* (input: CoreProfilesAction) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const { rows, samples } = yield* read(input);
        const item = samples.find((sample) => sample.id === input.id);
        if (!item || item.status !== "completed" || item.revision !== input.revision)
          return yield* insightError("该交付或反馈已变更，请刷新后重新核对。");
        const revision = rows.find((row) => row.id === item.id)!;
        const verdict = input.choice
          ? { choice: input.choice, note: input.note ?? "", at: yield* Clock.currentTimeMillis }
          : null;
        if (verdict)
          yield* sql`INSERT INTO core_model_outcomes(project_id,root_thread_id,assignment_id,revision,choice,note,reviewed_at)
        VALUES(${input.projectId},${input.rootThreadId},${item.id},${revision.report ?? revision.updated},${verdict.choice},${verdict.note},${verdict.at})
        ON CONFLICT(project_id,root_thread_id,assignment_id) DO UPDATE SET revision=excluded.revision,choice=excluded.choice,note=excluded.note,reviewed_at=excluded.reviewed_at`;
        else
          yield* sql`DELETE FROM core_model_outcomes WHERE project_id=${input.projectId} AND root_thread_id=${input.rootThreadId} AND assignment_id=${item.id}`;
        return { id: item.id, verdict };
      }),
    );
  }, Effect.mapError(insightFailure));
  return { profilesQuery, profilesAction };
});
