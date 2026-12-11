import { useState } from "react";
import { classifyMultiAccountProviderKind } from "~/state/providerAccounts";
import { ProviderAccountsSection } from "./ProviderAccountsSection";
import { readCodexSetupMode } from "./CodexSetupSection.logic";
import { AppSources } from "./DataImportSettings";
import { useNavigate } from "@tanstack/react-router";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthProvidersManageScope,
  type ProviderInstanceId,
  type EnvironmentId,
  type RuntimeMode,
} from "@t3tools/contracts";
import { useI18n } from "~/i18n/WebI18nContext";
import { useEnvironmentProviders } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { ProjectMemoryLibrary } from "../sidebar/ProjectMemoryLibrary";
import { ProjectDirectoryScan } from "./ProjectDirectoryScan";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function ProfileSettings() {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const { environment } = useSettingsScope();
  const providers = useEnvironmentProviders();
  const [selectedId, setSelectedId] = useState<ProviderInstanceId | null>(null);
  const enabled = environment
    ? (providers.get(environment.environmentId) ?? []).filter((p) => p.enabled)
    : [];
  const selected = enabled.find((p) => p.instanceId === selectedId) ?? enabled[0];
  const config =
    selected &&
    environment?.serverConfig?.settings.providerInstances?.[selected.instanceId]?.config;
  const managed = selected?.driver === "codex" && readCodexSetupMode(config) === "managed";
  const providerKind =
    selected && !managed ? classifyMultiAccountProviderKind(selected.driver, config) : null;
  const canManage = useEnvironmentScope(
    environment?.environmentId ?? null,
    AuthProvidersManageScope,
  );
  const choices = enabled.map((p) => ({
    value: p.instanceId,
    label: p.displayName || p.instanceId,
  }));
  return (
    <SettingsPageContainer>
      <SettingsSection id="provider-accounts" title={zh ? "发送身份" : "Sending identity"}>
        {environment && selected ? (
          <>
            <SettingsRow
              title={zh ? "选择 Agent" : "Choose an agent"}
              description={
                zh
                  ? "查看这个 Agent 在当前环境中发送消息时使用的账号。"
                  : "View the account this agent uses to send messages in this environment."
              }
              control={
                <Select
                  items={choices}
                  value={selected.instanceId}
                  onValueChange={(value) => setSelectedId(value)}
                >
                  <SelectTrigger aria-label={zh ? "选择 Agent" : "Choose an agent"}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup align="end">
                    {choices.map((choice) => (
                      <SelectItem key={choice.value} value={choice.value}>
                        {choice.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            {!providerKind && (
              <SettingsRow
                title={zh ? "登录状态" : "Sign-in status"}
                control={
                  selected.auth.email ??
                  selected.auth.label ??
                  (selected.auth.status === "authenticated"
                    ? zh
                      ? "已登录"
                      : "Signed in"
                    : selected.auth.status === "unauthenticated"
                      ? zh
                        ? "未登录"
                        : "Signed out"
                      : zh
                        ? "未知"
                        : "Unknown")
                }
                description={
                  managed
                    ? zh
                      ? "由此实例自己的 ChatGPT 登录提供。"
                      : "This instance uses its own ChatGPT login."
                    : undefined
                }
              />
            )}
          </>
        ) : (
          <p className="py-4 text-sm text-muted-foreground">
            {!environment
              ? zh
                ? "连接环境后可查看发送账号。"
                : "Connect an environment to see its accounts."
              : zh
                ? "此环境尚未启用 Agent。"
                : "No agents are enabled in this environment."}
          </p>
        )}
      </SettingsSection>
      {environment && selected && providerKind && (
        <ProviderAccountsSection
          key={JSON.stringify([environment.environmentId, selected.instanceId])}
          environmentId={environment.environmentId}
          instanceId={selected.instanceId}
          driverKind={selected.driver}
          providerKind={providerKind}
          instanceDisplayName={selected.displayName || selected.instanceId}
          readOnly={!canManage}
        />
      )}
    </SettingsPageContainer>
  );
}

export function MemorySettings({
  view = "decisions",
}: {
  view?: "decisions" | "reports" | "documents";
}) {
  const { locale } = useI18n();
  const { scope, targets, environment } = useSettingsScope();
  const project =
    scope.kind === "checkout"
      ? scope.checkout
      : scope.kind === "project" && scope.members.length === 1
        ? scope.members[0]
        : undefined;
  const config =
    project &&
    targets.find((target) => target.projectId === project.id)?.settings.projectCoordinators[
      project.id
    ];
  if (view === "documents")
    return (
      <SettingsPageContainer>
        {environment ? (
          <AppSources
            key={environment.environmentId}
            memoryOnly
            environmentId={environment.environmentId}
            supported={environment.serverConfig?.environment.capabilities.agentDataImport === true}
          />
        ) : (
          <SettingsScopeNotice inline target="environment">
            {locale === "zh-CN"
              ? "选择环境，查看其中的 Agent 记忆文件。"
              : "Choose an environment to see its agent memory files."}
          </SettingsScopeNotice>
        )}
      </SettingsPageContainer>
    );
  return (
    <SettingsPageContainer>
      {project ? (
        config?.rootThreadId ? (
          <MemoryEntries
            key={JSON.stringify([project.environmentId, project.id])}
            project={project}
            config={config}
            view={view}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {locale === "zh-CN"
              ? "打开这个项目的主会话后，这里会显示项目决定和任务回报。"
              : "Open the project’s main chat to see its decisions and task reports here."}
          </p>
        )
      ) : (
        <SettingsScopeNotice inline target={scope.kind === "project" ? "checkout" : "project"}>
          {locale === "zh-CN"
            ? "选择一个项目，查看它的决定和任务回报。"
            : "Choose a project to read its decisions and task reports."}
        </SettingsScopeNotice>
      )}
    </SettingsPageContainer>
  );
}
type MemoryProps = Pick<Parameters<typeof ProjectMemoryLibrary>[0], "project" | "config">;
function MemoryEntries({ project, config, view }: MemoryProps & { view: "decisions" | "reports" }) {
  const { locale } = useI18n();
  const navigate = useNavigate();
  const writable = useEnvironmentScope(project.environmentId, AuthSettingsWriteScope);
  const readable = useEnvironmentScope(project.environmentId, AuthOrchestrationReadScope);
  if (!readable || !config.rootThreadId)
    return (
      <p>
        {locale === "zh-CN"
          ? "当前连接没有读取项目记忆的权限。"
          : "This connection cannot read project memory."}
      </p>
    );
  return (
    <SettingsSection title={project.title} localizeTitle={false} hideTitle>
      <div className="space-y-3 p-4">
        <ProjectMemoryLibrary
          project={project}
          config={config}
          rootId={config.rootThreadId}
          writable={writable}
          section={view}
          navigate={(ref) => navigate({ to: "/$environmentId/$threadId", params: ref })}
          onNavigate={() => {}}
        />
      </div>
    </SettingsSection>
  );
}

export function WorkspaceIndexSettings() {
  const { locale } = useI18n();
  const { environment } = useSettingsScope();
  return (
    <SettingsPageContainer>
      <SettingsSection title={locale === "zh-CN" ? "发现工作区" : "Discover workspaces"}>
        {environment ? (
          <ProjectDirectoryScan
            environmentId={environment.environmentId}
            label={environment.label}
            base={environment.serverConfig?.settings.addProjectBaseDirectory ?? ""}
          />
        ) : (
          <p className="px-4 py-3">
            {locale === "zh-CN" ? "请先连接环境。" : "Connect an environment first."}
          </p>
        )}
      </SettingsSection>
    </SettingsPageContainer>
  );
}

export function CodeSafetySettings() {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const { targets, environment } = useSettingsScope();
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  return (
    <SettingsPageContainer>
      <SettingsSection title={zh ? "Agent 执行权限" : "Agent execution permissions"}>
        {environment ? (
          <RuntimeAccess
            environmentId={environment.environmentId}
            value={settings.defaultRuntimeMode}
            change={(value) => update({ defaultRuntimeMode: value })}
            available={targets.length > 0}
          />
        ) : null}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
function RuntimeAccess({
  environmentId,
  value,
  change,
  available,
}: {
  environmentId: EnvironmentId;
  value: RuntimeMode;
  change: (value: RuntimeMode) => void;
  available: boolean;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const items = [
    { value: "approval-required", label: zh ? "需要审批" : "Require approval" },
    { value: "auto-accept-edits", label: zh ? "自动接受编辑" : "Auto-accept edits" },
    { value: "auto", label: zh ? "自动审批" : "Auto review" },
    { value: "full-access", label: zh ? "完全访问" : "Full access" },
  ] satisfies { value: RuntimeMode; label: string }[];
  return (
    <SettingsRow
      title={zh ? "新对话默认权限" : "Default access for new chats"}
      control={
        <Select
          items={items}
          value={value}
          disabled={!available || !writable}
          onValueChange={(next) => next && change(next)}
        >
          <SelectTrigger aria-label={zh ? "新对话默认权限" : "Default access for new chats"}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
