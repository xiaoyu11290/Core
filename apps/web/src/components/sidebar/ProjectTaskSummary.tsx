import { toServerClock } from "@t3tools/client-runtime/clock";
import type {
  CoreTaskActivity,
  CoreFileReview,
  EnvironmentId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  FileClockIcon,
  RotateCcwIcon,
} from "lucide-react";
import { projectModelName } from "../../deepSeekHarness";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { useI18n } from "../../i18n/WebI18nContext";
import { Button } from "../ui/button";
import { ProjectTaskLink } from "../chat/ProjectTaskLink";
import { taskSummary, taskUsage, taskRecoveryDraft } from "./projectTaskSummary.logic";

type Member = CoreTaskActivity["members"][number];

function AssignmentProgress({
  activity,
  summary,
  environmentId,
}: {
  activity: CoreTaskActivity;
  summary: ReturnType<typeof taskSummary>;
  environmentId: EnvironmentId;
}) {
  const { t, locale } = useI18n();
  const zh = locale === "zh-CN";
  const { latest, running, waiting, done, eta } = summary;
  const localTime = eta === null ? null : eta - toServerClock(environmentId, 0);
  const overdue = useDeadlinePassed(localTime);
  const byId = new Map(activity.members.map((m) => [m.id, m]));
  const names = (m: Member) => m.stageTitle || m.threadTitle || m.title || t("projectTasks.worker");
  const roles = (m: Member) =>
    m.waitingFor === "approval"
      ? zh
        ? "等待审批"
        : "Approval needed"
      : m.waitingFor === "answer"
        ? zh
          ? "等待回答"
          : "Answer needed"
        : m.waitingFor === "workers"
          ? zh
            ? "等待执行者"
            : "Waiting for workers"
          : t(`projectTasks.${m.status}`);
  const etaLabel =
    localTime !== null && !overdue
      ? new Intl.DateTimeFormat(locale, {
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).format(localTime)
      : null;
  const filesById = new Map(activity.dispatches?.map((d) => [d.memberId, d.sources]));
  if (!latest.length) return null;
  const status = [
    running.length > 1
      ? zh
        ? `${running.length} 项并行`
        : `${running.length} in parallel`
      : running.length === 1
        ? t("projectTasks.running")
        : null,
    waiting.length > 0 ? (zh ? `${waiting.length} 项等待` : `${waiting.length} waiting`) : null,
    etaLabel
      ? zh
        ? `本批约 ${etaLabel} 完成`
        : `This batch around ${etaLabel}`
      : overdue
        ? zh
          ? "已超过历史中位耗时"
          : "Past typical duration"
        : running.length && running.some((m) => !m.estimate) && !waiting.length
          ? zh
            ? "历史样本不足"
            : "Insufficient history"
          : null,
  ].filter(Boolean);
  return (
    <details className="group/progress min-w-0">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 py-1 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronDownIcon
          className="size-3 shrink-0 -rotate-90 group-open/progress:rotate-0"
          aria-hidden
        />
        <span className="text-foreground">
          {zh ? "分工进度" : "Assignments"}{" "}
          <span className="tabular-nums">
            {done.length}/{latest.length}
          </span>
        </span>
        <span
          role="progressbar"
          aria-label={zh ? "分工进度" : "Assignments"}
          aria-valuemin={0}
          aria-valuemax={latest.length}
          aria-valuenow={done.length}
          className="h-1.5 min-w-14 flex-1 overflow-hidden rounded-full bg-muted"
        >
          <span
            className={`block h-full rounded-full ${done.length === latest.length ? "bg-success" : "bg-primary"}`}
            style={{ width: `${(100 * done.length) / latest.length}%` }}
          />
        </span>
        {status.length > 0 && <span>{status.join(" · ")}</span>}
      </summary>
      <ul className="my-1 max-h-56 overflow-y-auto rounded-lg bg-muted/40 px-2.5 divide-y divide-border/50">
        {latest.map((m) => {
          const source = m.afterTaskId && byId.get(m.afterTaskId);
          const from = source
            ? [names(source)]
            : [
                ...new Set(
                  filesById.get(m.id)?.flatMap((s) => {
                    const owner = byId.get(s.memberId);
                    return owner && names(owner) !== names(m) ? [names(owner)] : [];
                  }),
                ),
              ];
          const started = m.startedAt ? Date.parse(m.startedAt) : NaN;
          const finished = m.completedAt ? Date.parse(m.completedAt) : NaN;
          const seconds =
            Number.isFinite(finished - started) && finished > started
              ? Math.round((finished - started) / 1000)
              : null;
          return (
            <li key={m.id} className="py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <span className="min-w-0 break-words font-medium">{names(m)}</span>
                <span
                  className={m.status === "failed" ? "text-destructive" : "text-muted-foreground"}
                >
                  {roles(m)}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 break-all text-muted-foreground">
                {m.model && <span>{projectModelName(m.model)}</span>}
                {seconds !== null && (
                  <span>
                    {seconds >= 60 ? `${Math.floor(seconds / 60)}m ` : ""}
                    {seconds % 60}s
                  </span>
                )}
                {m.estimate && !m.waitingFor && (
                  <span>
                    {zh
                      ? `近 ${m.estimate.sampleCount} 次中位耗时 ${Math.round(m.estimate.medianDurationMs / 1000)} 秒`
                      : `Median ${Math.round(m.estimate.medianDurationMs / 1000)}s over ${m.estimate.sampleCount} runs`}
                  </span>
                )}
              </div>
              {from.length > 0 && (
                <div className="mt-1 flex items-start gap-1 break-words text-muted-foreground">
                  <ArrowRightIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
                  <span>
                    {source ? (zh ? "接续" : "Depends on") : zh ? "参考了" : "Uses reports from"}{" "}
                    {from.join(zh ? "、" : ", ")}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {localTime !== null && (
        <p className="mb-1 text-muted-foreground">
          {zh
            ? "按本项目同一模型的历史中位耗时估算，仅含当前分工。"
            : "Estimated from this project’s median time per model for the current assignments."}
        </p>
      )}
    </details>
  );
}

function TaskUsageBreakdown({ activity }: { activity: CoreTaskActivity }) {
  const { t, locale } = useI18n();
  const zh = locale === "zh-CN";
  if (!activity.usage) return null;
  const rows = activity.usage;
  const { total, shared, incomplete } = taskUsage(rows);
  const members = new Map(activity.members.map((m) => [m.id, m]));
  const format = (n: number | null) =>
    n === null ? (zh ? "未报" : "n/a") : n.toLocaleString(locale);
  const role = {
    boss: t("projectActivity.manager"),
    worker: t("projectActivity.executionAgent"),
    manager: t("projectActivity.taskManager"),
    native: zh ? "模型内子任务" : "Native agent",
  };
  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const sharedLabel = zh ? "跨卡共用" : "Shared";
  return (
    <details className="group/usage min-w-0">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 py-1 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronDownIcon
          className="size-3 shrink-0 -rotate-90 group-open/usage:rotate-0"
          aria-hidden
        />
        <span className="text-foreground">{zh ? "本卡用量" : "Task usage"}</span>
        <span className="tabular-nums">
          {total === null
            ? zh
              ? "暂无计数"
              : "Unreported"
            : `${total >= 10000 ? compact.format(total) : format(total)} tokens`}
        </span>
        {shared !== null && (
          <span>
            {sharedLabel} {format(shared)}
          </span>
        )}
        {incomplete > 0 && (
          <span className="rounded bg-muted px-1.5 text-2xs">{zh ? "部分缺失" : "Incomplete"}</span>
        )}
      </summary>
      {rows.length > 0 && (
        <div className="my-1 max-h-56 overflow-auto rounded-lg bg-muted/40 px-2.5">
          {total !== null && total >= 10000 && (
            <div className="pt-2 text-xs font-medium tabular-nums">
              {zh ? "已统计" : "Reported"} · {format(total)} tokens
            </div>
          )}
          <table className="w-full border-collapse text-start tabular-nums">
            <thead>
              <tr className="text-muted-foreground">
                <th className="py-1.5 text-start font-medium">
                  {zh ? "角色与模型" : "Role and model"}
                </th>
                <th className="ps-2 text-end font-medium">{zh ? "输入" : "Input"}</th>
                <th className="ps-2 text-end font-medium">{zh ? "输出" : "Output"}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const member = r.memberId ? members.get(r.memberId) : null;
                const share =
                  total && !r.shared && (r.inputTokens !== null || r.outputTokens !== null)
                    ? ((r.inputTokens ?? 0) + (r.outputTokens ?? 0)) / total
                    : null;
                return (
                  <tr
                    key={JSON.stringify([r.role, r.memberId, r.shared, r.model])}
                    className="border-t border-border/50"
                  >
                    <td className="max-w-48 break-words py-1.5">
                      {r.shared ? `${sharedLabel} · ` : ""}
                      {role[r.role]}
                      {r.model && ` · ${projectModelName(r.model)}`}
                      {share !== null && (
                        <div className="my-1 flex items-center gap-2 text-2xs text-muted-foreground">
                          <span className="h-1 flex-1 overflow-hidden rounded-full bg-border/60">
                            <span
                              className="block h-full rounded-full bg-primary/65"
                              style={{ width: `${share * 100}%` }}
                            />
                          </span>
                          {Math.round(share * 100)}%
                        </div>
                      )}
                      <div className="text-muted-foreground">
                        {member?.stageTitle && `${member.stageTitle} · `}
                        {zh ? `${r.turns} 轮` : `${r.turns} turns`}
                        {!!r.incomplete &&
                          (zh ? ` · ${r.incomplete} 轮不完整` : ` · ${r.incomplete} incomplete`)}
                      </div>
                    </td>
                    <td className="ps-2 text-end">{format(r.inputTokens)}</td>
                    <td className="ps-2 text-end">{format(r.outputTokens)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mb-1 leading-relaxed text-muted-foreground">
        {zh
          ? "仅汇总能归到本卡的实际上报量。共用轮次另列，缓存和推理已计入输入、输出。未上报不计为零。"
          : "Only reported tokens specific to this task count toward its total. Shared turns are separate. Input includes cache and output includes reasoning. Missing values are unknown."}
      </p>
    </details>
  );
}

export function ProjectTaskSummary({
  activity,
  host,
  fileReview,
  interrupted,
  reviewOnly,
  onDraft,
}: {
  activity: CoreTaskActivity;
  host: ScopedThreadRef;
  fileReview?: CoreFileReview | undefined;
  interrupted: boolean;
  reviewOnly: boolean;
  onDraft?: ((prompt: string) => void) | undefined;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const summary = taskSummary(activity.members, host.environmentId);
  const changes = [...new Map(fileReview?.changes.map((change) => [change.path, change])).values()];
  const fileState = {
    changed: zh ? "内容已改" : "Changed",
    missing: zh ? "已移除" : "Missing",
    unavailable: zh ? "无法读取" : "Unavailable",
  };
  const labels = (members: typeof summary.done) =>
    [...new Set(members.map((m) => m.stageTitle || m.threadTitle || m.title).filter(Boolean))].join(
      zh ? "、" : ", ",
    );
  return (
    <div className="mt-1.5 min-w-0 text-xs">
      {[
        ...new Map(
          activity.members.flatMap((member) =>
            member.sourceTask ? [[member.sourceTask.id, member.sourceTask] as const] : [],
          ),
        ).values(),
      ].map((source) => (
        <div key={source.id} className="flex min-w-0 items-center gap-1 py-1 text-muted-foreground">
          <span className="shrink-0">{zh ? "接续任务" : "Follows"}</span>
          <ProjectTaskLink
            root={host}
            host={host}
            id={source.id}
            title={[source.number !== null ? `#${source.number}` : "", source.title]
              .filter(Boolean)
              .join(" ")}
          />
        </div>
      ))}
      <AssignmentProgress
        activity={activity}
        summary={summary}
        environmentId={host.environmentId}
      />
      <TaskUsageBreakdown activity={activity} />
      {fileReview && fileReview.checked > 0 && !changes.length && (
        <div className="flex items-center gap-1.5 py-1 text-muted-foreground">
          <CircleCheckIcon className="size-3 text-success" aria-hidden />
          {zh
            ? `${fileReview.checked} 个文件与验收版本一致`
            : `${fileReview.checked} files match their accepted versions`}
        </div>
      )}
      {(changes.length > 0 || interrupted || reviewOnly) && (
        <div className="mt-1.5 rounded-lg border border-border/70 bg-muted/30 px-2.5 py-2 leading-relaxed">
          {interrupted && (
            <div className="space-y-0.5">
              <div className="font-medium">{zh ? "从中断处继续" : "Resume this task"}</div>
              {summary.done.length > 0 && (
                <p className="break-words text-muted-foreground">
                  {zh ? "已返回" : "Reported"} · {labels(summary.done)}
                </p>
              )}
              <p className="break-words">
                {zh ? "待继续" : "Remaining"} ·{" "}
                {labels(summary.unfinished) ||
                  (zh ? "主对话核验和答复" : "Main chat review and reply")}
              </p>
            </div>
          )}
          {reviewOnly && !changes.length && (
            <div>
              {zh
                ? "按验收意见修订后，再核对交付成果。"
                : "Apply the requested changes and review the updated results."}
            </div>
          )}
          {changes.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 font-medium">
                <FileClockIcon className="size-3.5 shrink-0 text-warning" aria-hidden />
                {zh ? `${changes.length} 个文件需要复验` : `${changes.length} files need review`}
              </div>
              <ul className="mt-1 max-h-36 space-y-0.5 overflow-auto">
                {changes.map((f) => (
                  <li key={f.path} className="flex items-start gap-2">
                    <span className="shrink-0 text-muted-foreground">{fileState[f.state]}</span>
                    <span className="min-w-0 flex-1 break-all">{f.path}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {onDraft && (
            <div className="mt-2">
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  onDraft(taskRecoveryDraft(activity, summary, changes, zh, !interrupted))
                }
              >
                <RotateCcwIcon aria-hidden />
                {interrupted
                  ? zh
                    ? "起草续办请求"
                    : "Draft continuation"
                  : zh
                    ? "起草复验请求"
                    : "Draft review"}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
