import type {
  ModelSelection,
  OrchestrationV2Run,
  OrchestrationV2RunAttempt,
  OrchestrationV2ThreadProjection,
  RunId,
} from "@t3tools/contracts";

type History = Pick<OrchestrationV2ThreadProjection, "runs" | "attempts" | "providerTurns">;

export function requiresResumeMessage(
  restricted: ModelSelection | null | undefined,
  selected: ModelSelection | null,
) {
  return (
    restricted != null &&
    selected != null &&
    restricted.instanceId === selected.instanceId &&
    restricted.model === selected.model
  );
}

/** A failed continuation can point to another failed attempt. Stop at the last actual delivery. */
export function resolveManualContinuation(
  sourceId: RunId | undefined | null,
  projection: History,
  nextRun?: Pick<OrchestrationV2Run, "providerInstanceId" | "modelSelection" | "ordinal">,
) {
  if (sourceId == null) return;
  const initial = projection.runs.findLast((run) => run.id === sourceId);
  if (!initial) return;
  const target = nextRun ?? initial;
  let source = initial;
  const accepted = new Set(projection.providerTurns.map((turn) => turn.runAttemptId));
  let switchedModel = false;
  for (;;) {
    if (
      source.providerInstanceId !== target.providerInstanceId ||
      source.modelSelection.model !== target.modelSelection.model
    ) {
      switchedModel = true;
    }
    let delivered: OrchestrationV2RunAttempt | undefined;
    let restart = 0;
    for (const attempt of projection.attempts) {
      if (attempt.runId !== source.id) continue;
      if (attempt.reason === "steering_restart")
        restart = Math.max(restart, attempt.attemptOrdinal);
      if (
        accepted.has(attempt.id) &&
        (!delivered || attempt.attemptOrdinal > delivered.attemptOrdinal)
      ) {
        delivered = attempt;
      }
    }
    // A steering restart after the last accepted attempt still has new text to send.
    if (delivered && restart <= delivered.attemptOrdinal) {
      return {
        switchedModel,
        unsentSource: undefined,
        requiresMessageFor:
          !switchedModel && delivered.supportsNativeResume === false ? target.modelSelection : null,
      };
    }
    const previousId: RunId | undefined = source.manualContinuationOfRunId;
    if (restart || previousId === undefined) {
      return { switchedModel, unsentSource: source, requiresMessageFor: null };
    }
    const previous = projection.runs.findLast((run) => run.id === previousId);
    if (!previous || previous.ordinal >= source.ordinal) return;
    source = previous;
  }
}
