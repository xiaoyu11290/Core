import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, OrchestrationV2Subagent, ThreadId } from "@t3tools/contracts";
import { InlineButton } from "../ui/button";
import { useState } from "react";
import { useNowAfter } from "../../hooks/useDeadline";
import { useI18n } from "../../i18n/WebI18nContext";
import { useQuietThreadShell } from "../../state/entities";
import { projectTaskState } from "../sidebar/projectTaskState";

// Display a first update at two minutes, then revise the same line every five minutes.
export function taskUpdateTime(start: number, now: number) {
  const minutes = Math.floor((now - start) / 60_000);
  const shown = minutes < 2 ? 0 : 2 + 5 * Math.floor((minutes - 2) / 5);
  return { shown, next: start + (shown ? shown + 5 : 2) * 60_000 };
}

export function ProjectTaskUpdate({
  environmentId,
  task,
  onOpenThread,
}: {
  environmentId: EnvironmentId;
  onOpenThread?: (threadId: ThreadId) => void;
  task: Pick<
    OrchestrationV2Subagent,
    "childThreadId" | "status" | "title" | "progress" | "startedAt" | "updatedAt"
  >;
}) {
  const { locale } = useI18n();
  const shell = useQuietThreadShell(
    task.childThreadId ? scopeThreadRef(environmentId, task.childThreadId) : null,
  );
  const start =
    (task.startedAt ?? task.updatedAt).epochMilliseconds - toServerClock(environmentId, 0);
  const [cursor, setCursor] = useState(() => Date.now());
  const { shown, next } = taskUpdateTime(start, cursor);
  const now = useNowAfter(shell?.archivedAt ? null : next);
  if (now >= next && !shell?.archivedAt) setCursor(now);
  if (!shown || shell?.archivedAt) return null;
  const zh = locale === "zh-CN";
  const group = shell && projectTaskState(shell).group;
  const label =
    group === "approval"
      ? zh
        ? "等待确认"
        : "Awaiting approval"
      : group === "user"
        ? zh
          ? "等待用户"
          : "Needs your input"
        : task.status === "pending"
          ? zh
            ? "排队中"
            : "Queued"
          : task.status === "waiting"
            ? zh
              ? "等待中"
              : "Waiting"
            : zh
              ? "执行中"
              : "Running";
  const title = task.title?.trim() || shell?.title || (zh ? "子任务" : "Child task");
  const childId = task.childThreadId;
  return (
    <p role="status" className="break-words px-2.5 py-0.5 text-xs text-muted-foreground">
      {childId && onOpenThread ? (
        <InlineButton onClick={() => onOpenThread(childId)}>
          {title}
        </InlineButton>
      ) : (
        title
      )}
      {zh
        ? ` · 已等候结果至少 ${shown} 分钟 · ${label}`
        : ` · Awaiting a result for ${shown} min · ${label}`}
      {task.progress?.trim() && ` · ${task.progress.trim().slice(0, 120)}`}
    </p>
  );
}
