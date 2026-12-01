import { translateWebSource } from "../../i18n/messages";
import { useI18n } from "../../i18n/WebI18nContext";
import { EnvironmentId } from "@t3tools/contracts";
import { LayersIcon } from "lucide-react";

import { useEnvironments } from "../../state/environments";
import { ProjectDirectoryScan } from "./ProjectDirectoryScan";
import { Button } from "../ui/button";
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
  const { environments } = useEnvironments();
  const { search: value, scope, selectScope } = useSettingsScope();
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
          <SettingsSection title={locale === "zh-CN" ? "扫描项目" : "Scan projects"}>
            {environments
              .filter((env) => !value.machine || env.environmentId === value.machine)
              .map((env) => (
                <ProjectDirectoryScan
                  key={env.environmentId}
                  environmentId={env.environmentId}
                  label={env.label}
                  base={env.serverConfig?.settings.addProjectBaseDirectory ?? ""}
                />
              ))}
          </SettingsSection>
          <SettingsScopeNotice inline target="project">
            {translate("Choose a project to manage its name, icon, checkouts and actions.")}
          </SettingsScopeNotice>
        </SettingsPageContainer>
      )}
    </div>
  );
}
