// @effect-diagnostics nodeBuiltinImport:off -- stable command ids keep request and project names out of thread ids.
import * as NodeCrypto from "node:crypto";
import {
  CoreProjectError,
  ThreadId,
  type CoreWorkflowRun,
  type CoreWorkflowsAction,
  type CoreWorkflowsView,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export type Step = CoreWorkflowRun["steps"][number];
export type Attempt = Step["attempts"][number];
export type Template = CoreWorkflowsView["templates"][number];
export type Model = Step["model"];

export const workflowError = (message: string) => new CoreProjectError({ message });
const isDomainError = Schema.is(CoreProjectError);
export function workflowFailure(error: unknown) {
  return isDomainError(error) ? error : workflowError("无法读取或写入流程记录，请刷新后重试。");
}
export function workflowHash(value: string) {
  return NodeCrypto.createHash("sha256").update(value).digest("hex");
}
export const workflowStale = () => workflowError("流程已在其他窗口更新，请刷新后再操作。");
export function hasModel(choices: readonly Model[], model: Model) {
  return choices.some((m) => m.instanceId === model.instanceId && m.model === model.model);
}
export function activeStep(step: Step) {
  return step.state === "launching" || step.state === "running";
}
export function readyStep(steps: readonly Step[]) {
  const done = new Set(steps.filter((s) => s.state === "completed").map((s) => s.id));
  return steps.find(
    (step) => step.state === "pending" && step.dependsOn.every((id) => done.has(id)),
  );
}
export function nextState(run: CoreWorkflowRun): CoreWorkflowRun["state"] {
  const { steps, state } = run;
  if (state === "cancelling" || state === "cancelled")
    return steps.some(activeStep) ? "cancelling" : "cancelled";
  if (steps.every((s) => s.state === "completed")) return "completed";
  if (state === "paused") return "paused";
  if (steps.some(activeStep) || readyStep(steps)) return "running";
  if (steps.some((s) => s.state === "failed")) return "failed";
  return "review";
}
export function replaceStep(run: CoreWorkflowRun, step: Step): CoreWorkflowRun {
  return { ...run, steps: run.steps.map((item) => (item.id === step.id ? step : item)) };
}
export function withAttempt(step: Step, update: Partial<Attempt>): Step {
  return {
    ...step,
    attempts: [...step.attempts.slice(0, -1), { ...step.attempts.at(-1)!, ...update }],
  };
}
export function launchIntent(run: CoreWorkflowRun, step: Step, now: number): Step {
  const id = workflowHash(`${run.id}/${step.id}/${step.attempts.length + 1}`);
  return {
    ...step,
    state: "launching",
    result: null,
    error: null,
    attempts: [
      ...step.attempts,
      {
        threadId: ThreadId.make("core-step-" + run.id + "_" + id),
        runId: null,
        started: now,
        finished: null,
        result: null,
        error: null,
        feedback: null,
        model: step.model,
      },
    ],
  };
}

export function applyRunAction(
  run: CoreWorkflowRun,
  input: Extract<CoreWorkflowsAction, { runId: string }>,
): CoreWorkflowRun | CoreProjectError {
  if (run.revision !== input.revision) return workflowStale();
  if (run.state === "completed" || run.state === "cancelled")
    return workflowError("该流程已结束。");
  if (input.action === "cancel")
    return {
      ...run,
      state: "cancelling",
      steps: run.steps.map((step) =>
        step.state === "pending" || step.state === "review"
          ? { ...step, state: "cancelled" as const }
          : step,
      ),
    };
  if (run.state === "cancelling") return workflowError("正在取消流程。");
  if (input.action === "pause") return { ...run, state: "paused" };
  if (input.action === "resume")
    return run.state === "paused"
      ? { ...run, state: "running" }
      : workflowError("只有暂停的流程才能恢复。");
  if (!("stepId" in input)) return workflowError("无效的流程操作。");
  const step = run.steps.find((s) => s.id === input.stepId);
  if (!step) return workflowError("步骤不存在。");
  if (input.action === "retry") {
    if (step.state !== "failed" || run.state === "paused")
      return workflowError("请恢复流程后重试失败的步骤。");
    if (input.confirmed !== true) return workflowError("请先确认模型与重试内容。");
    return replaceStep(run, {
      ...step,
      state: "pending",
      model: input.model,
      result: null,
      error: null,
    });
  }
  if (step.state !== "review") return workflowError("该步骤未在等待验收。");
  const feedback = input.feedback.trim();
  if (input.action === "reject" && !feedback) return workflowError("请告知需要修改的内容。");
  const updated = withAttempt(step, { feedback: feedback || null });
  return replaceStep(
    run,
    input.action === "approve"
      ? { ...updated, state: "completed" }
      : { ...updated, state: "failed", error: "验收退回，等待修订。" },
  );
}
