import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import {
  CircleAlertIcon,
  HourglassIcon,
  MessageCircleQuestionMarkIcon,
  ChevronRightIcon,
  FolderOpenIcon,
  PinIcon,
  PlusIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { useEnvironmentScope } from "../../state/session";
import { resolveProjectExpanded, useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Kbd } from "../ui/kbd";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { setThreadContextDragData } from "../chat/threadContextDrag";
import { SidebarWorkingRing } from "./SidebarWorkingRing";
import { ProjectFavicon } from "../ProjectFavicon";
import { type projectActivityLabel, taskPageSize } from "./projectTaskState";

function conversationRowKey(target: EventTarget | null) {
  return target instanceof Element
    ? (target.closest<HTMLElement>("[data-thread-item]")?.dataset.threadItem ?? null)
    : null;
}

export function ProjectWorkspaceNavigation({
  project,
  conversations,
  moreCount,
  showMore,
  projectThreads,
  label,
  mainBound,
  mainThread,
  pinned,
  onUnpin,
  rowId,
  active,
  activityLabel,
  jumpHint,
  openMain,
  newConversation,
  actions,
  drafts,
  hasDraft,
  onDragStart,
  onDragEnd,
  onDrop,
  renderRow,
  onReorderConversation,
}: {
  project: SidebarProjectGroupMember;
  conversations: readonly EnvironmentThreadShell[];
  moreCount: number;
  showMore: () => void;
  projectThreads: readonly EnvironmentThreadShell[];
  label: string;
  mainBound: boolean;
  mainThread?: EnvironmentThreadShell | undefined;
  pinned?: boolean;
  onUnpin?: (() => void) | undefined;
  rowId: string;
  active: boolean;
  activityLabel: ReturnType<typeof projectActivityLabel>;
  jumpHint: string | undefined;
  openMain: () => void;
  newConversation: () => void;
  actions: ReactNode;
  drafts: ReactNode;
  hasDraft: boolean;
  onDragStart?: (() => void) | undefined;
  onDragEnd: () => void;
  onDrop: () => void;
  onReorderConversation: (source: string, target: string) => void;
  renderRow: (thread: EnvironmentThreadShell) => ReactNode;
}) {
  const draggedConversation = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState(false);
  const { locale, t } = useI18n();
  const copy = (source: string) => translateWebSource(locale, source);
  const canRead = useEnvironmentScope(project.environmentId, AuthOrchestrationReadScope);
  const canOpenNew = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  const expanded = useUiStateStore((state) =>
    resolveProjectExpanded(state.projectExpandedById, [project.physicalProjectKey]),
  );
  const older = useOlderSettledShelf({
    scopes: [{ environmentId: project.environmentId, projectIds: [project.id] }],
    expanded: canRead && expanded,
    visibleCount: taskPageSize,
  });
  useOlderSettledShelfGrowth(older, projectThreads);
  const unloaded = older.unloadedCount(projectThreads);
  const more =
    unloaded > 0 && older.environments.get(project.environmentId)?.pages.frontier != null;

  const hasChildren = conversations.length > 0 || hasDraft || unloaded > 0;
  if (!canRead) return null;
  const folderIcon =
    project.projectIcon || project.faviconPath ? (
      <ProjectFavicon project={project} className="size-4" fallbackIcon={FolderOpenIcon} />
    ) : (
      <FolderOpenIcon className="size-4" strokeWidth={1.6} />
    );
  return (
    <Collapsible
      render={<nav data-project-chat-directory="" aria-label={label} />}
      open={expanded}
      onOpenChange={(open) =>
        useUiStateStore.getState().setProjectExpanded(project.physicalProjectKey, open)
      }
      className={cn("min-w-0", project.isScratch && "mt-4")}
    >
      <div
        className={cn(
          "group/project flex min-w-0 items-center rounded-lg px-1 hover:bg-sidebar-row-hover motion-safe:transition-colors motion-safe:duration-150",
          active && "core-directory-selected",
          dropTarget && "ring-1 ring-inset ring-primary/50 bg-sidebar-row-hover",
        )}
        draggable={!!onDragStart || !!mainThread}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          if (onDragStart)
            event.dataTransfer.setData("application/x-core-project", project.physicalProjectKey);
          if (mainThread) setThreadContextDragData(event.dataTransfer, mainThread);
          onDragStart?.();
        }}
        onDragOver={(event) => {
          if (onDragStart && event.dataTransfer.types.includes("application/x-core-project")) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropTarget(true);
          }
        }}
        onDragLeave={(event) => {
          if (
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          )
            setDropTarget(false);
        }}
        onDragEnd={() => {
          setDropTarget(false);
          onDragEnd();
        }}
        onDrop={(event) => {
          if (event.dataTransfer.types.includes("application/x-core-project")) {
            event.preventDefault();
            setDropTarget(false);
            onDrop();
          }
        }}
      >
        {hasChildren && (
          <CollapsibleTrigger
            aria-label={t(expanded ? "sidebar.collapseChats" : "sidebar.expandChats", {
              name: label,
            })}
            data-sidebar-action-for={project.isScratch ? undefined : rowId}
            data-sidebar-row={project.isScratch ? rowId : undefined}
            className={cn(
              "group/disclosure relative flex h-8 shrink-0 items-center justify-center rounded-md text-sidebar-foreground/80 focus-visible:outline-ring",
              project.isScratch
                ? "min-w-0 flex-1 flex-row-reverse justify-end gap-1 px-2 text-xs font-medium text-sidebar-muted-foreground"
                : "w-6",
            )}
          >
            {!project.isScratch && (
              <span
                aria-hidden
                className="flex size-4 items-center justify-center group-hover/disclosure:opacity-0 group-focus-visible/disclosure:opacity-0"
              >
                {folderIcon}
              </span>
            )}
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 motion-safe:transition-transform motion-safe:duration-150",
                !project.isScratch &&
                  "absolute opacity-0 group-hover/disclosure:opacity-100 group-focus-visible/disclosure:opacity-100",
                expanded && "rotate-90",
              )}
            />
            {project.isScratch && <span className="truncate">{label}</span>}
          </CollapsibleTrigger>
        )}
        {project.isScratch && !hasChildren && (
          <span className="min-w-0 flex-1 truncate px-2 text-xs font-medium text-sidebar-muted-foreground">
            {label}
          </span>
        )}
        {!project.isScratch && (
          <button
            type="button"
            aria-current={active ? "page" : undefined}
            aria-description={t("sidebar.openProjectChat", { name: label })}
            data-sidebar-row={rowId}
            disabled={!mainBound && !canOpenNew}
            className={cn(
              "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left text-sm focus-visible:outline-ring",
              !hasChildren && "gap-2.5 ps-1",
              active
                ? "font-medium text-sidebar-foreground"
                : "font-normal text-sidebar-foreground/80",
            )}
            onClick={openMain}
          >
            {!hasChildren && (
              <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
                {folderIcon}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {activityLabel && (
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  {activityLabel === "sidebar.status.approval" ? (
                    <CircleAlertIcon
                      role="img"
                      aria-label={t(activityLabel)}
                      className="size-3.5 text-approval-foreground"
                    />
                  ) : activityLabel === "sidebar.status.projectQuestion" ||
                    activityLabel === "sidebar.status.projectChildQuestion" ? (
                    <MessageCircleQuestionMarkIcon
                      role="img"
                      aria-label={t(activityLabel)}
                      className="size-3.5 text-warning-foreground"
                    />
                  ) : activityLabel === "sidebar.status.projectWaiting" ? (
                    <HourglassIcon
                      role="img"
                      aria-label={t(activityLabel)}
                      className="size-3.5 text-sidebar-muted-foreground"
                    />
                  ) : (
                    <SidebarWorkingRing label={t(activityLabel)} />
                  )}
                </TooltipTrigger>
                <TooltipPopup side="top">{t(activityLabel)}</TooltipPopup>
              </Tooltip>
            )}
            {jumpHint && <Kbd aria-hidden>{jumpHint}</Kbd>}
          </button>
        )}
        {!project.isScratch && pinned && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            type="button"
            data-sidebar-action-for={rowId}
            aria-label={onUnpin ? t("project.unpinAction", { name: label }) : copy("Pinned")}
            title={onUnpin ? t("project.unpinAction", { name: label }) : copy("Pinned")}
            disabled={!onUnpin}
            onClick={onUnpin}
          >
            <PinIcon aria-hidden className="size-3" />
          </Button>
        )}
        <div className="relative flex shrink-0 items-center">
          <div
            className={cn(
              "flex items-center",
              !project.isScratch &&
                "opacity-0 group-hover/project:opacity-100 group-has-[:focus-visible]/project:opacity-100 pointer-coarse:opacity-100 motion-safe:transition-opacity",
            )}
          >
            {actions}
            {canOpenNew && (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                data-sidebar-action-for={rowId}
                aria-label={
                  project.isScratch
                    ? copy("New standalone chat")
                    : t("sidebar.newThreadInProject", { project: label })
                }
                title={
                  project.isScratch
                    ? copy("New standalone chat")
                    : t("sidebar.newThreadInProject", { project: label })
                }
                onClick={newConversation}
              >
                <PlusIcon aria-hidden />
              </Button>
            )}
          </div>
        </div>
      </div>
      {hasChildren && (
        <CollapsiblePanel inert={!expanded}>
          <ul
            className={cn("mb-1", !project.isScratch && "ps-4")}
            onDragStart={(event) => {
              draggedConversation.current = conversationRowKey(event.target);
            }}
            onDragEnd={() => {
              draggedConversation.current = null;
            }}
            onDragOver={(event) => {
              if (!draggedConversation.current || !conversationRowKey(event.target)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onDrop={(event) => {
              const source = draggedConversation.current;
              const target = conversationRowKey(event.target);
              draggedConversation.current = null;
              if (!source || !target) return;
              event.preventDefault();
              onReorderConversation(source, target);
            }}
          >
            {drafts}
            {conversations.map(renderRow)}
            {(moreCount > 0 || older.failed || older.loading || more) && (
              <li>
                <button
                  type="button"
                  disabled={!moreCount && older.loading}
                  className="flex h-7 w-full items-center rounded-md ps-9 pe-2 text-left text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover focus-visible:outline-ring"
                  onClick={() => {
                    if (moreCount > 0) showMore();
                    else if (older.failed) older.retry();
                    else
                      older.grow(
                        new Map([
                          [
                            project.environmentId,
                            (older.pages.get(project.environmentId) ?? 0) + 1,
                          ],
                        ]),
                      );
                  }}
                >
                  {moreCount > 0
                    ? t("sidebar.showMore", { count: moreCount })
                    : copy(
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
        </CollapsiblePanel>
      )}
    </Collapsible>
  );
}
