import {
  coreTaskCardId,
  isOrchestrationV2WorkActive,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { ChevronDownIcon, ListChecksIcon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useRightPanelStore } from "../../rightPanelStore";
import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { Button } from "../ui/button";
import { ProjectTaskLink } from "./ProjectTaskLink";

export function ProjectRunningTasks({
  host,
  assignments,
}: {
  host: ScopedThreadRef;
  assignments: readonly OrchestrationV2Subagent[];
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(true);
  const summaries = useAtomValue(
    serverEnvironment.runningTaskSummary(host.environmentId + "/" + host.threadId),
  );
  const onBoard = useRightPanelStore((state) => {
    const panel = state.byThreadKey[scopedThreadKey(host)];
    return panel?.isOpen && panel.activeSurfaceId === "project:tasks";
  });
  const live = new Map<string, { id: string; title: string; number: number | null }>();
  for (const a of assignments) {
    if (a.origin !== "app_owned" || !isOrchestrationV2WorkActive(a.status)) continue;
    const key = a.projectTaskThreadId ?? a.childThreadId;
    if (!key) continue;
    const id = coreTaskCardId(key);
    live.set(
      id,
      summaries.find((s) => s.id === id) ?? {
        id,
        title: a.projectTaskTitle ?? a.title ?? key,
        number: null,
      },
    );
  }
  const active = onBoard
    ? Array.from(new Map([...summaries, ...live.values()].map((t) => [t.id, t])).values())
    : Array.from(live.values());
  if (!active.length) return null;
  const label = t(active.length === 1 ? "projectTasks.runningOne" : "projectTasks.runningCount", {
    count: active.length,
  });
  return (
    <section
      aria-label={t("projectTasks.live")}
      data-live-assignments=""
      className="mb-1.5 overflow-hidden rounded-xl border border-border/70 bg-card text-card-foreground"
    >
      <div className="flex min-h-7 items-center justify-between gap-2 px-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex min-w-0 items-center gap-1.5 rounded px-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronDownIcon aria-hidden className={expanded ? "size-3" : "size-3 -rotate-90"} />
          <span aria-live="polite">{label}</span>
        </button>
        <Button
          variant="ghost-muted"
          size="xs"
          onClick={() => useRightPanelStore.getState().openProjectView(host, "tasks")}
        >
          <ListChecksIcon aria-hidden />
          {t("projectTasks.title")}
        </Button>
      </div>
      {expanded && (
        <ul className="max-h-[min(22dvh,7.5rem)] overflow-y-auto overscroll-contain border-t border-border/50 px-1 py-0.5">
          {active.map((task) => (
            <li key={task.id} className="flex min-h-7 items-center gap-2 px-2 text-xs">
              {task.number !== null && (
                <span className="text-muted-foreground tabular-nums">#{task.number}</span>
              )}
              <ProjectTaskLink
                root={host}
                host={host}
                id={task.id}
                title={task.title || t("projectTasks.untitled")}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
