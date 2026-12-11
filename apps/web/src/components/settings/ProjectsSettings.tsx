import { translateWebSource } from "../../i18n/messages";
import { useI18n } from "../../i18n/WebI18nContext";
import { EnvironmentId } from "@t3tools/contracts";
import { LayersIcon } from "lucide-react";

import { Button } from "../ui/button";
import { ProjectDirectoryScan } from "./ProjectDirectoryScan";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { resolvePastedPath } from "@t3tools/shared/path";
import { translateWebExtraSource } from "~/i18n/webExtraMessages";
import { DraftInput } from "../ui/draft-input";
import { ScopedSwitch } from "./ScopedSwitch";
import { searchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
  useScopedSettingsMixed,
} from "./useScopedSettings";
import {
  SettingsPageContainer,
  SettingsSection,
  SettingsRow,
  SettingResetButton,
} from "./settingsLayout";
import { ALL_ENVIRONMENTS_VALUE, selectEnvironmentAxis } from "./settingsScopeAxis";

function NewProjectSettings() {
  const { locale } = useI18n();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixedAddProjectBaseDirectory = useScopedSettingsMixed(["addProjectBaseDirectory"]);
  return (
    <SettingsSection id="new-projects" title={translateWebExtraSource(locale, "New projects")}>
      <SettingsRow
        serverScoped
        settingKeys={["addProjectBaseDirectory"]}
        {...searchableSetting("add-project-starts-in")}
        description='Leave empty to use "~/" when the Add Project browser opens.'
        resetAction={
          settings.addProjectBaseDirectory !== DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory ? (
            <SettingResetButton
              label="add project base directory"
              onClick={() =>
                updateSettings({
                  addProjectBaseDirectory: DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory,
                })
              }
            />
          ) : null
        }
        control={
          <DraftInput
            size="sm"
            className="w-full sm:w-72"
            value={mixedAddProjectBaseDirectory ? "" : settings.addProjectBaseDirectory}
            onCommit={(next) => updateSettings({ addProjectBaseDirectory: next })}
            normalizeDraft={resolvePastedPath}
            placeholder={mixedAddProjectBaseDirectory ? translateWebSource(locale, "Mixed") : "~/"}
            spellCheck={false}
            aria-label={translateWebExtraSource(locale, "Add project base directory")}
          />
        }
      />
      <SettingsRow
        serverScoped
        settingKeys={["ghqCloneLayout"]}
        {...searchableSetting("ghq-clone-layout")}
        description="Clones go to github.com/owner/repo under the folder above, like ghq."
        resetAction={
          settings.ghqCloneLayout !== DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout ? (
            <SettingResetButton
              label="clone into host folders"
              onClick={() =>
                updateSettings({
                  ghqCloneLayout: DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout,
                })
              }
            />
          ) : null
        }
        control={
          <ScopedSwitch
            settingKeys={["ghqCloneLayout"]}
            checked={settings.ghqCloneLayout}
            onCheckedChange={(checked) => updateSettings({ ghqCloneLayout: Boolean(checked) })}
            aria-label={translateWebSource(locale, "Clone into host folders")}
          />
        }
      />
    </SettingsSection>
  );
}

export function ProjectsSettings() {
  const { locale } = useI18n();
  const translate = (source: string) => translateWebSource(locale, source);

  const { search: value, scope, selectScope, connectedEnvironments } = useSettingsScope();
  const unavailable =
    scope.kind === "unavailable" ? (
      <SettingsPageContainer>
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-muted-foreground">{translate(scope.message)}</p>
          {value.machine || value.checkout ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => selectScope(selectEnvironmentAxis(value, ALL_ENVIRONMENTS_VALUE))}
            >
              <LayersIcon />
              {translate("Show all environments")}
            </Button>
          ) : null}
        </div>
      </SettingsPageContainer>
    ) : null;
  // Keep the panel mounted so it can follow members when regrouping changes the project key.
  const projectScope =
    scope.kind === "project" ||
    scope.kind === "checkout" ||
    (scope.kind === "unavailable" &&
      (scope.reason === "project-missing" || scope.reason === "checkout-missing"));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {value.project && projectScope ? (
        <ProjectSettingsPanel
          projectKey={value.project}
          environmentId={value.machine ? EnvironmentId.make(value.machine) : null}
          checkoutKey={value.checkout ?? null}
          unavailable={unavailable}
        />
      ) : unavailable ? (
        unavailable
      ) : (
        <SettingsPageContainer>
          <NewProjectSettings />
          <SettingsSection
            id="section-workspace-index"
            title={locale === "zh-CN" ? "发现已有项目" : "Discover existing projects"}
          >
            {connectedEnvironments.length ? (
              connectedEnvironments.map((environment) => (
                <ProjectDirectoryScan
                  key={environment.environmentId}
                  environmentId={environment.environmentId}
                  label={environment.label}
                  base={environment.serverConfig?.settings.addProjectBaseDirectory ?? ""}
                />
              ))
            ) : (
              <p className="px-4 py-3">
                {locale === "zh-CN" ? "请先连接环境。" : "Connect an environment first."}
              </p>
            )}
          </SettingsSection>
          <SettingsScopeNotice inline target="project">
            {locale === "zh-CN"
              ? "选择项目，管理它的文件夹和设置。"
              : "Choose a project to manage its folders and settings."}
          </SettingsScopeNotice>
        </SettingsPageContainer>
      )}
    </div>
  );
}
