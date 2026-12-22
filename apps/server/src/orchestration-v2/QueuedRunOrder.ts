import {
  type ThreadId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";

export function isAutomaticCompletionRun(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
  run: OrchestrationV2Run,
): boolean {
  return projection.messages.some(
    (message) => message.id === run.userMessageId && message.delegatedCompletion !== undefined,
  );
}

export function queuedRunsInDeliveryOrder(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
): ReadonlyArray<OrchestrationV2Run> {
  const automaticCompletionMessageIds = new Set(
    projection.messages
      .filter((message) => message.delegatedCompletion !== undefined)
      .map((message) => message.id),
  );
  const queued = projection.runs
    .filter((run) => run.status === "queued")
    .toSorted(
      (left, right) =>
        (left.queuePosition ?? left.ordinal) - (right.queuePosition ?? right.ordinal) ||
        left.ordinal - right.ordinal,
    );
  const completions = queued.filter((run) => automaticCompletionMessageIds.has(run.userMessageId));
  const messages = queued.filter((run) => !automaticCompletionMessageIds.has(run.userMessageId));
  // Completions and messages each keep their queue order and interleave by request time,
  // so neither kind can hold the other back while more of it keeps arriving.
  const ordered: Array<OrchestrationV2Run> = [];
  let completionIndex = 0;
  let messageIndex = 0;
  for (;;) {
    const completion = completions[completionIndex];
    const message = messages[messageIndex];
    if (completion === undefined || message === undefined) {
      return [...ordered, ...completions.slice(completionIndex), ...messages.slice(messageIndex)];
    }
    if (
      DateTime.toEpochMillis(completion.requestedAt) <= DateTime.toEpochMillis(message.requestedAt)
    ) {
      ordered.push(completion);
      completionIndex += 1;
    } else {
      ordered.push(message);
      messageIndex += 1;
    }
  }
}

// Compare against the delivery tail on enqueue, then against executed history after cancellations or reordering.
export function projectDispatchBoundary(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "messages">,
  target: ThreadId,
  input: Pick<
    NonNullable<OrchestrationV2Run["projectDispatch"]>,
    "title" | "requestedFreshContext" | "reuseReason" | "previousTaskId" | "previousTitle"
  >,
  phase: "enqueue" | "start" = "enqueue",
): NonNullable<OrchestrationV2Run["projectDispatch"]> {
  const { thread, runs } = projection;
  const prior =
    (phase === "enqueue"
      ? queuedRunsInDeliveryOrder(projection).findLast(
          (run) => !run.queueHeld && run.projectTaskThreadId !== undefined,
        )
      : undefined) ??
    latestExecutedRun(
      runs.filter((run) => run.status !== "rolled_back" && !!run.projectTaskThreadId),
    );
  const key = prior?.projectTaskThreadId ?? thread.lineage.projectTaskThreadId ?? thread.id;
  const change = key !== target;
  const previousTitle =
    prior?.projectDispatch?.title ??
    (input.previousTaskId === key ? input.previousTitle : undefined) ??
    (key === thread.id ? thread.title : undefined);
  return {
    title: input.title,
    requestedFreshContext: input.requestedFreshContext,
    historyMode: (input.requestedFreshContext ?? change) ? "fresh" : "continued",
    reuseReason: input.reuseReason,
    ...(change ? { previousTaskId: key, previousTitle } : {}),
  };
}
