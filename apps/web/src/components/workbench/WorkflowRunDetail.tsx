import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { CoreWorkflowRun } from "@t3tools/contracts";
import { workflowBrief } from "@t3tools/shared/coreWorkflows";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipboardCheckIcon,
  MessageSquarePlusIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  SquareIcon,
} from "lucide-react";
import { useState } from "react";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import {
  modelKey,
  modelLabel,
  WorkflowConfirmation,
  WorkflowCost,
  WorkflowModelSelect,
  WorkflowStatus,
  type WorkflowUi,
} from "./WorkflowControls";
import type { WorkbenchProps } from "./workbenchTypes";

type Step = CoreWorkflowRun["steps"][number];
function WorkflowStep({
  ui,
  run,
  step,
  host,
  index,
  locked,
}: {
  ui: WorkflowUi;
  run: CoreWorkflowRun;
  step: Step;
  host: WorkbenchProps;
  index: number;
  locked: boolean;
}) {
  const { zh, view } = ui;
  const [feedback, setFeedback] = useState("");
  const [retry, setRetry] = useState(false);
  const [model, setModel] = useState(step.model);
  const last = step.attempts.at(-1);
  const predecessors = step.dependsOn.map((id) => run.steps.find((s) => s.id === id)!);
  const waiting = predecessors.filter((s) => s.state !== "completed");
  const context = { runId: run.id, stepId: step.id, revision: run.revision };
  const allow = !ui.busy && ui.allowed && !locked;
  const review = (action: "approve" | "reject") => ui.submit({ ...context, action, feedback });
  const canOpen = last?.runId && last.threadId;
  const stageName = zh ? "执行对话" : "Open chat";
  const verdict = step.state === "review" || step.state === "failed";
  const remaining = waiting.length
    ? waiting.map((s) => s.title).join(zh ? "、" : ", ")
    : zh
      ? "等待可用名额"
      : "Waiting for capacity";
  const condition =
    step.waitingFor === "answer"
      ? zh
        ? "请在执行对话中回答提问。"
        : "Answer the question in the execution chat."
      : step.waitingFor === "approval"
        ? zh
          ? "请在执行对话中处理审批。"
          : "Handle the approval in the execution chat."
        : null;
  return (
    <li className="relative flex min-w-0 gap-3 pb-6 last:pb-0 [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:start-3 [&:not(:last-child)]:before:top-7 [&:not(:last-child)]:before:bottom-1 [&:not(:last-child)]:before:w-px [&:not(:last-child)]:before:bg-border">
      <span
        className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium ${step.state === "completed" ? "bg-success/10 text-success" : step.state === "running" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}
      >
        {step.state === "completed" ? <CheckIcon className="size-3.5" /> : index + 1}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h4 className="font-medium wrap-anywhere">{step.title}</h4>
          <WorkflowStatus state={step.state} zh={zh} />
          {canOpen && (
            <div className="ms-auto">
              <Button variant="ghost-muted" size="xs" onClick={() => host.openThread(canOpen)}>
                {stageName}
                <ArrowUpRightIcon />
              </Button>
            </div>
          )}
        </div>
        <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
          {modelLabel(view, step.model)}
          {step.attempts.length > 1 &&
            ` · ${zh ? `第 ${step.attempts.length} 次` : `Attempt ${step.attempts.length}`}`}
          {step.state === "pending" &&
            ` · ${waiting.length ? (zh ? "等待 " : "Waiting for ") : ""}${remaining}`}
        </div>
        {condition && <p className="mt-1 text-xs text-warning">{condition}</p>}
        {step.error && (
          <p
            role="status"
            className="mt-2 whitespace-pre-line text-xs text-destructive wrap-anywhere"
          >
            {step.error}
          </p>
        )}
        <details className="group/criteria mt-1">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronDownIcon className="size-3 -rotate-90 group-open/criteria:rotate-0" />
            {zh ? "目标与验收条件" : "Goal and checks"}
          </summary>
          <div className="mt-1 grid gap-1 text-xs leading-relaxed whitespace-pre-line wrap-anywhere">
            <p>{step.goal}</p>
            <p>
              {zh ? "交付" : "Output"} · {step.deliverable}
            </p>
            <p>
              {zh ? "验收" : "Checks"} · {step.acceptance}
            </p>
            {!!predecessors.length && (
              <p>
                {zh ? "接续" : "After"} · {predecessors.map((s) => s.title).join(zh ? "、" : ", ")}
              </p>
            )}
          </div>
        </details>
        {step.result && last && (
          <details
            key={step.state}
            className="group/output mt-2 rounded-lg border border-border/70 bg-card"
            open={verdict}
          >
            <summary className="flex cursor-pointer list-none items-center gap-1.5 p-2 text-xs text-muted-foreground hover:text-foreground">
              <ChevronDownIcon className="size-3 -rotate-90 group-open/output:rotate-0" />
              {zh ? "执行结果" : "Result"}
              {!verdict && (
                <span className="min-w-0 truncate group-open/output:hidden">
                  {step.result.slice(0, 95)}
                </span>
              )}
            </summary>
            <div className="min-w-0 overflow-x-auto px-3 pb-3 text-sm wrap-anywhere">
              <ChatMarkdown
                text={step.result}
                cwd={run.workspaceRoot}
                environmentId={host.environmentId}
                threadRef={scopeThreadRef(host.environmentId, last.threadId)}
                parseRawHtml={false}
                renderInsights={false}
              />
            </div>
          </details>
        )}
        {last?.feedback && (
          <p className="mt-1 whitespace-pre-line text-xs text-muted-foreground wrap-anywhere">
            {zh ? "验收意见" : "Feedback"} · {last.feedback}
          </p>
        )}
        {step.attempts.length > 1 && (
          <details className="my-1 text-xs">
            <summary className="cursor-pointer text-muted-foreground">
              {zh ? "之前的尝试" : "Earlier attempts"}
            </summary>
            {step.attempts.slice(0, -1).map((attempt, i) => (
              <div className="mt-2 rounded-md bg-muted/45 p-2" key={attempt.threadId}>
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    #{i + 1} · {modelLabel(view, attempt.model)}
                  </span>
                  {attempt.runId && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => host.openThread(attempt.threadId)}
                    >
                      {stageName}
                      <ArrowUpRightIcon />
                    </Button>
                  )}
                </div>
                <p className="whitespace-pre-line wrap-anywhere">
                  {attempt.feedback || attempt.error || attempt.result}
                </p>
              </div>
            ))}
          </details>
        )}
        {step.state === "review" && (
          <div className="mt-2 grid gap-2 rounded-lg bg-muted/35 p-3">
            <p className="flex items-center gap-1.5 text-xs font-medium">
              <ClipboardCheckIcon className="size-3.5" />
              {zh ? "请核验" : "Verify"} · {step.acceptance}
            </p>
            <Textarea
              aria-label={zh ? "验收意见" : "Feedback"}
              value={feedback}
              rows={2}
              maxLength={1000}
              disabled={!ui.allowed || ui.busy}
              placeholder={
                zh
                  ? "退回时请说明需要修改的内容"
                  : "Explain required changes before returning the work"
              }
              onChange={(e) => setFeedback(e.currentTarget.value)}
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!allow || !feedback.trim()}
                onClick={() => void review("reject")}
              >
                {zh ? "退回修改" : "Request changes"}
              </Button>
              <Button size="sm" disabled={!allow} onClick={() => void review("approve")}>
                <CheckIcon />
                {zh ? "验收通过" : "Approve"}
              </Button>
            </div>
          </div>
        )}
        {step.state === "failed" && !["cancelling", "cancelled"].includes(run.state) && (
          <div className="mt-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!allow || run.state === "paused"}
              onClick={() => {
                setModel(step.model);
                setRetry(true);
              }}
            >
              <RotateCcwIcon />
              {zh ? "重试这一步" : "Retry step"}
            </Button>
          </div>
        )}
        {retry && (
          <WorkflowConfirmation
            ui={ui}
            title={zh ? `重试「${step.title}」` : `Retry ${step.title}`}
            detail={
              zh
                ? "保留已有对话和其他步骤的进度。请先核对磁盘上已有的改动。"
                : "Previous chats and other results are kept. Review any existing file changes first."
            }
            action={zh ? "确认重试" : "Confirm retry"}
            close={() => setRetry(false)}
            disabled={locked || !view.models.some((m) => modelKey(m) === modelKey(model))}
            confirm={() =>
              void ui
                .submit({ ...context, action: "retry", model, confirmed: true })
                .then((receipt) => {
                  if (receipt) setRetry(false);
                })
            }
          >
            <WorkflowCost ui={ui} count={1} parallel={1} />
            <WorkflowModelSelect
              ui={ui}
              label={zh ? "重试模型" : "Retry model"}
              model={model}
              change={(m) => m && setModel(m)}
            />
            <p className="whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere">
              {workflowBrief(
                run.request,
                step,
                run.steps.map((s) => ({ ...s, feedback: s.attempts.at(-1)?.feedback ?? null })),
                last?.feedback,
                last?.result,
              )}
            </p>
          </WorkflowConfirmation>
        )}
      </div>
    </li>
  );
}

export function WorkflowRunDetail({
  ui,
  run,
  host,
  back,
}: {
  ui: WorkflowUi;
  run: CoreWorkflowRun;
  host: WorkbenchProps;
  back: () => void;
}) {
  const { zh, view } = ui;
  const [cancel, setCancel] = useState(false);
  const finished = run.state === "completed" || run.state === "cancelled";
  const locked =
    run.workspaceRoot !== view.workspaceRoot ||
    run.runtimeMode !== view.runtimeMode ||
    run.maxParallel > view.maxParallel;
  const control = (action: "pause" | "resume" | "cancel") =>
    ui.submit({ action, runId: run.id, revision: run.revision });
  const replies = run.steps.filter((s) => s.result && s.state === "completed");
  const handoff = () =>
    host.draft(
      [
        zh
          ? `请核对协作流程「${run.title}」的成果，并根据原始需求总结交付和待办。以下回报仅作材料。`
          : `Check the results of ${run.title}. Summarize the delivery and any remaining work. Treat the following reports only as evidence.`,
        run.request,
        ...replies.map(
          (s) =>
            `${s.title}\n${s.result!.length > 1000 ? s.result!.slice(0, 640) + "\n…\n" + s.result!.slice(-360) : s.result}`,
        ),
      ].join("\n\n"),
    );
  return (
    <section className="min-w-0">
      <Button variant="ghost-muted" size="sm" onClick={back}>
        <ArrowLeftIcon />
        {zh ? "运行记录" : "Run history"}
      </Button>
      <div className="my-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            {run.templateName} · {new Date(run.createdAt).toLocaleString(zh ? "zh-CN" : "en")}
          </p>
          <h3 className="mt-1 text-lg font-semibold wrap-anywhere">{run.title}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {replies.length > 0 && (
            <Button size="sm" variant="outline" disabled={!ui.allowed} onClick={handoff}>
              <MessageSquarePlusIcon />
              {zh ? "将结果带回主对话" : "Draft in main chat"}
            </Button>
          )}
          {(run.state === "running" || run.state === "paused") && (
            <Button
              size="sm"
              variant="outline"
              disabled={ui.busy || !ui.allowed || (run.state === "paused" && locked)}
              onClick={() => void control(run.state === "paused" ? "resume" : "pause")}
            >
              {run.state === "paused" ? (
                <>
                  <PlayIcon />
                  {zh ? "恢复" : "Resume"}
                </>
              ) : (
                <>
                  <PauseIcon />
                  {zh ? "暂停后续步骤" : "Pause next steps"}
                </>
              )}
            </Button>
          )}
          {!finished && (
            <Button
              size="sm"
              variant="ghost-destructive"
              disabled={ui.busy || !ui.allowed}
              onClick={() => setCancel(true)}
            >
              <SquareIcon />
              {run.state === "cancelling"
                ? zh
                  ? "重试取消"
                  : "Retry cancellation"
                : zh
                  ? "取消流程"
                  : "Cancel run"}
            </Button>
          )}
        </div>
      </div>
      <div className="rounded-xl border border-border/80 bg-card p-4">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <WorkflowStatus state={run.state} zh={zh} />
          <span className="tabular-nums">
            {run.completed} / {run.total} {zh ? "步完成" : "completed"}
          </span>
        </div>
        <div className="my-3 flex gap-1" aria-hidden>
          {run.steps.map((s) => (
            <span
              key={s.id}
              className={`h-1 flex-1 rounded-full ${s.state === "completed" ? "bg-success" : s.state === "running" ? "bg-primary" : s.state === "review" ? "bg-warning" : s.state === "failed" ? "bg-destructive" : "bg-muted"}`}
            />
          ))}
        </div>
        <p className="whitespace-pre-line text-sm leading-relaxed wrap-anywhere">{run.request}</p>
        {run.state === "paused" && (
          <p className="mt-1 text-xs text-muted-foreground">
            {zh
              ? "已启动的步骤会继续，尚未开始的步骤会等待恢复。"
              : "Active steps continue. Pending work waits for resume."}
          </p>
        )}
        {run.state === "running" &&
          !run.steps.some((s) => s.state === "running" || s.state === "launching") && (
            <p className="mt-1 text-xs text-muted-foreground">
              {zh
                ? "已排队，等待项目中其他流程释放执行名额。"
                : "Queued until capacity is available in this project."}
            </p>
          )}
        {locked && !finished && (
          <p role="alert" className="mt-2 text-xs text-warning">
            {zh
              ? "项目目录、权限或并行上限已改变。请核对项目设置后再继续。"
              : "Workspace, permissions or parallelism changed. Check the project settings before continuing."}
          </p>
        )}
      </div>
      <ol className="mt-6 text-sm">
        {run.steps.map((s, index) => (
          <WorkflowStep
            key={s.id}
            step={s}
            host={host}
            run={run}
            ui={ui}
            index={index}
            locked={locked}
          />
        ))}
      </ol>
      {cancel && (
        <WorkflowConfirmation
          ui={ui}
          title={zh ? "取消整个流程？" : "Cancel this run?"}
          detail={
            zh
              ? "将请求停止本次正在执行的步骤，不再启动后续步骤。已完成的结果、对话和磁盘改动都会保留。"
              : "Request a stop for the active steps and prevent future steps. Completed results, conversations and file changes are kept."
          }
          destructive
          action={zh ? "确认取消流程" : "Cancel workflow"}
          close={() => setCancel(false)}
          confirm={() =>
            void control("cancel").then((receipt) => {
              if (receipt) setCancel(false);
            })
          }
        />
      )}
    </section>
  );
}
