import { workspaceAreaProps } from "../lib/workspaceFocus";
import { Link } from "@tanstack/react-router";
import { useSettingsProjectGroups } from "./settings/useSettingsProjectGroups";
import { FolderPlusIcon } from "lucide-react";

import { openCommandPalette } from "../commandPaletteBus";
import { isElectron } from "../env";
import { Button } from "./ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { SidebarInset } from "./ui/sidebar";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { useI18n } from "../i18n/WebI18nContext";

export function NoProjectsHero() {
  const { t, locale } = useI18n();
  const archived = useSettingsProjectGroups().filter((group) => group.archived && !group.isScratch);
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
                {archived.length ? t("home.openProjectTitle") : t("home.firstProjectTitle")}
              </EmptyTitle>
              <EmptyDescription>{t("home.projectWorkspaceHint")}</EmptyDescription>
              <div className="mt-6 flex justify-center gap-2">
                <Button size="sm" onClick={() => openCommandPalette({ open: "add-project" })}>
                  <FolderPlusIcon className="size-4" />
                  {t("home.addProject")}
                </Button>
                <Button size="sm" variant="ghost-muted" render={<Link to="/welcome" />}>
                  {locale === "zh-CN" ? "新手引导" : "Getting started"}
                </Button>
              </div>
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
