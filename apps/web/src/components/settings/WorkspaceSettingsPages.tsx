import { UsersRoundIcon } from "lucide-react";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { AppSources } from "./DataImportSettings";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type RuntimeMode,
} from "@t3tools/contracts";
import { useI18n } from "~/i18n/WebI18nContext";
import { useEnvironmentProviders } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { isSecretsFeatureEnabled } from "~/env";
import { Button } from "../ui/button";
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
  const accounts = environment
    ? (providers.get(environment.environmentId) ?? []).filter(
        (p) => p.enabled && p.auth.status === "authenticated",
      )
    : [];
  return (
    <SettingsPageContainer>
      <section
        aria-label={zh ? "当前环境" : "Current environment"}
        className="relative flex min-h-28 items-center gap-4 overflow-hidden rounded-xl border border-border/65 bg-card px-5 py-4"
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 end-0 w-1/2 settings-device-pattern mask-l-from-transparent mask-l-to-75%"
        />
        <span className="relative grid size-13 shrink-0 place-items-center rounded-2xl border border-border/60 bg-muted text-foreground">
          <EnvironmentMachineIcon
            aria-hidden
            kind={resolveEnvironmentMachineKind(environment?.serverConfig ?? null)}
            className="size-6"
          />
        </span>
        <div className="relative min-w-0">
          <span className="text-xs text-muted-foreground">
            {zh ? "当前环境" : "Current environment"}
          </span>
          <h2 className="mt-1 truncate text-lg font-semibold">
            {environment?.label ?? (zh ? "未知设备" : "Unknown device")}
          </h2>
        </div>
      </section>
      <SettingsSection title={zh ? "已登录的账号" : "Signed-in accounts"} icon={<UsersRoundIcon />}>
        {accounts.map((p) => (
          <SettingsRow
            key={p.instanceId}
            title={
              <span className="inline-flex items-center gap-2.5">
                <ProviderInstanceIcon
                  driverKind={p.driver}
                  instanceId={p.instanceId}
                  displayName={p.displayName || p.instanceId}
                  acpRegistryIconUrl={p.iconUrl}
                  iconClassName="size-4"
                />
                {p.displayName || p.instanceId}
              </span>
            }
            control={
              <span className="text-sm text-muted-foreground">
                {p.auth.email ?? p.auth.label ?? (zh ? "已登录" : "Signed in")}
              </span>
            }
          />
        ))}
        {!accounts.length && (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            {zh
              ? "此环境尚未报告已登录的 Agent 账号。"
              : "No signed-in agent accounts were reported."}
          </p>
        )}
        <div className="px-4 py-2">
          <Button
            variant="ghost-muted"
            size="sm"
            render={
              <Link
                to="/settings/providers"
                search={environment ? { machine: environment.environmentId } : {}}
              />
            }
          >
            {zh ? "管理 Agent 接入" : "Manage agent connections"}
          </Button>
        </div>
      </SettingsSection>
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
        <SettingsRow
          title={zh ? "连接权限" : "Connection permissions"}
          control={
            <Button size="sm" variant="outline" render={<Link to="/settings/access" />}>
              {zh ? "管理访问" : "Manage access"}
            </Button>
          }
        />
        {isSecretsFeatureEnabled && (
          <SettingsRow
            title={zh ? "密钥" : "Secrets"}
            control={
              <Button size="sm" variant="outline" render={<Link to="/settings/secrets" />}>
                {zh ? "管理密钥" : "Manage secrets"}
              </Button>
            }
          />
        )}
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
