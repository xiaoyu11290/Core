import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { ChevronDownIcon, ListChecksIcon, RouteIcon, ArrowUpRightIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { workflowForThread } from "@t3tools/shared/coreWorkflows";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useRightPanelStore } from "../../rightPanelStore";
import { useProjectTaskBoard } from "../sidebar/useProjectTaskBoard";
import { Button } from "../ui/button";
import { ProjectTaskLink } from "./ProjectTaskLink";

export function WorkflowChatLink({
  host,
  projectId,
  working,
}: {
  host: ScopedThreadRef;
  projectId: ProjectId;
  working: boolean;
}) {
  const id = workflowForThread(host.threadId);
  const zh = useI18n().locale === "zh-CN";
  if (!id) return null;
  return (
    <Link
      to="/workbench"
      search={{ environmentId: host.environmentId, projectId, section: "workflows", item: id }}
      className="mb-1.5 flex items-center gap-1.5 rounded-lg border border-border/70 px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <RouteIcon className="size-3.5" />
      {working
        ? zh
          ? "流程步骤执行中"
          : "Workflow step in progress"
        : zh
          ? "协作流程步骤"
          : "Workflow step"}
      <span className="ms-auto">{zh ? "查看流程进度" : "View workflow"}</span>
      <ArrowUpRightIcon className="size-3.5" />
    </Link>
  );
}

export function ProjectRunningTasks({
  host,
  projectId,
}: {
  host: ScopedThreadRef;
  projectId: ProjectId;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(true);
  const { query } = useProjectTaskBoard(host, projectId);
  const active = query.data?.open.filter((task) => task.state === "active");
  if (!active?.length || query.error) return null;
  const label = t(active.length === 1 ? "projectTasks.runningOne" : "projectTasks.runningCount", {
    count: active.length,
  });
  return (
    <section
      aria-label={t("projectTasks.live")}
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
