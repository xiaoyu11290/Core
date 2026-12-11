import { SettingsDisclosure } from "./SettingsDisclosure";
import { useEffect, useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  AuthOrchestrationOperateScope,
  type AgentDataTransferResult,
  type AgentSessionSource,
  type EnvironmentId,
  type NativeDataEntry,
  type NativeDataKind,
  type NativeDataSource,
} from "@t3tools/contracts";
import { ChevronDownIcon, FolderInputIcon, RefreshCwIcon, ServerIcon } from "lucide-react";
import { useI18n } from "~/i18n/WebI18nContext";
import { useProjectScans } from "~/onboarding/useProjectScans";
import { useProjectImport } from "../onboarding/WelcomePage";
import { useEnvironmentScope } from "~/state/session";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { useStableCallback } from "~/hooks/useStableCallback";
import { projectEnvironment } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";
import { useSettingsScope } from "./SettingsScopeContext";
import { Button } from "../ui/button";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { ImportedSchedule } from "./ImportedSchedule";

const labels: Record<AgentSessionSource, string> = {
  codex: "Codex",
  claudeAgent: "Claude Code",
  pi: "Pi",
  antigravity: "Antigravity",
  "deepseek-harness": "DeepSeek",
  codebuddy: "CodeBuddy",
  workbuddy: "WorkBuddy",
};
const nativeSourceId = (source: string) =>
  ({ claudeAgent: "claude", antigravity: "agy", "deepseek-harness": "dsh" })[source] ?? source;
const historyId = (ai: string) =>
  ({ claude: "claudeAgent", agy: "antigravity", dsh: "deepseek-harness" })[ai] ?? ai;
export function DataImportSettings() {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const { environment, selectScope } = useSettingsScope();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  return (
    <SettingsPageContainer>
      {environment ? (
        <AppSources
          key={environment.environmentId}
          environmentId={environment.environmentId}
          supported={environment.serverConfig?.environment.capabilities.agentDataImport === true}
        />
      ) : (
        <p>{zh ? "请选择已连接的环境。" : "Select a connected environment."}</p>
      )}
      <SettingsSection
        title={zh ? "从 SSH 或远程环境导入" : "Import from an SSH or remote environment"}
      >
        {environments
          .filter((e) => e.environmentId !== primary)
          .map((e) => (
            <SettingsRow
              key={e.environmentId}
              title={e.label}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    e.connection.phase !== "connected" ||
                    e.environmentId === environment?.environmentId
                  }
                  onClick={() => selectScope({ machine: e.environmentId })}
                >
                  {e.environmentId === environment?.environmentId
                    ? zh
                      ? "已选择"
                      : "Selected"
                    : zh
                      ? "查看数据"
                      : "View data"}
                </Button>
              }
            />
          ))}
        <SettingsRow
          title={zh ? "连接远程环境" : "Connect a remote environment"}
          control={
            <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
              <ServerIcon />
              {zh ? "管理连接" : "Connections"}
            </Button>
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

export function AppSources({
  environmentId,
  supported,
  memoryOnly = false,
}: {
  memoryOnly?: boolean;
  environmentId: EnvironmentId;
  supported: boolean;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const transfer = useAtomCommand(projectEnvironment.transferAgentData, { reportFailure: false });
  const canRead = useAtomValue(projectEnvironment.transferAgentData.permissionAtom(environmentId));
  const scans = useProjectScans(!memoryOnly && operate && supported ? [environmentId] : []);
  const scan = scans[0];
  const [snapshot, setSnapshot] = useState<AgentDataTransferResult | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const generation = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const nativeImportRequest = useRef<number | null>(null);
  const previewRequest = useRef(0);
  const [view, setView] = useState<{ entry: NativeDataEntry; body: string } | null>(null);
  const hold = useRef(false);
  const history = useProjectImport({
    scans,
    selectAllProjects: true,
    importSelection: null,
    onImportSelectionChange: () => {},
    isImporting: busy,
    setIsImporting: setBusy,
    holdPageRef: hold,
    onDone: async (_project, warning, threads) => {
      setMessage(
        warning ||
          (zh ? `已导入 ${threads ?? 0} 个会话。` : `Imported ${threads ?? 0} conversations.`),
      );
      return false;
    },
  });
  const refresh = useStableCallback(async () => {
    if (nativeImportRequest.current !== null) return;
    const request = ++generation.current;
    setLoading(true);
    try {
      const result = await transfer({ environmentId, input: { action: "scan" } });
      if (request !== generation.current) return;
      setSnapshot(result._tag === "Success" ? result.value : null);
      setError(result._tag === "Success" ? "" : zh ? "本机资料" : "Native data");
    } catch (err) {
      if (request === generation.current)
        setError(err instanceof Error ? err.message : String(err));
    }
    if (request === generation.current) setLoading(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discover native data when this environment grants access
  useEffect(() => {
    if (!supported || !canRead) {
      // oxlint-disable-next-line react/set-state-in-effect -- revoke data held in memory when the external authorization changes, without resetting an independent history import
      setSnapshot(null);
      setView(null);
      setError("");
      setMessage("");
      if (nativeImportRequest.current !== null) {
        nativeImportRequest.current = null;
        setBusy(false);
      }
      return;
    }
    void refresh();
    return () => {
      generation.current++;
      previewRequest.current++;
    };
  }, [refresh, supported, canRead]);
  const entries = canRead
    ? (snapshot?.entries ?? []).filter((entry) => !memoryOnly || entry.kind === "memory")
    : [];
  const sources = [
    ...new Set([
      ...history.candidates.flatMap((c) => c.sources),
      ...entries.map((e) => historyId(e.source)),
    ]),
  ].sort();
  async function importNative(source: NativeDataSource, kind: NativeDataKind) {
    if (nativeImportRequest.current !== null || busy || !canRead) return;
    // A scan already in flight describes data before this import.
    const request = ++generation.current;
    nativeImportRequest.current = request;
    setLoading(false);
    setBusy(true);
    setMessage("");
    await transfer({ environmentId, input: { action: "import", source, kind } })
      .then((result) => {
        if (request !== generation.current) return;
        if (result._tag === "Success") {
          setError("");
          setSnapshot(result.value);
          setMessage(
            zh
              ? `已导入 ${result.value.imported} 项，跳过 ${result.value.skipped} 项。`
              : `Imported ${result.value.imported}, skipped ${result.value.skipped}.`,
          );
        } else
          setMessage(
            zh ? "导入失败，请检查连接后重试。" : "Import failed. Check the connection and retry.",
          );
      })
      .catch((error: unknown) => {
        if (request === generation.current)
          setMessage(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (nativeImportRequest.current === request) {
          nativeImportRequest.current = null;
          setBusy(false);
        }
      });
  }
  function closeRecord() {
    previewRequest.current++;
    setView(null);
  }
  async function openRecord(entry: NativeDataEntry) {
    const request = ++previewRequest.current;
    setView(null);
    setMessage("");
    const failure = zh ? "无法读取这份资料。" : "Could not read this record.";
    try {
      const result = await transfer({ environmentId, input: { action: "read", id: entry.id } });
      if (request !== previewRequest.current) return;
      if (result._tag === "Success" && result.value.body !== undefined)
        setView({ entry, body: result.value.body });
      else setMessage(failure);
    } catch {
      if (request === previewRequest.current) setMessage(failure);
    }
  }
  if (!supported)
    return (
      <p className="text-sm text-muted-foreground">
        {zh
          ? "请更新所选环境的 Core 以使用数据导入。"
          : "Update Core in this environment to import data."}
      </p>
    );
  return (
    <SettingsSection
      title={
        memoryOnly
          ? zh
            ? "Agent 记忆文件"
            : "Agent memory files"
          : zh
            ? "从应用导入"
            : "Import from apps"
      }
      titleAction={
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={busy || (!canRead && (memoryOnly || !operate))}
          onClick={() => {
            scan?.refresh();
            if (canRead) void refresh();
          }}
        >
          <RefreshCwIcon />
          {zh ? "刷新" : "Refresh"}
        </Button>
      }
    >
      {!canRead && (memoryOnly || !operate) && (
        <p className="p-4 text-sm">
          {zh ? "当前连接没有导入权限。" : "This connection lacks import access."}
        </p>
      )}
      {((canRead && loading) || scan?.isPending) && (
        <p role="status" className="px-4 py-2 text-xs text-muted-foreground">
          {zh ? "正在查找已安装应用的数据…" : "Finding app data…"}
        </p>
      )}
      {error || scan?.error || snapshot?.warnings.length || scan?.data?.truncated ? (
        <p role="status" className="px-4 py-2 text-xs text-muted-foreground">
          {zh ? "部分来源未能完整读取。" : "Some sources could not be fully scanned."}{" "}
          {error || scan?.error}
        </p>
      ) : null}
      {sources.length === 0 && !(canRead && loading) && !scan?.isPending && (
        <p className="p-4 text-sm text-muted-foreground">
          {memoryOnly
            ? zh
              ? "此环境中没有发现 Agent 记忆文件。"
              : "No agent memory files found in this environment."
            : zh
              ? "尚未发现可导入的数据。"
              : "No importable data found."}
        </p>
      )}
      {sources.map((source) => {
        const native = nativeSourceId(source);
        const appEntries = entries.filter((entry) => entry.source === native);
        const candidates = history.candidates.filter((c) => c.sources.some((s) => s === source));
        const count = candidates.reduce(
          (sum, c) => sum + (c.sourceCounts?.find((s) => s.source === source)?.count ?? 0),
          0,
        );
        const expanded = selected === source;
        return (
          <div key={source} className="border-b border-border/60 last:border-0">
            <button
              type="button"
              aria-expanded={expanded}
              disabled={busy}
              onClick={() => {
                setSelected(expanded ? null : source);
                closeRecord();
                setMessage("");
              }}
              className="hover-feedback flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-muted/50"
            >
              <FolderInputIcon aria-hidden className="size-4 text-muted-foreground" />
              <span className="flex-1 text-sm font-medium">
                {labels[source as AgentSessionSource] ?? source}
              </span>
              <ChevronDownIcon
                aria-hidden
                className={`size-4 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`}
              />
            </button>
            {expanded && (
              <div className="bg-muted/20 px-3 pb-3">
                {count > 0 && (
                  <SettingsRow
                    title={zh ? "任务记录" : "Task history"}
                    description={
                      zh
                        ? `${count} 个会话 · ${candidates.length} 个工作区`
                        : `${count} conversations · ${candidates.length} workspaces`
                    }
                    control={
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy || !operate}
                        onClick={() =>
                          void history.runImport(candidates, source as AgentSessionSource)
                        }
                      >
                        {zh ? "导入会话" : "Import history"}
                      </Button>
                    }
                  />
                )}
                {(["memory", "schedule"] as const).map((kind) => {
                  const matching = appEntries.filter((entry) => entry.kind === kind);
                  const pending = matching.filter((e) => !e.imported).length;
                  if (!matching.length) return null;
                  return (
                    <div key={kind}>
                      <SettingsRow
                        title={
                          kind === "memory"
                            ? zh
                              ? "记忆"
                              : "Memory"
                            : zh
                              ? "定时任务"
                              : "Scheduled tasks"
                        }
                        description={
                          zh
                            ? `${matching.length} 项 · 已导入 ${matching.length - pending} 项`
                            : `${matching.length} records · ${matching.length - pending} imported`
                        }
                        control={
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busy || !pending}
                            onClick={() => void importNative(matching[0]!.source, kind)}
                          >
                            {pending ? (zh ? "导入" : "Import") : zh ? "已导入" : "Imported"}
                          </Button>
                        }
                      />
                      {matching.some((e) => e.imported) && (
                        <SettingsDisclosure
                          className="px-4 pb-2 text-xs"
                          label={zh ? "查看已导入资料" : "View imported records"}
                        >
                          <div className="max-h-44 overflow-y-auto">
                            {matching
                              .filter((e) => e.imported)
                              .map((entry) => (
                                <button
                                  key={entry.id}
                                  className="block w-full truncate rounded px-2 py-1.5 text-start hover:bg-muted"
                                  onClick={() => void openRecord(entry)}
                                >
                                  {entry.name}
                                </button>
                              ))}
                          </div>
                        </SettingsDisclosure>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      {busy && (
        <p role="status" className="px-4 py-2 text-xs">
          {zh ? "正在导入…" : "Importing…"}
        </p>
      )}
      {message && (
        <p role="status" className="px-4 py-2 text-sm">
          {message}
        </p>
      )}
      {canRead && view && (
        <div className="space-y-3 border-t p-4">
          <div className="flex items-center justify-between gap-2">
            <strong className="truncate text-sm">{view.entry.name}</strong>
            <Button size="xs" variant="ghost" onClick={closeRecord}>
              {zh ? "收起" : "Close"}
            </Button>
          </div>
          {view.entry.kind === "schedule" && (
            <ImportedSchedule
              key={view.entry.id}
              environmentId={environmentId}
              record={view.entry}
              body={view.body}
            />
          )}
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">
            {view.body}
          </pre>
        </div>
      )}
    </SettingsSection>
  );
}
