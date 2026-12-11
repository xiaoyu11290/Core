import { setSidebarDragImage } from "./sidebarDragImage";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import {
  CircleAlertIcon,
  MessageCircleQuestionMarkIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderOpenIcon,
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
import { SidebarWorkingRing } from "./SidebarWorkingRing";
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
  onTogglePinned,
  editProject,
  revealFolder,
  conversationCount,
  isMobile,
  rowId,
  active,
  activityLabel,
  jumpHint,
  openMain,
  newConversation,
  drafts,
  hasDraft,
  draggedProject,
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
  onTogglePinned?: (() => void) | undefined;
  editProject: () => void;
  revealFolder?: (() => void) | undefined;
  conversationCount: number;
  isMobile: boolean;
  rowId: string;
  active: boolean;
  activityLabel: ReturnType<typeof projectActivityLabel>;
  jumpHint: string | undefined;
  openMain: () => void;
  newConversation: () => void;
  drafts: ReactNode;
  hasDraft: boolean;
  onDragStart?: (() => void) | undefined;
  onDragEnd: () => void;
  draggedProject: string | null;
  onDrop: (source: string, edge: "before" | "after") => void;
  onReorderConversation: (source: string, target: string) => void;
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
  const draggedConversation = useRef<string | null>(null);
  const [dropEdge, setDropEdge] = useState<"before" | "after" | null>(null);
  const dropPosition = (row: HTMLElement, y: number) => {
    const bounds = row.getBoundingClientRect();
    return y < bounds.top + bounds.height / 2 ? "before" : "after";
  };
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
  const Folder = expanded && hasChildren ? FolderOpenIcon : FolderIcon;
  const folderIcon = <Folder className="size-4" strokeWidth={1.6} />;
  return (
    <Collapsible
      render={<nav data-project-chat-directory="" aria-label={label} />}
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
          data-drop-edge={
            draggedProject && draggedProject !== project.physicalProjectKey ? dropEdge : undefined
          }
          data-current={active || undefined}
          onPointerEnter={(event) => {
            if (project.isScratch || draggedProject || event.pointerType !== "mouse") return;
            cancelHover();
            hoverTimer.current = setTimeout(() => setCard((current) => current ?? "hover"), 320);
          }}
          onPointerLeave={(event) => {
            if (!project.isScratch && event.pointerType === "mouse") leaveCard();
          }}
          className={cn(
            "group/project relative hover-feedback flex min-w-0 items-center rounded-md px-1",
            active
              ? "core-directory-selected"
              : "hover:bg-sidebar-row-hover has-[:focus-visible]:bg-sidebar-row-hover",
          )}
          draggable={!!onDragStart || !!mainThread}
          onDragStart={(event) => {
            closeCard();
            setSidebarDragImage(event.dataTransfer, event.currentTarget, label);
            event.dataTransfer.effectAllowed = "copyMove";
            if (onDragStart)
              event.dataTransfer.setData("application/x-core-project", project.physicalProjectKey);
            if (mainThread) setThreadContextDragData(event.dataTransfer, mainThread);
            onDragStart?.();
          }}
          onDragOver={(event) => {
            if (
              onDragStart &&
              draggedProject !== project.physicalProjectKey &&
              event.dataTransfer.types.includes("application/x-core-project")
            ) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropEdge(dropPosition(event.currentTarget, event.clientY));
            }
          }}
          onDragLeave={(event) => {
            if (
              !(event.relatedTarget instanceof Node) ||
              !event.currentTarget.contains(event.relatedTarget)
            )
              setDropEdge(null);
          }}
          onDragEnd={() => {
            setDropEdge(null);
            onDragEnd();
          }}
          onDrop={(event) => {
            if (event.dataTransfer.types.includes("application/x-core-project")) {
              event.preventDefault();
              setDropEdge(null);
              onDrop(
                event.dataTransfer.getData("application/x-core-project"),
                dropPosition(event.currentTarget, event.clientY),
              );
            }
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
              aria-current={active ? "page" : undefined}
              aria-description={t("sidebar.openProjectChat", { name: label })}
              data-sidebar-row={rowId}
              disabled={!mainBound && !canOpenNew}
              className={cn(
                "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-start text-sm font-medium focus-visible:outline-ring",
                !hasChildren && "ps-6",
                active ? "text-sidebar-foreground" : "text-sidebar-foreground/85",
              )}
              onClick={() => {
                closeCard();
                openMain();
              }}
            >
              <span
                aria-hidden
                data-slot="project-monogram"
                className="flex size-4 shrink-0 items-center justify-center text-sidebar-muted-foreground"
              >
                {folderIcon}
              </span>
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
              {jumpHint && <Kbd aria-hidden>{jumpHint}</Kbd>}
            </button>
          )}
          <div
            data-project-actions=""
            className={cn(
              "flex shrink-0 items-center",
              !project.isScratch &&
                card === null &&
                "opacity-0 group-hover/project:opacity-100 group-focus-within/project:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            {!project.isScratch && (
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-xs"
                    data-sidebar-action-for={rowId}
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
        {card !== null && !project.isScratch && (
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
