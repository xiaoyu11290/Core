import { type ModelSelection, type ProjectId, type ScopedThreadRef } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadSupportsProviderHandoff } from "@t3tools/client-runtime/state/thread-workflows";
import { useRef, useState } from "react";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { useI18n } from "../../i18n/WebI18nContext";
import { getAppModelOptionsForInstance } from "../../modelSelection";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../../providerInstances";
import {
  useProject,
  useQuietThreadProjection,
  useThreadShellsForProjectRefs,
} from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { newMessageId } from "../../lib/utils";
import { Button } from "../ui/button";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { resolveCompatibleRuntimeMode } from "./runtimeModeConfig";

export function ProjectQuotaDecisions({
  parent,
  projectId,
}: {
  parent: ScopedThreadRef;
  projectId: ProjectId;
}) {
  const children = useThreadShellsForProjectRefs([
    scopeProjectRef(parent.environmentId, projectId),
  ]);
  const limited = children.filter(
    (child) =>
      child.lineage.relationshipToParent === "subagent" &&
      child.lineage.parentThreadId === parent.threadId &&
      child.source.status === "failed" &&
      child.source.lastErrorClass === "usage_limit" &&
      !child.archivedAt &&
      child.settledOverride !== "settled" &&
      !child.source.pendingRuntimeRequest,
  );
  if (!limited.length) return null;
  return (
    <div className="mx-auto grid max-h-[32dvh] max-w-(--chat-content-max-width) gap-1 overflow-y-auto px-2 py-1">
      {limited.map((child) => (
        <WorkerQuotaRecovery
          key={child.id + ":" + child.source.latestRunId}
          thread={child}
          showTitle
        />
      ))}
    </div>
  );
}

export function WorkerQuotaRecovery({
  thread,
  showTitle = false,
}: {
  thread: EnvironmentThreadShell;
  showTitle?: boolean;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const { environmentId, id: threadId, projectId, source } = thread;
  const detail = useQuietThreadProjection({ environmentId, threadId })?.projection;
  const failed = detail?.runs.find((run) => run.id === source.latestRunId);
  const original = failed?.modelSelection ?? thread.modelSelection;
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const entries = providerInstanceEntriesFor(
    resolveProvidersForCwd(providers, thread.worktreePath ?? project?.workspaceRoot ?? null),
    settings,
    projectId,
  ).filter(isProviderInstancePickerReady);
  const models = new Map(
    entries.map((entry) => [
      entry.instanceId,
      getAppModelOptionsForInstance(settings, entry, null),
    ]),
  );
  const resume = useOrchestrationCommand(threadEnvironment.startTurn);
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [manualWait, setManualWait] = useState(false);
  const resetAt = source.usageLimitResetAt;
  const resetPassed = useDeadlinePassed(resetAt ? Date.parse(resetAt) : null);
  const scheduled =
    source.limitRecovery?.autoResume && source.limitRecovery.runId === source.latestRunId;
  const allowHandoff = detail ? threadSupportsProviderHandoff(detail) : true;
  async function decide(selection?: ModelSelection) {
    const runId = source.latestRunId;
    if (inFlight.current || !runId) return;
    inFlight.current = true;
    setBusy(true);
    const submit = async () => {
      if (selection) {
        const entry = entries.find((e) => e.instanceId === selection.instanceId);
        if (!entry) return;
        await resume({
          environmentId,
          input: {
            threadId,
            manualContinuationOfRunId: runId,
            modelSelection: selection,
            runtimeMode: resolveCompatibleRuntimeMode(
              thread.runtimeMode,
              entry.snapshot.supportedRuntimeModes,
            ).mode,
            interactionMode: thread.interactionMode,
            message: { messageId: newMessageId(), role: "user", text: "", attachments: [] },
            dispatchMode: "start",
          },
        });
      } else if (resetAt && !resetPassed) {
        await update({
          environmentId,
          input: { threadId, limitRecovery: { runId, resetAt, autoResume: !scheduled } },
        });
      } else {
        setManualWait(true);
      }
    };
    await submit().finally(() => {
      inFlight.current = false;
      setBusy(false);
    });
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
      {showTitle && (
        <span className="min-w-0 wrap-anywhere">
          {thread.title} · {zh ? "额度已用尽" : "Usage limit reached"}
        </span>
      )}
      <ProviderModelPicker
        environmentId={environmentId}
        workspaceCwd={thread.worktreePath ?? project?.workspaceRoot ?? null}
        activeInstanceId={original.instanceId}
        model={original.model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={models}
        disabled={busy || !entries.length}
        triggerLabel={zh ? "换模型继续" : "Continue with another model"}
        getModelDisabledReason={(id, model) =>
          id === original.instanceId && model === original.model
            ? zh
              ? "当前用尽额度的模型"
              : "Model that reached its limit"
            : id !== original.instanceId && !allowHandoff
              ? zh
                ? "此会话仅支持同渠道切换"
                : "This session requires the same provider"
              : null
        }
        onInstanceModelChange={(instanceId, model) => void decide({ instanceId, model })}
      />
      {resetPassed || manualWait ? (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void decide(original)}>
          {zh ? "重试原模型" : "Retry original model"}
        </Button>
      ) : (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void decide()}>
          {scheduled
            ? zh
              ? "取消到时恢复"
              : "Cancel scheduled resume"
            : zh
              ? "等待原模型"
              : "Wait for original model"}
        </Button>
      )}
      {scheduled && resetAt && (
        <span className="text-muted-foreground">
          {zh ? "恢复时间 " : "Resumes "}
          {new Date(resetAt).toLocaleString(locale)}
        </span>
      )}
      {manualWait && !resetAt && (
        <span className="text-muted-foreground">
          {zh
            ? "已暂停，重置时间未知，可手动重试。"
            : "Paused. Reset time unknown. Retry when ready."}
        </span>
      )}
    </div>
  );
}
