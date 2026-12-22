import {
  CommandId,
  CoreProjectError,
  MessageId,
  type CoreWorkflowRun,
  type CoreWorkflowsAction,
  type CoreWorkflowsQuery,
  type CoreWorkflowsReceipt,
  type CoreWorkflowsView,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { coreRoutingQuota } from "@t3tools/shared/coreRoutingQuota";
import { workflowBrief, workflowIssue } from "@t3tools/shared/coreWorkflows";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { ProjectService } from "../project/ProjectService.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { DispatchModeLimit, exceededDispatchModeLimit } from "./DispatchModeLimit.ts";
import { ThreadManagementService } from "./ThreadManagementService.ts";
import { dispatchWorkerLimit } from "./CoreTaskRouting.ts";
import { projectWorkerCatalog } from "./projectWorkerCatalog.ts";
import { makeWorkflowStore } from "./CoreWorkflowsStore.ts";
import {
  activeStep,
  applyRunAction,
  hasModel,
  launchIntent,
  readyStep,
  replaceStep,
  type Step,
  withAttempt,
  workflowError,
  workflowFailure,
  workflowHash,
  workflowStale,
} from "./CoreWorkflowsState.ts";

type Binding = Pick<CoreWorkflowsQuery, "projectId" | "rootThreadId">;
const isWorkflowError = Schema.is(CoreProjectError);
const active = (run: CoreWorkflowRun) => run.steps.filter(activeStep).length;
const changedAccess = () => workflowError("项目目录、权限或分工设置已改变，请核对后重新启动流程。");
const unavailable = () => workflowError("所选模型当前不可用、额度不足或已从项目移除。");
const isBlocked = /^(?:[\s#>*_`-]*(?:未完成|受阻|blocked|incomplete))(?:[\s,，。:：!！.*_`]|$)/iu;
const capResult = (text: string) =>
  text.length > 5200
    ? text.slice(0, 3600) + "\n[省略部分请打开执行对话]\n" + text.slice(-1600)
    : text;

export const makeCoreWorkflows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettingsService;
  const projects = yield* ProjectService;
  const providers = yield* ProviderRegistry;
  const threads = yield* ThreadManagementService;
  const store = yield* makeWorkflowStore;
  const scope = yield* Effect.scope;
  const lock = yield* KeyedLock.make<ProjectId>();
  const watched = new Map<ThreadId, ProjectId>();

  const binding = Effect.fn("CoreWorkflows.binding")(function* (input: Binding) {
    const current = yield* settings.getSettings;
    const coordinator = current.projectCoordinators[input.projectId];
    if (!coordinator?.enabled || coordinator.rootThreadId !== input.rootThreadId)
      return yield* workflowError("项目主对话已变更，请重新选择项目。");
    const project = Option.getOrUndefined(yield* projects.getById(input.projectId));
    const root = yield* threads.getThreadShell(input.rootThreadId);
    if (
      !project ||
      project.archivedAt ||
      !root ||
      root.projectId !== input.projectId ||
      root.deletedAt ||
      root.archivedAt ||
      root.lineage.parentThreadId ||
      root.lineage.sideChat ||
      root.forkedFrom ||
      root.delegatedFrom
    )
      return yield* workflowError("项目或主对话已不可用。");
    const detail = coordinator.dispatchDetail ?? current.coreDispatchDetail;
    return {
      current,
      root,
      workspaceRoot: root.worktreePath ?? project.workspaceRoot,
      runtimeMode: root.runtimeMode,
      maxParallel: Math.min(6, dispatchWorkerLimit(detail)),
    };
  });
  type Access = Effect.Success<ReturnType<typeof binding>>;
  const available = Effect.fn("CoreWorkflows.models")(function* ({ root, current }: Access) {
    const now = yield* Clock.currentTimeMillis;
    const catalog = projectWorkerCatalog(current, root.projectId, yield* providers.getProviders);
    const choices = catalog.flatMap((provider) =>
      provider.supportedRuntimeModes?.length &&
      !provider.supportedRuntimeModes.includes(root.runtimeMode)
        ? []
        : provider.models
            .filter(
              (m) =>
                !m.isLegacy &&
                m.slug.length <= 512 &&
                (coreRoutingQuota(provider, m.slug, now)?.remainingPercent ?? 1) > 0,
            )
            .map((m) => ({
              instanceId: provider.instanceId,
              provider: provider.displayName ?? String(provider.driver),
              model: m.slug,
              label: m.name || m.slug,
            })),
    );
    const isMain = (c: (typeof choices)[number]) =>
      c.instanceId === root.modelSelection.instanceId && c.model === root.modelSelection.model;
    return choices.sort((a, b) => Number(isMain(b)) - Number(isMain(a)));
  });
  const checkAccess = Effect.fn("CoreWorkflows.checkAccess")(function* (
    input: Pick<CoreWorkflowRun, "workspaceRoot" | "runtimeMode" | "maxParallel">,
    access: Access,
  ) {
    if (
      input.runtimeMode !== access.runtimeMode ||
      input.workspaceRoot !== access.workspaceRoot ||
      input.maxParallel > access.maxParallel ||
      input.maxParallel < 1
    )
      return yield* changedAccess();
    const limit = yield* DispatchModeLimit;
    if (
      limit &&
      exceededDispatchModeLimit(limit, {
        runtimeMode: access.runtimeMode,
        interactionMode: "default",
      })
    )
      return yield* workflowError("当前连接无权使用项目的执行模式。");
  });
  const workflowsQuery = Effect.fn("CoreWorkflows.query")(function* (input: CoreWorkflowsQuery) {
    const access = yield* binding(input);
    const result: CoreWorkflowsView = {
      ...(yield* store.list(input)),
      templates: yield* store.templates(input.projectId),
      models: yield* available(access),
      workspaceRoot: access.workspaceRoot,
      runtimeMode: access.runtimeMode,
      maxParallel: access.maxParallel,
    };
    return result;
  }, Effect.mapError(workflowFailure));

  const apply = Effect.fn("CoreWorkflows.apply")(function* (
    input: CoreWorkflowsAction,
    access: Access,
    models: CoreWorkflowsView["models"],
  ) {
    if (input.action === "save" || input.action === "delete")
      return yield* store.templateAction(input);
    if (input.action === "start") {
      if (input.confirmed !== true) return yield* workflowError("请先核对并确认分工。");
      const template = (yield* store.templates(input.projectId)).find(
        (t) => t.id === input.templateId,
      );
      if (!template || template.revision !== input.revision) return yield* workflowStale();
      const issue = workflowIssue(template);
      if (issue) return yield* workflowError(issue);
      if (
        input.models.length !== template.steps.length ||
        input.models.some((model) => !hasModel(models, model))
      )
        return yield* unavailable();
      yield* checkAccess(input, access);
      const now = yield* Clock.currentTimeMillis;
      const id =
        "flow_" +
        workflowHash(input.projectId + "\n" + input.rootThreadId + "\n" + input.requestId);
      yield* store.saveRun({
        id,
        projectId: input.projectId,
        rootThreadId: input.rootThreadId,
        templateId: template.id,
        templateName: template.name,
        revision: 0,
        title: input.title,
        request: input.request,
        workspaceRoot: access.workspaceRoot,
        runtimeMode: access.runtimeMode,
        maxParallel: input.maxParallel,
        state: "running",
        completed: 0,
        total: template.steps.length,
        createdAt: now,
        updatedAt: now,
        steps: template.steps.map((step, i) => ({
          ...step,
          model: input.models[i]!,
          state: "pending",
          attempts: [],
          result: null,
          error: null,
        })),
      });
      return { runId: id };
    }
    const run = yield* store.run(input, input.runId);
    if (input.action === "retry" && !hasModel(models, input.model)) return yield* unavailable();
    if (input.action !== "pause" && input.action !== "cancel" && input.action !== "reject")
      yield* checkAccess(run, access);
    const updated = applyRunAction(run, input);
    if (isWorkflowError(updated)) return yield* updated;
    yield* store.saveRun(updated);
    return { runId: run.id };
  });

  const launch = Effect.fn("CoreWorkflows.launch")(function* (run: CoreWorkflowRun, step: Step) {
    const attempt = step.attempts.at(-1)!;
    const { threadId } = attempt;
    const commandId = CommandId.make("workflow:create:" + threadId);
    const messageId = MessageId.make("workflow:brief:" + threadId);
    const previous = step.attempts.at(-2);
    const replay = yield* threads.hasReceipt(commandId);
    if (replay) {
      const [row] = yield* sql<{
        id: RunId;
      }>`SELECT r.run_id AS id FROM orchestration_v2_projection_runs r
       JOIN orchestration_v2_projection_threads t ON r.thread_id=t.thread_id AND t.project_id=${run.projectId} AND t.deleted_at IS NULL
       WHERE r.thread_id=${threadId} AND json_extract(r.payload_json,'$.userMessageId')=${messageId}`;
      if (!row) return yield* workflowError("该步骤已被处理，但未能恢复原会话，请先核对。");
      return row.id;
    }
    const access = yield* binding(run);
    yield* checkAccess(run, access);
    if (!hasModel(yield* available(access), step.model)) return yield* unavailable();
    yield* threads.assertProviderInstanceEnabled({
      projectId: run.projectId,
      commandId,
      ...step.model,
    });
    const brief = workflowBrief(
      run.request,
      step,
      run.steps.map((s) => ({ ...s, feedback: s.attempts.at(-1)?.feedback ?? null })),
      previous?.feedback,
      previous?.result,
    );
    const output = yield* threads
      .dispatch({
        type: "thread.create",
        commandId,
        threadId,
        projectId: run.projectId,
        title: `${step.title}${step.attempts.length > 1 ? `（第 ${step.attempts.length} 次）` : ""} · ${run.title}`,
        branch: access.root.branch,
        worktreePath: access.root.worktreePath,
        modelSelection: step.model,
        runtimeMode: run.runtimeMode,
        interactionMode: "default",
        createdBy: "user",
        creationSource: "server",
        initialMessage: { messageId, text: brief, attachments: [] },
      })
      .pipe(
        Effect.provideService(DispatchModeLimit, {
          runtimeMode: run.runtimeMode,
          interactionMode: "default",
        }),
      );
    const started = output.storedEvents.find(
      ({ event }) => event.type === "run.created" && event.threadId === threadId,
    )?.event;
    if (started?.type !== "run.created")
      return yield* workflowError("未找到启动回执，请检查执行对话。");
    return started.payload.id;
  });
  const finish = Effect.fn("CoreWorkflows.finish")(function* (
    step: Step,
    state: Step["state"],
    result: string | null,
    error: string | null,
  ) {
    const { waitingFor: _wait, ...rest } = step;
    watched.delete(step.attempts.at(-1)!.threadId);
    return withAttempt(
      { ...rest, state, result, error },
      { result, error, finished: yield* Clock.currentTimeMillis },
    );
  });
  const observe = Effect.fn("CoreWorkflows.observe")(function* (run: CoreWorkflowRun, step: Step) {
    let current = step;
    const last = step.attempts.at(-1)!;
    const { threadId } = last;
    watched.set(threadId, run.projectId);
    let runId = last.runId;
    if (!runId) {
      if (
        (run.state === "cancelling" || run.state === "paused") &&
        !(yield* threads.hasReceipt(CommandId.make("workflow:create:" + threadId)))
      ) {
        watched.delete(threadId);
        return {
          ...step,
          state: run.state === "paused" ? ("pending" as const) : ("cancelled" as const),
          attempts: step.attempts.slice(0, -1),
        };
      }
      const result = yield* Effect.result(launch(run, step));
      if (result._tag === "Failure") {
        const error = isWorkflowError(result.failure)
          ? result.failure.message
          : "未能启动执行对话，请检查项目权限和模型连接。";
        return yield* finish(step, "failed", null, error);
      }
      runId = result.success;
      current = withAttempt({ ...step, state: "running" }, { runId });
    }
    const [row] = yield* sql<{
      id: RunId;
      status: string;
      pending: string | null;
      result: string | null;
      error: string | null;
    }>`
     WITH RECURSIVE attempts(id,status,ordinal) AS (
       SELECT run_id,status,ordinal FROM orchestration_v2_projection_runs WHERE thread_id=${threadId} AND run_id=${runId}
       UNION ALL
       SELECT r.run_id,r.status,r.ordinal FROM attempts a JOIN orchestration_v2_projection_runs r
        ON r.thread_id=${threadId} AND r.ordinal>a.ordinal AND json_extract(r.payload_json,'$.restartContinuationOfRunId')=a.id
     ), selected AS (SELECT * FROM attempts ORDER BY ordinal DESC LIMIT 1)
     SELECT a.id,a.status,
       (SELECT q.kind FROM orchestration_v2_projection_runtime_requests q
        JOIN orchestration_v2_projection_nodes n ON n.node_id=q.node_id AND n.thread_id=q.thread_id AND n.run_id=a.id
        WHERE q.thread_id=t.thread_id AND q.status='pending' AND q.kind NOT IN ('dynamic_tool_call','auth_refresh') LIMIT 1) AS pending,
       CASE WHEN a.status='completed' THEN (SELECT json_extract(i.payload_json,'$.text') FROM orchestration_v2_projection_turn_items i
        WHERE i.thread_id=t.thread_id AND i.run_id=a.id AND i.type='assistant_message' AND i.status='completed'
        AND COALESCE(json_extract(i.payload_json,'$.phase'),'final_answer')='final_answer' ORDER BY i.ordinal DESC LIMIT 1) END AS result,
       CASE WHEN a.status='failed' THEN (SELECT substr(json_extract(i.payload_json,'$.failure.message'),1,500) FROM orchestration_v2_projection_turn_items i
        WHERE i.thread_id=t.thread_id AND i.run_id=a.id AND i.type='error' ORDER BY i.ordinal DESC LIMIT 1) END AS error
     FROM selected a JOIN orchestration_v2_projection_threads t ON t.thread_id=${threadId} AND t.project_id=${run.projectId} AND t.deleted_at IS NULL`;
    if (!row)
      return yield* finish(
        current,
        run.state === "cancelling" ? "cancelled" : "failed",
        null,
        "执行对话已删除、转移或不可用。",
      );
    if (row.id !== runId) current = withAttempt(current, { runId: row.id });
    const done = ["completed", "failed", "cancelled", "interrupted", "rolled_back"].includes(
      row.status,
    );
    if (run.state === "cancelling") {
      if (done)
        return yield* finish(current, "cancelled", row.result ? capResult(row.result) : null, null);
      const interrupted = yield* Effect.result(
        threads.interruptThread({
          projectId: run.projectId,
          threadId,
          runId: row.id,
          commandId: CommandId.make("workflow:cancel:" + row.id),
          reason: "用户取消协作流程",
        }),
      );
      if (interrupted._tag === "Success" && interrupted.success.type === "already_terminal")
        return yield* finish(current, "cancelled", null, null);
      const error =
        interrupted._tag === "Failure" ? "停止请求未被确认，请打开执行对话检查或重试取消。" : null;
      return error === current.error ? current : { ...current, error };
    }
    if (!done) {
      const waitingFor = row.pending
        ? row.pending === "user_input"
          ? ("answer" as const)
          : ("approval" as const)
        : null;
      if ((current.waitingFor ?? null) === waitingFor) return current;
      const { waitingFor: _previous, ...rest } = current;
      return waitingFor ? { ...rest, waitingFor } : rest;
    }
    if (row.status !== "completed")
      return yield* finish(
        current,
        "failed",
        null,
        row.error || "执行已中断，请核实已完成的工作再重试。",
      );
    const text = capResult(row.result?.trim() ?? "");
    if (!text || isBlocked.test(text))
      return yield* finish(
        current,
        "failed",
        text || null,
        text ? "执行者反馈尚未完成。" : "执行结束但没有最终答复。",
      );
    return yield* finish(current, step.review ? "review" : "completed", text, null);
  });

  const advance = Effect.fn("CoreWorkflows.advance")(function* (projectId: ProjectId) {
    const queue: CoreWorkflowRun[] = [];
    let occupied = 0;
    for (const original of yield* store.activeRuns(projectId)) {
      let run = original;
      for (const step of original.steps.filter(activeStep)) {
        const updated = yield* observe(run, step);
        if (step !== updated) run = replaceStep(run, updated);
      }
      if (run !== original) run = yield* store.saveRun(run);
      occupied += active(run);
      if (run.state === "running") queue.push(run);
    }
    if (!queue.length) return;
    const current = yield* settings.getSettings;
    const detail =
      current.projectCoordinators[projectId]?.dispatchDetail ?? current.coreDispatchDetail;
    const limit = Math.min(6, dispatchWorkerLimit(detail));
    for (let run of queue) {
      while (occupied < limit && active(run) < run.maxParallel && run.state === "running") {
        const step = readyStep(run.steps);
        if (!step) break;
        const intent = launchIntent(run, step, yield* Clock.currentTimeMillis);
        // Commit the deterministic thread and command identity before crossing the orchestration boundary.
        run = yield* store.saveRun(replaceStep(run, intent));
        const started = yield* observe(run, intent);
        run = yield* store.saveRun(replaceStep(run, started));
        if (activeStep(started)) occupied++;
      }
    }
  }, Effect.mapError(workflowFailure));

  const workflowsAction = Effect.fn("CoreWorkflows.action")(function* (input: CoreWorkflowsAction) {
    return yield* lock.withLock(
      input.projectId,
      Effect.gen(function* () {
        const access = yield* binding(input);
        const models =
          input.action === "start" || input.action === "retry" ? yield* available(access) : [];
        const receipt: CoreWorkflowsReceipt = yield* store.transaction(
          input,
          apply(input, access, models),
        );
        if (receipt.runId) yield* advance(input.projectId);
        return receipt;
      }).pipe(Effect.uninterruptible),
    );
  }, Effect.mapError(workflowFailure));

  let listening = false;
  const restoreWorkflows = Effect.gen(function* () {
    if (!listening) {
      const [cursor] = yield* sql<{
        seq: number;
      }>`SELECT coalesce(MAX(sequence),0) AS seq FROM orchestration_events`;
      listening = true;
      const types = [
        "run.updated",
        "runtime-request.updated",
        "thread.deleted",
        "thread.archived",
      ] as const;
      yield* Stream.mergeAll(
        types.map((eventType) =>
          threads.streamStoredEventsFrom({ eventType, afterSequence: cursor?.seq ?? 0 }),
        ),
        { concurrency: "unbounded" },
      ).pipe(
        Stream.runForEach(({ event }) => {
          const project = event.threadId && watched.get(event.threadId);
          if (!project) return Effect.void;
          return lock.withLock(project, advance(project)).pipe(Effect.catchCause(Effect.logError));
        }),
        Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 3 }),
        Effect.catchCause(Effect.logError),
        Effect.forkIn(scope, { startImmediately: true }),
      );
    }
    for (const row of yield* store.activeProjects) {
      yield* lock
        .withLock(row.project_id, advance(row.project_id))
        .pipe(Effect.catchCause(Effect.logError));
    }
  }).pipe(Effect.mapError(workflowFailure));
  return { workflowsQuery, workflowsAction, restoreWorkflows };
});
