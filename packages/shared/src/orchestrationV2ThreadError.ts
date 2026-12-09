import type {
  OrchestrationV2ProviderFailure,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { ResolvedAppLocale } from "./appLocale.ts";

const HANDOFF_FAILURES = {
  core_handoff_context_limit: {
    en: {
      label: "Not enough room for the handoff",
      detail:
        "The message and the context being carried over do not fit together. Core did not send this turn. Shorten the message and resend it, or choose an available model with a larger context window.",
    },
    "zh-CN": {
      label: "上下文空间不足，未发送",
      detail:
        "当前消息和需要带入的上下文放不下，Core 没有把这条消息发给模型。请缩短消息后重发，或选择上下文窗口更大的可用模型。",
    },
  },
  core_handoff_summary_unavailable: {
    en: {
      label: "Earlier context could not be carried over",
      detail:
        "An earlier summary will not fit, and Core could not verify another way to read it. This turn was not sent. Shorten the message, choose a model with a larger context window, or start a separate chat and restate the details you need.",
    },
    "zh-CN": {
      label: "无法完整带入先前的摘要",
      detail:
        "先前的摘要放不下，Core 也无法确认能从历史记录中完整读取它，因此没有把这条消息发给模型。请缩短消息，或选择上下文窗口更大的可用模型。也可以新开一个独立对话，补上需要保留的关键信息。",
    },
  },
} as const;
export type ContextHandoffFailureCode = keyof typeof HANDOFF_FAILURES;
export const isContextHandoffFailureCode = (code: unknown): code is ContextHandoffFailureCode =>
  typeof code === "string" && Object.hasOwn(HANDOFF_FAILURES, code);
export const contextHandoffFailureMessage = (code: ContextHandoffFailureCode): string =>
  HANDOFF_FAILURES[code].en.detail;

/** Never infer ownership from prose: old code-less rows and provider diagnostics stay verbatim. */
export function contextHandoffFailurePresentation(
  errorClass: OrchestrationV2ProviderFailure["class"] | null | undefined,
  code: string | null | undefined,
  message: string,
  locale: ResolvedAppLocale,
) {
  return errorClass === "provider_error" &&
    isContextHandoffFailureCode(code) &&
    message === contextHandoffFailureMessage(code)
    ? HANDOFF_FAILURES[code][locale]
    : null;
}

export function promptInactivityMessage(agent: string, minutes: number) {
  return `Core stopped this turn after ${minutes} ${minutes === 1 ? "minute" : "minutes"} without a progress update from ${agent}. Send a message in this chat to restart the agent and continue.`;
}

export function promptInactivityPresentation(
  failure: OrchestrationV2ProviderFailure,
  locale: ResolvedAppLocale,
) {
  if (failure.class !== "provider_error") return null;
  let agent: string;
  let minutes: number;
  if (failure.code === "acp_prompt_inactive") {
    const match =
      /^Core stopped this turn after (\d+) minutes? without a progress update from (.+?)\. Send a message in this chat to restart the agent and continue\.$/u.exec(
        failure.message,
      );
    if (!match) return null;
    minutes = Number(match[1]);
    agent = match[2]!;
  } else {
    // Older Antigravity adapters persisted the notice without a failure code.
    if (
      failure.code !== null ||
      !/^Antigravity sent nothing for 15 minutes, so (?:T3 Code|Core) stopped the turn and restarted the agent\. Send a message to continue\.$/u.test(
        failure.message,
      )
    )
      return null;
    minutes = 15;
    agent = "Antigravity";
  }
  return locale === "zh-CN"
    ? {
        label: "等待 Agent 进展超时",
        detail: `Core 已有 ${minutes} 分钟没有收到 ${agent} 的进展更新，已结束本轮。在本对话发送一条消息，即可重新启动 Agent 并继续。`,
      }
    : { label: "Agent progress timed out", detail: promptInactivityMessage(agent, minutes) };
}

type ErrorTurnItem = Extract<OrchestrationV2TurnItem, { type: "error" }>;
/** Only error items are read, so callers may pass items stripped of other fields. */
type FailureScanTurnItem =
  | ErrorTurnItem
  | { readonly type: Exclude<OrchestrationV2TurnItem["type"], "error"> };

export function latestRootProviderFailure(
  run: OrchestrationV2Run | null,
  turnItems: ReadonlyArray<FailureScanTurnItem>,
): OrchestrationV2ProviderFailure | null {
  if (run?.status !== "failed") return null;
  let latest: ErrorTurnItem | null = null;
  for (const item of turnItems) {
    if (
      item.type !== "error" ||
      item.status !== "failed" ||
      item.runId !== run.id ||
      item.nodeId !== run.rootNodeId
    )
      continue;
    if (
      latest === null ||
      DateTime.toEpochMillis(item.updatedAt) > DateTime.toEpochMillis(latest.updatedAt) ||
      (DateTime.toEpochMillis(item.updatedAt) === DateTime.toEpochMillis(latest.updatedAt) &&
        (item.ordinal > latest.ordinal || (item.ordinal === latest.ordinal && item.id > latest.id)))
    ) {
      latest = item;
    }
  }
  return latest?.failure ?? null;
}

export function threadErrorSummary(
  failure: OrchestrationV2ProviderFailure | null,
  sessionError: string | null,
) {
  const currentFailure =
    sessionError !== null && sessionError !== failure?.message ? null : failure;
  return {
    usageLimitResetAt:
      currentFailure?.class === "usage_limit" ? (currentFailure.resetAt ?? null) : null,
    lastError: sessionError ?? failure?.message ?? null,
    lastErrorClass: currentFailure?.class ?? null,
    lastErrorCode: currentFailure?.code ?? null,
  };
}

export function latestExecutedRun(
  runs: ReadonlyArray<OrchestrationV2Run>,
): OrchestrationV2Run | null {
  let latest: OrchestrationV2Run | null = null;
  for (const run of runs) {
    if (run.status === "queued") continue;
    if (run.status === "cancelled" && run.startedAt === null) continue;
    if (latest === null || runRanAfter(run, latest)) latest = run;
  }
  return latest;
}

/**
 * Work started now would run in the project checkout, not the worktree the thread asked for. A
 * failed or interrupted setup leaves the request standing until a worktree exists or later work
 * has run past it.
 */
export function orchestrationV2WorktreePending(
  worktreePath: string | null,
  runs: ReadonlyArray<OrchestrationV2Run>,
): boolean {
  const latest = latestExecutedRun(runs);
  return (
    worktreePath === null &&
    (latest?.status === "preparing" ||
      latest?.status === "failed" ||
      latest?.status === "interrupted") &&
    latest.workspacePreparation?.type === "worktree"
  );
}

/** Held queues can execute out of ordinal order; unfinished runs count as latest. */
export function runRanAfter(
  run: Pick<OrchestrationV2Run, "ordinal" | "completedAt">,
  other: Pick<OrchestrationV2Run, "ordinal" | "completedAt">,
): boolean {
  const end = (candidate: typeof run) =>
    !candidate.completedAt
      ? Number.POSITIVE_INFINITY
      : DateTime.toEpochMillis(candidate.completedAt);
  return end(run) === end(other) ? run.ordinal > other.ordinal : end(run) > end(other);
}

export function usageLimitBlockedRun(
  runs: ReadonlyArray<OrchestrationV2Run>,
  turnItems: ReadonlyArray<FailureScanTurnItem>,
  sessionError: string | null,
): OrchestrationV2Run | null {
  const executed = latestExecutedRun(runs);
  if (executed?.status !== "failed") return null;
  const summary = threadErrorSummary(latestRootProviderFailure(executed, turnItems), sessionError);
  return summary.lastErrorClass === "usage_limit" ? executed : null;
}

/** Retains a limited run's outcome when higher-ordinal runs never started. */
export function usageLimitRunPresentedAsLatest(
  runs: ReadonlyArray<OrchestrationV2Run>,
  turnItems: ReadonlyArray<FailureScanTurnItem>,
  sessionError: string | null,
): OrchestrationV2Run | null {
  const blocked = usageLimitBlockedRun(runs, turnItems, sessionError);
  return blocked !== null && runs.some((run) => run.ordinal > blocked.ordinal) ? blocked : null;
}

export function latestUnheldRun(
  runs: ReadonlyArray<OrchestrationV2Run>,
): OrchestrationV2Run | null {
  let latest: OrchestrationV2Run | null = null;
  for (const run of runs) {
    if (run.status === "queued" && run.queueHeld === true) continue;
    if (outlivedBeforeStart(run, runs)) continue;
    if (latest === null || run.ordinal > latest.ordinal) latest = run;
  }
  return latest;
}

// Steering a queued message cancels its run before it starts and hands the message to the
// earlier run, which outlives the cancellation; that earlier run then presents as latest.
function outlivedBeforeStart(
  run: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
): boolean {
  if (run.status !== "cancelled" || run.startedAt !== null || !run.completedAt) return false;
  const cancelledAt = DateTime.toEpochMillis(run.completedAt);
  return runs.some(
    (earlier) =>
      earlier.ordinal < run.ordinal &&
      earlier.status !== "queued" &&
      (!earlier.completedAt || DateTime.toEpochMillis(earlier.completedAt) >= cancelledAt),
  );
}
