import { useNavigate } from "@tanstack/react-router";
import { AuthOrchestrationReadScope, AuthSettingsWriteScope } from "@t3tools/contracts";
import { useI18n } from "~/i18n/WebI18nContext";
import { useEnvironmentScope } from "~/state/session";
import { ProjectMemoryLibrary } from "../sidebar/ProjectMemoryLibrary";
import { AppSources } from "./DataImportSettings";
import { ProjectDirectoryScan } from "./ProjectDirectoryScan";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { SettingsScopeNotice } from "./SettingsScopeNotice";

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
            ? view === "reports"
              ? "选择一个项目，查看它的任务成果。"
              : "选择一个项目，查看已记录的决定。"
            : view === "reports"
              ? "Choose a project to read its task reports."
              : "Choose a project to read its decisions."}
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
