import { selectProjectCompanionWorkers } from "@t3tools/client-runtime/composer-companions";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  isOrchestrationV2WorkActive,
  type NodeId,
  type OrchestrationV2Subagent,
  type ProjectId,
  type RunId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { ChevronDownIcon, ListChecksIcon, SquareIcon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useQuietThreadShells } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRightPanelStore } from "../../rightPanelStore";
import { projectTaskState } from "../sidebar/projectTaskState";
import { Button } from "../ui/button";
import { ProjectWorkerLink } from "./ProjectWorkerLink";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

type Worker = {
  key: string;
  target: ScopedThreadRef | null;
  agent?: OrchestrationV2Subagent;
  shell?: EnvironmentThreadShell;
};

function RunningWorker({ host, worker }: { host: ScopedThreadRef; worker: Worker }) {
  const { t } = useI18n();
  const { target, agent, shell } = worker;
  const remote = useEnvironment(
    target && target.environmentId !== host.environmentId ? target.environmentId : null,
  );
  const canOpen = target && (target.environmentId === host.environmentId || remote !== null);
  const stopEnvironment = agent
    ? host.environmentId
    : (target?.environmentId ?? host.environmentId);
  const writable = useEnvironmentScope(stopEnvironment, AuthOrchestrationOperateScope);
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: true });
  const [stopping, setStopping] = useState(false);
  const shellState = shell && projectTaskState(shell);
  const awaitingInput = shellState?.group === "user" || shellState?.group === "approval";
  const status =
    agent?.status ??
    (shell?.runtime?.status === "waiting"
      ? "waiting"
      : shell?.latestRun?.status === "queued"
        ? "pending"
        : "running");
  const title =
    agent?.title?.trim() || shell?.title || agent?.remoteChild?.title || t("projectTasks.worker");
  let stop: { threadId: ScopedThreadRef["threadId"]; subagentId?: NodeId; runId?: RunId } | null =
    null;
  if (
    agent &&
    (agent.origin === "app_owned" ||
      (agent.driver === "claudeAgent" &&
        agent.runId &&
        agent.nativeTaskRef?.strength === "strong" &&
        agent.nativeTaskRef.nativeId))
  ) {
    stop = { threadId: host.threadId, subagentId: agent.id };
  } else if (!agent && target && shell?.runtime?.activeRunId) {
    stop = { threadId: target.threadId, runId: shell.runtime.activeRunId };
  }
  return (
    <li className="flex min-h-7 min-w-0 items-center gap-2 rounded-md px-2.5 text-xs hover:bg-accent/50">
      <div className="min-w-0 max-w-full shrink truncate">
        <ProjectWorkerLink
          host={host}
          target={canOpen ? target : null}
          title={title}
          shell={shell ?? null}
          status={status}
          driver={agent?.driver}
          providerInstanceId={agent?.providerInstanceId}
        />
      </div>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {awaitingInput
          ? t("projectTasks.input")
          : status === "pending"
            ? t("projectTasks.queued")
            : status === "waiting"
              ? t("projectTasks.waiting")
              : agent?.progress}
      </span>
      {writable && stop && (
        <Button
          variant="ghost-muted"
          size="icon-xs"
          disabled={stopping}
          aria-label={t("projectTasks.stop", { name: title })}
          title={t("projectTasks.stop", { name: title })}
          onClick={() => {
            if (!stop || stopping) return;
            setStopping(true);
            void interrupt({
              environmentId: stopEnvironment,
              input: { ...stop, holdQueue: false },
            }).finally(() => setStopping(false));
          }}
        >
          <SquareIcon aria-hidden fill="currentColor" className="size-2" />
        </Button>
      )}
    </li>
  );
}

export function ProjectRunningWorkers({
  host,
  projectId,
  agents,
}: {
  host: ScopedThreadRef;
  projectId: ProjectId;
  agents: ReadonlyArray<OrchestrationV2Subagent>;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(true);
  const shells = useQuietThreadShells();
  const workers = new Map<string, Worker>();
  for (const shell of selectProjectCompanionWorkers(
    { environmentId: host.environmentId, id: host.threadId, projectId },
    shells,
  )) {
    const target = scopeThreadRef(shell.environmentId, shell.id);
    const key = scopedThreadKey(target);
    workers.set(key, { key, target, shell });
  }
  for (const agent of agents) {
    if (!isOrchestrationV2WorkActive(agent.status)) continue;
    const target = agent.childThreadId
      ? scopeThreadRef(host.environmentId, agent.childThreadId)
      : (agent.remoteChild ?? null);
    const key = target ? scopedThreadKey(target) : agent.id;
    const old = workers.get(key);
    if (old?.agent && old.agent.updatedAt.epochMilliseconds > agent.updatedAt.epochMilliseconds)
      continue;
    workers.set(key, { ...old, key, target, agent });
  }
  if (!workers.size) return null;
  const label = t("projectTasks.runningCount", { count: workers.size });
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
          {[...workers.values()].map((worker) => (
            <RunningWorker key={worker.key} host={host} worker={worker} />
          ))}
        </ul>
      )}
    </section>
  );
}
