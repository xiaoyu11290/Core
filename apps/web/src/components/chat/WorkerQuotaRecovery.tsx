import { type ModelSelection, type ProjectId, type ScopedThreadRef } from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { usageLimitRecoveryBannerItem } from "./UsageLimitRecoveryBanner";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { projectWorkerQuotaRun } from "./workerQuotaRecovery.logic";
import {
  requiresResumeMessage,
  resolveManualContinuation,
} from "@t3tools/shared/manualContinuation";
import { ProjectWorkerLink } from "./ProjectWorkerLink";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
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

export interface ProjectQuotaScope {
  parent: ScopedThreadRef;
  projectId: ProjectId;
  visibleWorker: ScopedThreadRef | null;
  timestampFormat: TimestampFormat;
}
export function useProjectQuotaItems(scope: ProjectQuotaScope | null) {
  const children = useThreadShellsForProjectRefs(
    scope ? [scopeProjectRef(scope.parent.environmentId, scope.projectId)] : [],
  );
  if (!scope) return [];
  const { parent, visibleWorker, timestampFormat } = scope;
  return children.flatMap((child) => {
    const runId = projectWorkerQuotaRun(parent, child, visibleWorker);
    if (!runId) return [];
    return [
      usageLimitRecoveryBannerItem({
        runId,
        threadTitle: child.title,
        errorCode: child.source.lastErrorCode ?? null,
        resetAt: child.source.usageLimitResetAt ?? null,
        stoppedAt: child.latestRun?.completedAt ?? child.updatedAt,
        settled: false,
        requestPending: false,
        recovery: child.limitRecovery ?? null,
        snoozedUntil: child.snoozedUntil,
        timestampFormat,
        workerActions: <WorkerQuotaRecovery key={runId} thread={child} />,
      }),
    ];
  });
}

export function QuotaRecoveryCard({ item }: { item: ComposerBannerStackItem }) {
  return (
    <article
      data-quota-card
      aria-label={typeof item.title === "string" ? item.title : undefined}
      className="my-3 max-w-xl rounded-xl border border-border bg-card p-3.5 text-card-foreground sm:p-4"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground [&>svg]:size-4"
        >
          {item.icon}
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold leading-5 break-words">{item.title}</h3>
          {item.description && (
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{item.description}</p>
          )}
        </div>
      </div>
      {(item.children || item.actions) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
          {item.children}
          {item.actions}
        </div>
      )}
    </article>
  );
}

export function WorkerQuotaRecovery({ thread }: { thread: EnvironmentThreadShell }) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const { environmentId, id: threadId, projectId, source } = thread;
  const detail = useQuietThreadProjection({ environmentId, threadId })?.projection;
  const failed = detail?.runs.find((run) => run.id === source.latestRunId);
  const original = failed?.modelSelection ?? thread.modelSelection;
  const needsMessage =
    detail &&
    requiresResumeMessage(
      resolveManualContinuation(source.latestRunId, detail)?.requiresMessageFor,
      original,
    );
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
      {needsMessage && (resetPassed || !resetAt) ? (
        <ProjectWorkerLink
          target={scopeThreadRef(environmentId, threadId)}
          shell={thread}
          status="failed"
          appearance="plain"
          size="compact"
          showStatus={false}
          title={zh ? "到执行对话补发消息" : "Send a follow-up in the worker chat"}
        />
      ) : resetPassed || manualWait ? (
        <Button
          size="xs"
          variant="ghost"
          disabled={busy || !failed}
          onClick={() => void decide(original)}
        >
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
      {manualWait && !resetAt && !needsMessage && (
        <span className="text-muted-foreground">
          {zh
            ? "已暂停，重置时间未知，可手动重试。"
            : "Paused. Reset time unknown. Retry when ready."}
        </span>
      )}
    </div>
  );
}
