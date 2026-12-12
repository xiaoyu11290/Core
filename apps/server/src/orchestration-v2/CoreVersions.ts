import {
  CoreProjectError,
  type CoreVersionsAction,
  type CoreVersionsQuery,
  type CoreVersionsReceipt,
  type CoreVersionsView,
  type ProjectId,
  type ThreadId,
  type OrchestrationV2Subagent,
  type OrchestrationV2ConversationMessage,
} from "@t3tools/contracts";
import { isProjectReport, projectReportId } from "@t3tools/shared/coreProjectMemory";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerSettingsService } from "../serverSettings.ts";
import { ThreadManagementService } from "./ThreadManagementService.ts";
import { reviewFilePaths } from "./CoreReviewFiles.ts";
import * as Store from "./CoreVersionsStore.ts";
import { digest } from "./CoreVersionsFiles.ts";
import { makeHistory } from "./CoreVersionsHistory.ts";

export const makeCoreVersions = Effect.gen(function* () {
  const store = yield* Store.CoreVersionsStore;
  const history = yield* makeHistory;
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettingsService;
  const threads = yield* ThreadManagementService;
  const seen = new Set<string>();
  function mark(key: string) {
    if (seen.size >= 512) seen.delete(seen.values().next().value!);
    seen.add(key);
  }

  const resolve = Effect.fn("CoreVersions.resolve")(function* (
    {
      projectId,
      rootThreadId,
    }: {
      projectId: ProjectId;
      rootThreadId: ThreadId;
    },
    allowMissing = false,
  ) {
    const config = yield* settings.getSettings;
    const coordinator = config.projectCoordinators[projectId];
    if (!coordinator?.enabled || coordinator.rootThreadId !== rootThreadId)
      return yield* new CoreProjectError({ message: "项目主对话已变更，请重新打开工作中心。" });
    const [project] = yield* sql<{
      title: string;
      folder: string;
    }>`SELECT p.title,p.workspace_root AS folder FROM projection_projects p
      JOIN orchestration_v2_projection_threads t ON t.thread_id=${rootThreadId} AND t.project_id=p.project_id
      WHERE p.project_id=${projectId} AND p.deleted_at IS NULL AND t.deleted_at IS NULL AND p.archived_at IS NULL AND t.archived_at IS NULL
      AND json_extract(t.payload_json,'$.lineage.parentThreadId') IS NULL
      AND json_extract(t.payload_json,'$.forkedFrom') IS NULL AND json_extract(t.payload_json,'$.delegatedFrom') IS NULL
      AND COALESCE(NULLIF(json_extract(t.payload_json,'$.worktreePath'),''),p.workspace_root)=p.workspace_root
      AND COALESCE(json_extract(t.payload_json,'$.lineage.sideChat'),0)=0`;
    if (!project) return yield* new CoreProjectError({ message: "找不到当前项目或主对话。" });
    const work = yield* store.scope(projectId, rootThreadId, project.folder, allowMissing);
    return { work, config, title: project.title };
  }, Effect.mapError(Store.versionFailure));
  const versionsQuery = Effect.fn("CoreVersions.query")(function* (
    input: CoreVersionsQuery,
  ): Effect.fn.Return<CoreVersionsView, CoreProjectError> {
    const { work, config } = yield* resolve(input, true);
    switch (input.kind) {
      case "list":
        return yield* store.list(work, input);
      case "read":
        return yield* store.read(work, input);
      case "history":
        return yield* history.history(work, input, config);
    }
  });
  const versionsAction = Effect.fn("CoreVersions.action")(function* (input: CoreVersionsAction) {
    return yield* store.withLock(
      input.projectId,
      Effect.gen(function* (): Effect.fn.Return<CoreVersionsReceipt, CoreProjectError> {
        const { work, config, title } = yield* resolve(
          input,
          ["explore", "remove", "removeSnapshot"].includes(input.kind),
        );
        switch (input.kind) {
          case "capture": {
            const version = yield* store.capture(work, input.path, {
              author: "你",
              reason: input.reason ?? "手动保存",
              source: "manual",
            });
            return { version, message: `已保留第 ${version.number} 版。` };
          }
          case "fork":
            return yield* store.fork(work, input.versionId);
          case "merge":
          case "restore": {
            const version = yield* store.restore(work, input);
            return {
              version,
              message:
                input.kind === "restore"
                  ? input.expectedHash === null
                    ? "已从历史版本恢复文件。"
                    : "已恢复，替换前的文件已保留。"
                  : "已保存合并结果，原有内容可从版本列表恢复。",
            };
          }
          case "remove": {
            const freed = yield* store.remove(work, input.versionId);
            return {
              message: freed
                ? `已移除历史版本，释放 ${freed} 字节。当前文件未改动。`
                : "已移除这条版本记录，其他版本仍在使用相同内容。",
            };
          }
          case "snapshot": {
            const snapshot = yield* history.capture(work, input.label, config);
            return { snapshot, message: `已保存 ${snapshot.count} 份项目文件。` };
          }
          case "removeSnapshot":
            return yield* history.remove(work, input);
          case "explore":
            return yield* history.explore(work, input, config, title);
        }
      }),
    );
  });

  const captureDelivery = Effect.fn("CoreVersions.captureDelivery")(function* (
    task: OrchestrationV2Subagent,
  ) {
    if (
      !task.result ||
      !task.childThreadId ||
      task.remoteChild ||
      !isProjectReport(task, task.threadId)
    )
      return;
    const receipt = task.threadId + "\0" + task.id + "\0" + digest(task.result);
    if (seen.has(receipt)) return;
    const paths = reviewFilePaths(task.result);
    if (!paths.length) return;
    const [origin] = yield* sql<{ projectId: ProjectId; title: string; folder: string }>`
      SELECT p.project_id AS projectId,worker.title,p.workspace_root AS folder FROM orchestration_v2_projection_threads main
      JOIN projection_projects p ON p.project_id=main.project_id AND p.deleted_at IS NULL
      JOIN orchestration_v2_projection_threads worker ON worker.thread_id=${task.childThreadId} AND worker.project_id=p.project_id AND worker.deleted_at IS NULL
      WHERE main.thread_id=${task.threadId} AND main.deleted_at IS NULL
        AND COALESCE(NULLIF(json_extract(worker.payload_json,'$.worktreePath'),''),p.workspace_root)=p.workspace_root`;
    if (!origin) return;
    const binding = (yield* settings.getSettings).projectCoordinators[origin.projectId];
    if (!binding?.enabled || binding.rootThreadId !== task.threadId) return;
    const author = [origin.title, task.executedModel ?? task.modelSelection?.model ?? task.model]
      .filter(Boolean)
      .join(" · ");
    yield* store.captureGroup(
      origin.projectId,
      task.threadId,
      origin.folder,
      paths.slice(0, 24).map((path) => ({ path })),
      {
        author,
        reason: task.stageTitle ?? task.title ?? task.projectTaskTitle ?? "子任务交付",
        source: "delivery",
        threadId: task.childThreadId,
        entryId: projectReportId(task.id),
      },
    );
    mark(receipt);
  });
  const captureMessage = Effect.fn("CoreVersions.captureMessage")(function* (
    message: OrchestrationV2ConversationMessage,
  ) {
    if (
      message.role !== "assistant" ||
      message.streaming ||
      message.notification ||
      message.workflowScript ||
      !/(?:已完成|已导出|交付|生成|写好|附件|下载|成品|保存|定稿|成果|\b(?:delivered|attached|exported|generated|saved|download)\b)/iu.test(
        message.text,
      )
    )
      return;
    const receipt = message.threadId + "\0" + message.id + "\0" + digest(message.text);
    if (seen.has(receipt)) return;
    const paths = reviewFilePaths(message.text);
    if (!paths.length) return;
    const [origin] = yield* sql<{
      projectId: ProjectId;
      title: string;
      folder: string;
      model: string | null;
    }>`
      SELECT p.project_id AS projectId,t.title,p.workspace_root AS folder,json_extract(t.payload_json,'$.modelSelection.model') AS model
      FROM orchestration_v2_projection_threads t JOIN projection_projects p ON p.project_id=t.project_id
      WHERE t.thread_id=${message.threadId} AND t.deleted_at IS NULL AND p.deleted_at IS NULL AND p.archived_at IS NULL
        AND json_extract(t.payload_json,'$.lineage.parentThreadId') IS NULL
        AND COALESCE(json_extract(t.payload_json,'$.lineage.sideChat'),0)=0
        AND json_extract(t.payload_json,'$.delegatedFrom') IS NULL
        AND COALESCE(NULLIF(json_extract(t.payload_json,'$.worktreePath'),''),p.workspace_root)=p.workspace_root`;
    if (!origin) return;
    const binding = (yield* settings.getSettings).projectCoordinators[origin.projectId];
    if (!binding?.enabled || !binding.rootThreadId) return;
    yield* store.captureGroup(
      origin.projectId,
      binding.rootThreadId,
      origin.folder,
      paths.slice(0, 24).map((path) => ({ path })),
      {
        author: [origin.title, origin.model].filter(Boolean).join(" · "),
        reason: "对话交付",
        source: "delivery",
        threadId: message.threadId,
      },
    );
    mark(receipt);
  });
  const watchVersionDeliveries = Effect.fn("CoreVersions.watchDeliveries")(function* () {
    if (!store.required()) return;
    yield* threads.streamDomainEvents.pipe(
      Stream.filter(
        (event) => event.type === "subagent.updated" || event.type === "message.updated",
      ),
      Stream.runForEach((event) =>
        (event.type === "subagent.updated"
          ? captureDelivery(event.payload)
          : captureMessage(event.payload)
        ).pipe(Effect.catch(() => Effect.logWarning("Core could not retain a delivered file."))),
      ),
    );
  });
  return { versionsQuery, versionsAction, watchVersionDeliveries };
});
