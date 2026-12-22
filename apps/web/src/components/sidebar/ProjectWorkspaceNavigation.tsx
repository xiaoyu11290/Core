import { ProjectArchiveButton } from "./ProjectArchiveButton";
import { useDirectoryReorder } from "./directoryReorder";
import { setSidebarDragImage } from "./sidebarDragImage";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import {
  CircleAlertIcon,
  MessageCircleQuestionMarkIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderOpenIcon,
  GripVerticalIcon,
  HouseIcon,
  PinIcon,
  EllipsisIcon,
  MessageCircleIcon,
  SettingsIcon,
  SquarePenIcon,
  PlusIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { useEnvironmentScope } from "../../state/session";
import { resolveProjectExpanded, useUiStateStore } from "../../uiStateStore";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Kbd } from "../ui/kbd";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import "./projectDirectory.css";
import { setThreadContextDragData } from "../chat/threadContextDrag";
import { hasUnseenCompletion, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { SidebarWorkingRing } from "./SidebarWorkingRing";
import { type projectActivityLabel, taskPageSize } from "./projectTaskState";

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
  onTogglePinned,
  onArchive,
  editProject,
  revealFolder,
  conversationCount,
  isMobile,
  rowId,
  rootKey,
  active,
  activityLabel,
  jumpHint,
  openMain,
  newConversation,
  drafts,
  hasDraft,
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
  onArchive?: (() => Promise<unknown>) | undefined;
  onTogglePinned?: (() => void) | undefined;
  editProject: () => void;
  revealFolder?: (() => void) | undefined;
  conversationCount: number;
  isMobile: boolean;
  rowId: string;
  rootKey: string | null;
  active: boolean;
  activityLabel: ReturnType<typeof projectActivityLabel>;
  jumpHint: string | undefined;
  openMain: () => void;
  newConversation: () => void;
  drafts: ReactNode;
  hasDraft: boolean;
  onReorderConversation: (source: string, target: string, edge: "before" | "after") => void;
  renderRow: (thread: EnvironmentThreadShell) => ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState<"hover" | "press" | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelHover = () => clearTimeout(hoverTimer.current);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Discard a pending hover when its project leaves the sidebar.
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  function leaveCard() {
    cancelHover();
    hoverTimer.current = setTimeout(
      () => setCard((current) => (current === "hover" ? null : current)),
      180,
    );
  }
  function closeCard() {
    cancelHover();
    setCard(null);
  }
  const conversationReorder = useDirectoryReorder("conversation", onReorderConversation);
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

  const localVisit = useUiStateStore((state) =>
    rootKey && mainThread?.lastVisitedAt === undefined
      ? state.threadLastVisitedAtById[rootKey]
      : undefined,
  );
  const hasChildren = !project.isScratch || conversations.length > 0 || hasDraft || unloaded > 0;
  const headingActive = active && !expanded;
  const mainWorking =
    expanded &&
    (activityLabel === "sidebar.status.working" ||
      activityLabel === "sidebar.status.projectWaiting");
  const unread =
    expanded &&
    !mainWorking &&
    !active &&
    mainThread?.latestRun?.status === "completed" &&
    !mainThread.archivedAt &&
    !mainThread.deletedAt &&
    hasUnseenCompletion({
      ...mainThread,
      lastVisitedAt: resolveThreadLastVisitedAt(mainThread.lastVisitedAt, localVisit),
    });
  const mainStatus = mainWorking ? t(activityLabel) : unread ? t("sidebar.status.done") : undefined;
  function enterMain() {
    closeCard();
    openMain();
  }
  if (!canRead) return null;
  const Folder = expanded && hasChildren ? FolderOpenIcon : FolderIcon;
  const folderIcon = <Folder className="size-4" strokeWidth={1.65} />;
  return (
    <Collapsible
      render={
        <nav
          data-project-chat-directory=""
          data-reorder-project={project.isScratch ? undefined : project.physicalProjectKey}
          data-order-group={pinned ? "pinned" : "regular"}
          aria-label={label}
        />
      }
      open={expanded}
      onOpenChange={(open) =>
        useUiStateStore.getState().setProjectExpanded(project.physicalProjectKey, open)
      }
      className={cn("min-w-0", project.isScratch && "mt-4")}
    >
      <Popover
        open={card !== null}
        onOpenChange={(next, event) => {
          cancelHover();
          if (event.reason === "trigger-press" && card === "hover") setCard("press");
          else setCard(next ? "press" : null);
        }}
      >
        <div
          ref={rowRef}
          data-project-heading=""
          data-current={headingActive || undefined}
          className={cn(
            "group/project relative hover-feedback flex min-w-0 items-center rounded-md px-1",
            headingActive
              ? "core-directory-selected"
              : "hover:bg-sidebar-row-hover has-[:focus-visible]:bg-sidebar-row-hover",
          )}
          draggable={!project.isScratch || !!mainThread}
          onDragStart={(event) => {
            closeCard();
            setSidebarDragImage(event.dataTransfer, event.currentTarget, label);
            event.dataTransfer.effectAllowed = "copyMove";
            if (!project.isScratch)
              event.dataTransfer.setData("application/x-core-project", project.physicalProjectKey);
            if (mainThread) setThreadContextDragData(event.dataTransfer, mainThread);
          }}
        >
          {hasChildren && (
            <CollapsibleTrigger
              aria-label={t(expanded ? "sidebar.collapseChats" : "sidebar.expandChats", {
                name: label,
              })}
              data-sidebar-action-for={project.isScratch ? undefined : rowId}
              data-sidebar-disclosure-for={project.isScratch ? undefined : rowId}
              data-sidebar-row={project.isScratch ? rowId : undefined}
              className={cn(
                "group/disclosure relative flex h-9 shrink-0 items-center justify-center rounded-md text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-ring",
                project.isScratch
                  ? "min-w-0 flex-1 flex-row-reverse justify-end gap-1 px-2 text-xs font-medium text-sidebar-muted-foreground"
                  : "w-5",
              )}
            >
              <ChevronRightIcon
                aria-hidden
                data-directory-chevron=""
                className={cn("size-3 shrink-0", expanded && "rotate-90")}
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
              aria-current={headingActive ? "page" : undefined}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              aria-description={t("sidebar.openProjectChat", { name: label })}
              data-sidebar-row={rowId}
              disabled={!mainBound && !canOpenNew}
              className={cn(
                "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-start text-sm font-medium focus-visible:outline-ring",
                headingActive ? "text-foreground" : "text-sidebar-foreground",
              )}
              onClick={enterMain}
            >
              <span
                aria-hidden
                data-slot="project-monogram"
                className="flex size-4 shrink-0 items-center justify-center text-sidebar-muted-foreground"
              >
                {folderIcon}
                <GripVerticalIcon className="size-4" data-project-grip="" />
              </span>
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {activityLabel && !mainWorking && (
                <Tooltip>
                  <TooltipTrigger render={<span className="inline-flex" />}>
                    {activityLabel === "sidebar.status.approval" ? (
                      <CircleAlertIcon
                        role="img"
                        aria-label={t(activityLabel)}
                        className="size-3.5 text-approval-foreground"
                      />
                    ) : activityLabel === "sidebar.status.projectQuestion" ||
                      activityLabel === "sidebar.status.projectChildQuestion" ||
                      activityLabel === "audit6.needsInput" ? (
                      <MessageCircleQuestionMarkIcon
                        role="img"
                        aria-label={t(activityLabel)}
                        className="size-3.5 text-warning-foreground"
                      />
                    ) : (
                      <SidebarWorkingRing label={t(activityLabel)} />
                    )}
                  </TooltipTrigger>
                  <TooltipPopup side="top">{t(activityLabel)}</TooltipPopup>
                </Tooltip>
              )}
              {!expanded && jumpHint && <Kbd aria-hidden>{jumpHint}</Kbd>}
            </button>
          )}
          <div
            data-project-actions=""
            data-reveal={!project.isScratch && card === null ? "" : undefined}
            className={cn(
              "flex shrink-0 items-center",
              !project.isScratch &&
                card === null &&
                "opacity-0 group-hover/project:opacity-100 group-focus-within/project:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            {!project.isScratch && onArchive && (
              <ProjectArchiveButton
                rowId={rowId}
                name={label}
                archived={false}
                onArchive={() => {
                  closeCard();
                  return onArchive();
                }}
              />
            )}
            {!project.isScratch && (
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-xs"
                    data-sidebar-action-for={rowId}
                    onPointerEnter={(event) => {
                      if (event.buttons !== 0 || event.pointerType !== "mouse") return;
                      cancelHover();
                      hoverTimer.current = setTimeout(
                        () => setCard((current) => current ?? "hover"),
                        320,
                      );
                    }}
                    onPointerLeave={(event) => {
                      if (event.pointerType === "mouse") leaveCard();
                    }}
                    aria-label={copy("Project actions")}
                  />
                }
              >
                <EllipsisIcon aria-hidden />
              </PopoverTrigger>
            )}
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
                {project.isScratch ? <PlusIcon aria-hidden /> : <SquarePenIcon aria-hidden />}
              </Button>
            )}
          </div>
        </div>
        {!project.isScratch && (
          <PopoverPopup
            side={isMobile ? "bottom" : "right"}
            align="start"
            sideOffset={6}
            anchor={rowRef}
            onPointerEnter={cancelHover}
            onPointerLeave={(event) => {
              if (event.pointerType === "mouse") leaveCard();
            }}
            padding="compact"
            width="md"
            aria-label={label}
            initialFocus={false}
          >
            <div className="flex items-center gap-2 px-1 py-1">
              <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
              {onTogglePinned && (
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t(pinned ? "project.unpinAction" : "project.pinAction", {
                    name: label,
                  })}
                  aria-pressed={!!pinned}
                  onClick={onTogglePinned}
                >
                  <PinIcon aria-hidden className={cn("size-3.5", pinned && "fill-current")} />
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2 px-1 pb-2 text-sm text-muted-foreground">
              <MessageCircleIcon aria-hidden className="size-4 shrink-0" />
              {locale === "zh-CN"
                ? `${conversationCount} 个对话`
                : `${conversationCount} ${conversationCount === 1 ? "chat" : "chats"}`}
            </div>
            <div className="border-y border-border/70 py-1">
              {revealFolder ? (
                <button
                  type="button"
                  className="flex w-full items-start gap-2 rounded-md px-1 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-ring"
                  onClick={() => {
                    closeCard();
                    revealFolder();
                  }}
                >
                  <FolderOpenIcon
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 break-all">{project.workspaceRoot}</span>
                </button>
              ) : (
                <span className="flex items-start gap-2 px-1 py-1.5 text-sm">
                  <FolderIcon
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 break-all">{project.workspaceRoot}</span>
                </span>
              )}
            </div>
            <button
              type="button"
              className="mt-1 flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-sm hover:bg-muted focus-visible:outline-ring"
              onClick={() => {
                closeCard();
                editProject();
              }}
            >
              <SettingsIcon aria-hidden className="size-4 text-muted-foreground" />
              {copy("Edit project")}
            </button>
          </PopoverPopup>
        )}
      </Popover>
      {hasChildren && (
        <CollapsiblePanel inert={!expanded}>
          <ul
            data-project-children={project.isScratch ? undefined : ""}
            className={cn("mb-1", !project.isScratch && "relative ps-5")}
            {...conversationReorder}
          >
            {!project.isScratch && (
              <li>
                <button
                  type="button"
                  data-project-main=""
                  data-sidebar-row={rootKey ?? `${rowId}:main`}
                  data-sidebar-parent={rowId}
                  aria-current={active && expanded ? "page" : undefined}
                  aria-label={t("projectActivity.manager")}
                  aria-description={mainStatus}
                  disabled={!mainBound && !canOpenNew}
                  onClick={enterMain}
                  className={cn(
                    "hover-feedback flex h-8 w-full items-center gap-2 rounded-lg ps-3 pe-2.5 text-start text-sm text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50",
                    active
                      ? "core-directory-selected font-medium"
                      : "hover:bg-sidebar-row-hover focus-visible:bg-sidebar-row-hover",
                  )}
                >
                  <HouseIcon aria-hidden className="size-4 shrink-0" strokeWidth={1.65} />
                  <span className="min-w-0 flex-1 truncate">{t("projectActivity.manager")}</span>
                  {mainStatus && (
                    <Tooltip>
                      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
                        {mainWorking ? (
                          <SidebarWorkingRing label={mainStatus} />
                        ) : (
                          <span
                            role="img"
                            aria-label={mainStatus}
                            className="size-1.5 rounded-full bg-success"
                          />
                        )}
                      </TooltipTrigger>
                      <TooltipPopup side="top">{mainStatus}</TooltipPopup>
                    </Tooltip>
                  )}
                  {jumpHint && <Kbd aria-hidden>{jumpHint}</Kbd>}
                </button>
              </li>
            )}
            {hasDraft && drafts}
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
