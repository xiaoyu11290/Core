import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { ChevronRightIcon, Globe2, PanelsTopLeft } from "lucide-react";
import { useId } from "react";

import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { isPreviewSupportedInRuntime } from "../../previewStateStore";
import { useRightPanelStore } from "../../rightPanelStore";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useEnvironmentSupportsServerBrowser } from "../../state/entities";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { useEnvironmentScope } from "../../state/session";
import { resolveProjectExpanded, useUiStateStore } from "../../uiStateStore";
import { dispatchPreviewAction } from "../preview/previewActionBus";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Button } from "../ui/button";
import { ProjectDiscussionRow } from "./ProjectDiscussionRow";
import { projectTaskState, taskPageSize } from "./projectTaskState";
import { projectWorkspaceTabs } from "./projectWorkspaceTabs";
import type { SidebarProviderEntry } from "./SidebarThreadRow";

export function ProjectWorkspaceNavigation({
  project,
  conversations,
  providerEntries,
  center,
  jumpLabels,
  revealActiveRow,
  onNavigate,
  onOpenPanel,
}: {
  project: SidebarProjectGroupMember;
  conversations: readonly EnvironmentThreadShell[];
  providerEntries: ReadonlyMap<string, SidebarProviderEntry>;
  center: ScopedThreadRef | null;
  jumpLabels: ReadonlyMap<string, string> | null;
  revealActiveRow: (row: HTMLElement | null, key: string) => (() => void) | undefined;
  onNavigate: (ref: ScopedThreadRef) => void;
  onOpenPanel: () => void;
}) {
  const { locale } = useI18n();
  const copy = (source: string) => translateWebSource(locale, source);
  const canRead = useEnvironmentScope(project.environmentId, AuthOrchestrationReadScope);
  const expanded = useUiStateStore((state) =>
    resolveProjectExpanded(state.projectExpandedById, [project.physicalProjectKey]),
  );
  const listId = useId();
  const dates = {
    short: new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }),
    full: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }),
  };
  const older = useOlderSettledShelf({
    scopes: [{ environmentId: project.environmentId, projectIds: [project.id] }],
    expanded: canRead && expanded,
    visibleCount: taskPageSize,
  });
  useOlderSettledShelfGrowth(older, conversations);
  const more =
    older.unloadedCount(conversations) > 0 &&
    older.environments.get(project.environmentId)?.pages.frontier != null;
  const byId = new Map(conversations.map((thread) => [thread.id, thread]));
  if (!canRead) return null;
  return (
    <nav aria-label={copy("Project conversations")} className="min-w-0">
      <div className="mb-1 flex min-w-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-left text-xs font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-ring"
          onClick={() =>
            useUiStateStore.getState().setProjectExpanded(project.physicalProjectKey, !expanded)
          }
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0", expanded && "rotate-90")}
          />
          <span className="truncate">{copy("Project conversations")}</span>
        </button>
        {center && <ProjectWorkspaceShortcuts threadRef={center} onOpen={onOpenPanel} />}
      </div>
      <ul id={listId} hidden={!expanded} className="space-y-px">
        {expanded &&
          conversations.map((thread) => {
            const ref = scopeThreadRef(project.environmentId, thread.id);
            const key = scopedThreadKey(ref);
            return (
              <ProjectDiscussionRow
                key={thread.id}
                compact
                discussion={{
                  thread,
                  state: projectTaskState(thread),
                  forkParentTitle:
                    thread.lineage.relationshipToParent === "fork" && thread.lineage.parentThreadId
                      ? byId.get(thread.lineage.parentThreadId)?.title
                      : undefined,
                }}
                provider={providerEntries.get(
                  thread.modelSelection?.instanceId ?? thread.providerInstanceId,
                )}
                dates={dates}
                selected={thread.id === center?.threadId}
                jumpLabel={jumpLabels?.get(key)}
                revealRef={
                  thread.id === center?.threadId ? (row) => revealActiveRow(row, key) : undefined
                }
                onOpen={() => onNavigate(ref)}
              />
            );
          })}
        {expanded && (older.failed || older.loading || more) && (
          <li>
            <button
              type="button"
              disabled={older.loading}
              className="flex h-7 w-full items-center rounded-md px-2.5 text-left text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover focus-visible:outline-ring"
              onClick={() => {
                if (older.failed) older.retry();
                else
                  older.grow(
                    new Map([
                      [project.environmentId, (older.pages.get(project.environmentId) ?? 0) + 1],
                    ]),
                  );
              }}
            >
              {copy(
                older.failed
                  ? "Retry loading older discussions"
                  : older.loading
                    ? "Loading older discussions…"
                    : "Load older discussions",
              )}
            </button>
          </li>
        )}
      </ul>
    </nav>
  );
}

function ProjectWorkspaceShortcuts({
  threadRef,
  onOpen,
}: {
  threadRef: ScopedThreadRef;
  onOpen: () => void;
}) {
  const { locale } = useI18n();
  const canBrowse = useEnvironmentScope(threadRef.environmentId, AuthPreviewOperateScope);
  const serverBrowser = useEnvironmentSupportsServerBrowser(threadRef.environmentId);
  const label = translateWebSource(locale, "Project workspace");
  return (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="icon-xs" aria-label={label} title={label} />}
      >
        <PanelsTopLeft aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        {(["threads", "context", "views"] as const).map((view) => {
          const { Icon, label } = projectWorkspaceTabs[view];
          return (
            <MenuItem
              key={view}
              onClick={() => {
                useRightPanelStore.getState().openProjectView(threadRef, view);
                onOpen();
              }}
            >
              <Icon aria-hidden />
              {translateWebSource(locale, label)}
            </MenuItem>
          );
        })}
        {canBrowse && (serverBrowser || isPreviewSupportedInRuntime()) && (
          <MenuItem
            onClick={() => {
              dispatchPreviewAction("open-panel");
              onOpen();
            }}
          >
            <Globe2 aria-hidden />
            {translateWebSource(locale, "Open browser")}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}
