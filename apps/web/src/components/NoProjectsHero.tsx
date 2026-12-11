import { workspaceAreaProps } from "../lib/workspaceFocus";
import { Link } from "@tanstack/react-router";
import { useSettingsProjectGroups } from "./settings/useSettingsProjectGroups";
import { FolderPlusIcon, SquarePenIcon } from "lucide-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useState } from "react";
import { useScratchProject } from "../hooks/useScratchProject";
import { welcomeAgentState } from "../onboarding/welcomePage.logic";
import {
  useEnvironment,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useEnvironmentScope } from "../state/session";

import { openCommandPalette } from "../commandPaletteBus";
import { isElectron } from "../env";
import { Button } from "./ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { SidebarInset } from "./ui/sidebar";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { useI18n } from "../i18n/WebI18nContext";

export function NoProjectsHero() {
  const { t } = useI18n();
  const archived = useSettingsProjectGroups().filter((group) => group.archived && !group.isScratch);
  const { scratchEnvironmentId, startScratchThread } = useScratchProject();
  const host = scratchEnvironmentId(null);
  const primary = usePrimaryEnvironmentId();
  const environment = useEnvironment(host);
  const providers = useEnvironmentProviders();
  const canOperate = useEnvironmentScope(host, AuthOrchestrationOperateScope);
  const [starting, setStarting] = useState(false);
  const offerChat =
    host &&
    canOperate &&
    providers
      .get(host)
      ?.some(
        (provider) => welcomeAgentState(provider, environment?.serverConfig?.settings) === "ready",
      );
  const contentArea = workspaceAreaProps("home", 1, t("common.home"));
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        {/* The desktop window only moves where CSS opts in, so keep a titlebar strip. */}
        {isElectron ? <WorkspacePageHeader electron /> : null}
        <Empty size="hero" className="flex-1">
          <div className="w-full max-w-lg px-8 py-12">
            <EmptyHeader className="max-w-none">
              <img src="/apple-touch-icon.png" width={56} height={56} alt="Core" className="mb-3" />
              <EmptyTitle>
                {offerChat
                  ? t("home.chooseMode")
                  : archived.length
                    ? t("home.openProjectTitle")
                    : t("home.firstProjectTitle")}
              </EmptyTitle>
              <EmptyDescription>
                {offerChat ? t("home.chooseModeHint") : t("home.projectWorkspaceHint")}
              </EmptyDescription>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {offerChat && host && (
                  <Button
                    disabled={starting}
                    onClick={() => {
                      setStarting(true);
                      void startScratchThread(host).finally(() => setStarting(false));
                    }}
                  >
                    <SquarePenIcon />
                    {t("home.startChat")}
                    {host !== primary && environment && (
                      <span className="max-w-32 truncate">· {environment.label}</span>
                    )}
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => openCommandPalette({ open: "add-project" })}
                >
                  <FolderPlusIcon className="size-4" />
                  {t("home.addProject")}
                </Button>
              </div>
              <Button size="sm" variant="ghost-muted" render={<Link to="/welcome" />}>
                {t("home.gettingStarted")}
              </Button>
              {archived.length > 0 && (
                <details className="mt-4 text-sm">
                  <summary className="cursor-pointer">
                    {t("home.archivedProjectCount", { count: archived.length })}
                  </summary>
                  {archived.map((group) => (
                    <Link
                      key={group.projectKey}
                      className="block py-1 underline"
                      to="/settings/projects"
                      search={{ project: group.projectKey }}
                    >
                      {group.displayName}
                    </Link>
                  ))}
                </details>
              )}
            </EmptyHeader>
          </div>
        </Empty>
      </div>
    </SidebarInset>
  );
}
