import { useAtomValue } from "@effect/atom-react";
import {
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
} from "../../providerInstances";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { projectModelName } from "../../deepSeekHarness";
import { useEnvironmentProviders } from "../../state/environments";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { ThreadContextUsage } from "./ThreadContextUsage";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ProjectMemoryLibrary } from "./ProjectMemoryLibrary";
import { useEnvironmentScope } from "../../state/session";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ArchiveIcon, BookOpenIcon, MessageSquareIcon } from "lucide-react";
import {
  projectTaskGroups,
  projectTaskState,
  projectTaskTones,
  compareProjectTasks,
  type TaskFilter,
} from "./projectTaskState";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isAdoptedProjectConversation,
  AuthSettingsWriteScope,
  AuthOrchestrationOperateScope,
  type ContextMenuSource,
  type ThreadId,
  type ProjectId,
  type EnvironmentId,
  type ProjectCoordinator,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useCoreProject } from "../../hooks/useCoreProject";
import { GitBranchIcon, EllipsisIcon, MoonIcon, SunIcon } from "lucide-react";
import { useQuietThreadShells } from "../../state/entities";
import { useThreadActions, formatThreadActionError } from "../../hooks/useThreadActions";
import { useArchiveThreadWithConfirmation } from "../../hooks/useArchiveThreadWithConfirmation";
import { useI18n } from "../../i18n/WebI18nContext";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { toastManager } from "../ui/toast";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import { cn, randomUUID } from "../../lib/utils";
import { TaskStatusDot } from "./TaskStatusDot";
import { threadFamilies } from "../../state/threads";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { Fragment, useEffect, useState } from "react";

import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

interface ProjectProps {
  project: SidebarProjectGroupMember;
  threads: ReadonlyArray<EnvironmentThreadShell>;
  navigate: (ref: ScopedThreadRef) => Promise<unknown>;
}
const field = "w-full rounded-md border border-input bg-background px-2.5 py-2 text-sm";

function projectThreads({
  project,
  threads,
}: {
  project: Pick<SidebarProjectGroupMember, "id" | "environmentId">;
  threads: ProjectProps["threads"];
}) {
  return threads.filter(
    (thread) =>
      thread.environmentId === project.environmentId &&
      thread.projectId === project.id &&
      !thread.deletedAt &&
      !thread.archivedAt,
  );
}

export function CoordinatorSettings(
  props: ProjectProps & {
    config?: ProjectCoordinator | undefined;
    openMenu: (position: { x: number; y: number }, source: ContextMenuSource) => void;
  },
) {
  const enter = useCoreProject(props.navigate);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const rootId = props.config?.rootThreadId;
  const writable = useEnvironmentScope(props.project.environmentId, AuthSettingsWriteScope);
  return (
    <>
      {props.config?.enabled ? (
        <div className="flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="项目记忆"
            title="项目记忆"
            onClick={() => setMemoryOpen(true)}
          >
            <BookOpenIcon />
          </Button>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="项目操作"
                  aria-haspopup="menu"
                  onClick={(event) => {
                    const box = event.currentTarget.getBoundingClientRect();
                    props.openMenu(
                      { x: box.left, y: box.bottom },
                      event.detail === 0 ? "keyboard" : "mouse",
                    );
                  }}
                />
              }
            >
              <EllipsisIcon />
            </TooltipTrigger>
            <TooltipPopup>项目操作</TooltipPopup>
          </Tooltip>
        </div>
      ) : (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => void enter(props.project.environmentId, props.project.id)}
        >
          <GitBranchIcon />
          打开项目主会话
        </Button>
      )}
      {memoryOpen && (
        <Dialog open onOpenChange={setMemoryOpen}>
          <DialogPopup className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{props.project.title} · 项目记忆</DialogTitle>
            </DialogHeader>
            <p className="px-6 text-xs text-muted-foreground">
              Core 自动整理项目决定和任务回报。点开条目可查看原对话。
            </p>
            <DialogPanel className="max-h-[min(70dvh,38rem)] overflow-auto">
              <div className="space-y-3">
                {props.config?.instructions && (
                  <p className="text-sm">{props.config.instructions}</p>
                )}
                {rootId && props.config && (
                  <ProjectMemoryLibrary
                    project={props.project}
                    config={props.config}
                    rootId={rootId}
                    writable={writable}
                    navigate={props.navigate}
                    onNavigate={() => setMemoryOpen(false)}
                  />
                )}
                {rootId && writable && (
                  <details>
                    <summary className="cursor-pointer text-xs text-muted-foreground">
                      手动补充决定
                    </summary>
                    <SaveProjectDecision
                      environmentId={props.project.environmentId}
                      projectId={props.project.id}
                      threadId={rootId}
                    />
                  </details>
                )}
              </div>
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}

const taskRow =
  "relative flex w-full items-center gap-2.5 rounded-md py-1.5 pr-2 pl-2.5 text-left transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-current:bg-sidebar-row-active aria-current:shadow-xs";

export function ProjectChildrenPanel({
  project,
  rootId,
}: {
  project: Pick<SidebarProjectGroupMember, "id" | "environmentId">;
  rootId: ThreadId;
}) {
  const threads = useQuietThreadShells();
  const pageSize = 3;
  const { locale, t } = useI18n();
  const { archiveThread, settleThread, unsettleThread } = useThreadActions();
  const onArchive = useArchiveThreadWithConfirmation(archiveThread);
  async function onRestChange(ref: ScopedThreadRef, rest: boolean) {
    const result = rest ? await settleThread(ref) : await unsettleThread(ref);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result))
      toastManager.add({
        type: "error",
        title: rest ? "未能休眠子对话" : "未能唤醒子对话",
        description: formatThreadActionError(
          squashAtomCommandFailure(result),
          locale,
          t("common.error"),
        ),
      });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain older child conversations while this project's tree is expanded.
  useEffect(
    () => threadFamilies.mount(appAtomRegistry, project.environmentId, rootId),
    [project.environmentId, rootId],
  );
  const providers = useEnvironmentProviders().get(project.environmentId) ?? [];
  const settings = useAtomValue(
    serverEnvironment.configValueAtom(project.environmentId),
    (config) => config?.settings,
  );
  const providerEntries = deriveProviderInstanceEntries(providers);
  const providerById = new Map(
    (settings ? brandProviderInstanceEntries(providerEntries, settings) : providerEntries).map(
      (entry) => [entry.instanceId, entry],
    ),
  );

  function renderModelIcon(thread: EnvironmentThreadShell) {
    const provider = providerById.get(
      thread.modelSelection?.instanceId ?? thread.providerInstanceId,
    );
    return provider ? (
      <ProviderInstanceIcon
        driverKind={provider.driverKind}
        displayName={provider.displayName}
        acpRegistryAgentId={provider.acpRegistryAgentId}
        acpRegistryIconUrl={provider.acpRegistryIconUrl}
        size="compact"
        className="size-4"
        iconClassName="size-4"
      />
    ) : (
      <MessageSquareIcon className="size-3.5 text-muted-foreground" aria-hidden />
    );
  }
  const available = projectThreads({ project, threads });
  const root = scopeThreadRef(project.environmentId, rootId);
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [visibleLimit, setVisibleLimit] = useState(pageSize);
  const writable = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  const candidates = available.filter(
    (t) =>
      !t.lineage.sideChat &&
      ((t.lineage.parentThreadId === rootId && t.lineage.relationshipToParent === "subagent") ||
        isAdoptedProjectConversation(rootId, t)),
  );
  const archive = useArchivedThreadSnapshots(filter === "archived" ? [project.environmentId] : []);
  const archived = archive.snapshots.flatMap(({ environmentId, snapshot }) =>
    snapshot.threads
      .filter(
        (t) =>
          t.projectId === project.id &&
          t.id !== rootId &&
          !t.deletedAt &&
          !t.lineage.sideChat &&
          ((t.lineage.relationshipToParent === "subagent" && t.lineage.parentThreadId === rootId) ||
            isAdoptedProjectConversation(rootId, { ...t, archivedAt: null })),
      )
      .map((t) => presentThreadShell(environmentId, t)),
  );
  const byId = new Map(candidates.map((t) => [t.id, t]));
  const linked = available.filter((t) => t.id !== rootId && !t.lineage.sideChat && !byId.has(t.id));
  const ownerById = new Map<ThreadId, ThreadId>();
  const branchesByParent = new Map<ThreadId, EnvironmentThreadShell[]>();
  for (const thread of candidates) {
    let owner = thread;
    const visited = new Set<ThreadId>([thread.id]);
    while (owner.lineage.relationshipToParent === "fork" && owner.lineage.parentThreadId) {
      const parent = byId.get(owner.lineage.parentThreadId);
      if (!parent || visited.has(parent.id)) break;
      owner = parent;
      visited.add(parent.id);
    }
    ownerById.set(thread.id, owner.id);
    if (owner.id !== thread.id) {
      const branches = branchesByParent.get(owner.id);
      if (branches) branches.push(thread);
      else branchesByParent.set(owner.id, [thread]);
    }
  }
  const children = candidates
    .filter((t) => ownerById.get(t.id) === t.id)
    .map((thread) => ({ thread, state: projectTaskState(thread) }))
    .sort(compareProjectTasks);
  const older = useOlderSettledShelf({
    scopes: [{ environmentId: project.environmentId, projectIds: [project.id] }],
    expanded: true,
    visibleCount: visibleLimit,
  });
  useOlderSettledShelfGrowth(
    older,
    children.map(({ thread }) => thread),
  );
  const unloaded = older.unloadedCount(available);
  const selectedSurface = useRightPanelStore((state) =>
    selectActiveRightPanelSurface(state.byThreadKey, root),
  );
  const selectedChild = selectedSurface?.kind === "side-chat" ? selectedSurface.threadId : null;
  const selected = (id: ThreadId) => selectedChild === id;
  function openChild(id: ThreadId) {
    const panels = useRightPanelStore.getState();
    panels.openSideChat(root, id);
    panels.setThreadPanelOpen(root, "popover", false);
  }
  const counts = {
    working: 0,
    user: 0,
    approval: 0,
    idle: 0,
    sleeping: 0,
    archived: archived.length,
  };
  const allTasks = candidates
    .map((thread) => ({ thread, state: projectTaskState(thread) }))
    .sort(compareProjectTasks);
  for (const { state } of allTasks) counts[state.group]++;
  const sleeping = allTasks.filter((task) => task.state.group === "sleeping");
  const sleepIds = new Set(sleeping.map(({ thread }) => thread.id));
  const matching =
    filter === "all"
      ? allTasks.filter(({ thread, state }) => {
          const owner = ownerById.get(thread.id);
          return (
            state.group !== "sleeping" && (owner === thread.id || (owner && sleepIds.has(owner)))
          );
        })
      : allTasks.filter((task) => task.state.group === filter);
  const visible = filter === "all" ? matching : matching.slice(0, visibleLimit);
  const selectedId = selectedChild;
  const selectedTaskId = selectedId && ownerById.get(selectedId);
  const currentOutsideList =
    filter !== "archived" && selectedTaskId && !visible.some((t) => t.thread.id === selectedTaskId)
      ? matching.find((t) => t.thread.id === selectedTaskId)
      : undefined;
  const specialLabels = [
    "失败",
    "等待子任务",
    "等待重新认证",
    "等待确认计划",
    "有待处理的访客消息",
  ];
  function renderRow(t: EnvironmentThreadShell, branch = false) {
    const state = projectTaskState(t);
    const tone = projectTaskTones[state.group];
    const selection = t.modelSelection;
    const modelName =
      selection &&
      projectModelName(
        selection.model,
        providerById.get(selection.instanceId)?.models.find((m) => m.slug === selection.model)
          ?.name,
      );
    const ref = scopeThreadRef(t.environmentId, t.id);
    const isSelected = selected(t.id);
    const statusText =
      state.group === "user" && state.label === "失败"
        ? "失败待处理"
        : specialLabels.includes(state.label)
          ? state.label
          : projectTaskGroups[state.group];
    const canArchive = writable && threadRuntimeCanArchive(t.runtime);
    const canRest = writable && state.canChangeRest;
    return (
      <div key={t.id} className={cn("group/task relative min-w-0", branch && "pl-4")}>
        <button
          type="button"
          aria-current={isSelected ? "page" : undefined}
          data-task-group={state.group}
          className={cn(
            taskRow,
            (canArchive || canRest) && "pr-8",
            tone.attention &&
              !isSelected &&
              (state.group === "approval" ? "bg-approval-surface" : "bg-warning-surface"),
          )}
          onClick={() => {
            openChild(t.id);
          }}
        >
          {isSelected && (
            <span
              aria-hidden
              className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-primary"
            />
          )}
          <span
            data-project-model-icon
            className="grid size-6 shrink-0 place-items-center rounded-full border border-sidebar-border/65 bg-background"
          >
            {renderModelIcon(t)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1">
              {branch && <GitBranchIcon className="size-3 shrink-0 text-icon-muted" />}
              <span
                className={cn(
                  "block truncate text-sm leading-5",
                  isSelected ? "font-medium text-sidebar-foreground" : "text-sidebar-foreground/90",
                  state.group === "sleeping" && !isSelected && "text-sidebar-foreground/70",
                )}
              >
                {t.title}
              </span>
            </span>
            <span className="flex min-w-0 items-center gap-1 text-2xs leading-4 text-sidebar-muted-foreground">
              <TaskStatusDot group={state.group} animate className="size-1.5" />
              <span className={cn("max-w-[75%] shrink-0 truncate", tone.text)}>{statusText}</span>
              {(modelName ?? t.providerInstanceId) && (
                <>
                  <span aria-hidden className="opacity-50">
                    ·
                  </span>
                  <span className="min-w-0 truncate">{modelName ?? t.providerInstanceId}</span>
                </>
              )}
            </span>
          </span>
          {t.contextWindowUsage && <ThreadContextUsage compact usage={t.contextWindowUsage} />}
        </button>
        {(canArchive || canRest) && (
          <div
            className={cn(
              "absolute top-1/2 right-1 -translate-y-1/2 transition-opacity",
              !isSelected &&
                "opacity-0 group-hover/task:opacity-100 group-focus-within/task:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            <Menu>
              <MenuTrigger
                render={
                  <Button size="icon-xs" variant="ghost" aria-label={`子对话操作 ${t.title}`} />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {canRest && (
                  <MenuItem onClick={() => onRestChange(ref, !state.resting)}>
                    {state.resting ? <SunIcon /> : <MoonIcon />}
                    {state.resting ? "唤醒子对话" : "休眠子对话"}
                  </MenuItem>
                )}
                {canArchive && (
                  <MenuItem
                    onClick={() =>
                      void onArchive(ref, t.title, () => {
                        useRightPanelStore.getState().closeSurface(root, `side-chat:${t.id}`);
                      })
                    }
                  >
                    <ArchiveIcon />
                    归档子对话
                  </MenuItem>
                )}
              </MenuPopup>
            </Menu>
          </div>
        )}
      </div>
    );
  }
  return (
    <ThreadDetailsSection headingId={"core-children-" + rootId} title="子对话" showHeading={false}>
      <div className="relative min-w-0 px-1 py-1" data-core-project-children>
        <div className="flex items-center justify-between gap-1 px-2 pb-1">
          <h3 className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
            <GitBranchIcon aria-hidden className="size-3.5 text-muted-foreground" /> 子对话
            <span className="rounded-md bg-muted px-1.5 text-2xs font-medium tabular-nums text-muted-foreground">
              {allTasks.length}
            </span>
          </h3>
          <select
            aria-label="筛选子对话"
            className="min-w-0 max-w-28 cursor-pointer rounded-md bg-transparent py-0.5 pr-0.5 text-right text-2xs text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as TaskFilter);
              setVisibleLimit(pageSize);
            }}
          >
            <option value="all">全部状态</option>
            {Object.entries(projectTaskGroups).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
                {key === "archived" && filter !== "archived"
                  ? ""
                  : ` · ${counts[key as keyof typeof counts]}`}
              </option>
            ))}
          </select>
        </div>
        <div
          data-core-child-rows
          className="max-h-52 space-y-0.5 overflow-y-auto overscroll-contain"
        >
          {filter === "archived" &&
            archived.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground"
              >
                <span className="grid size-7 shrink-0 place-items-center rounded-md border border-sidebar-border/65">
                  {renderModelIcon(t)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm leading-5">{t.title}</span>
                  <span className="block text-2xs leading-4">归档 · 后续任务需新建子对话</span>
                </span>
              </div>
            ))}
          {filter === "archived" && archive.isLoading && (
            <p className="px-2 py-1 text-2xs text-sidebar-muted-foreground">正在读取归档…</p>
          )}
          {filter === "archived" && archive.error && (
            <Button variant="ghost" size="xs" onClick={archive.refresh}>
              重试加载归档
            </Button>
          )}
          {matching.length === 0 &&
            !(filter === "all" && sleeping.length > 0) &&
            (filter !== "archived" ||
              (!archive.isLoading && !archive.error && !archived.length)) && (
              <p className="px-2 py-2 text-2xs leading-4 text-sidebar-muted-foreground">
                {children.length
                  ? "当前状态下没有子任务"
                  : "暂无子对话。主会话派出任务后会出现在这里。"}
              </p>
            )}
          {(currentOutsideList ? [currentOutsideList, ...visible] : visible).map((task) => {
            const { thread: t } = task;
            return (
              <Fragment key={t.id}>
                {currentOutsideList === task && (
                  <p className="px-2 pt-1 text-2xs text-sidebar-muted-foreground">当前打开</p>
                )}
                {renderRow(t)}
                {filter === "all" &&
                  branchesByParent
                    .get(t.id)
                    ?.filter((branch) => projectTaskState(branch).group !== "sleeping")
                    .map((branch) => renderRow(branch, true))}
              </Fragment>
            );
          })}
          {filter === "all" && sleeping.length > 0 && (
            <details key={rootId} data-core-sleeping>
              <summary className="cursor-pointer rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-row-hover focus-visible:outline-ring">
                休眠中的子对话 · {sleeping.length}
              </summary>
              {sleeping.map(({ thread }) => renderRow(thread))}
            </details>
          )}
        </div>
        {filter !== "archived" && older.failed && (
          <Button size="xs" variant="ghost" onClick={older.retry}>
            重新加载较早的对话
          </Button>
        )}
        {filter !== "archived" &&
          unloaded > 0 &&
          !older.failed &&
          visible.length >= matching.length && (
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={older.loading}
              onClick={() => {
                older.grow(
                  new Map([
                    [project.environmentId, (older.pages.get(project.environmentId) ?? 0) + 1],
                  ]),
                );
                setVisibleLimit((n) => n + pageSize);
              }}
            >
              {older.loading ? "正在加载较早的对话…" : "加载较早的项目对话"}
            </Button>
          )}
        {visible.length < matching.length && (
          <Button
            size="xs"
            variant="ghost-muted"
            className="mx-1"
            onClick={() => setVisibleLimit((n) => n + pageSize)}
          >
            显示更多子对话
          </Button>
        )}
      </div>
      {linked.length > 0 && (
        <details className="group/linked max-h-40 overflow-y-auto px-2 text-2xs text-sidebar-muted-foreground">
          <summary className="cursor-pointer py-1 select-none hover:text-sidebar-foreground">
            关联任务 · {linked.length}
          </summary>
          {linked.map((t) => (
            <button
              key={t.id}
              type="button"
              className={taskRow}
              aria-current={selected(t.id) ? "page" : undefined}
              onClick={() => {
                openChild(t.id);
              }}
            >
              <span className="truncate text-sm">{t.title}</span>
            </button>
          ))}
        </details>
      )}
    </ThreadDetailsSection>
  );
}

function SaveProjectDecision({
  environmentId,
  projectId,
  threadId,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  threadId: ThreadId;
}) {
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    if (!text.trim() || saving) return;
    setSaving(true);
    try {
      const key = new Date().toISOString() + "-" + randomUUID();
      const result = await update({
        environmentId,
        input: {
          patch: {
            projectCoordinators: {
              [projectId]: {
                decisions: { [key]: { text: text.trim(), sourceThreadId: threadId } },
              },
            },
          },
        },
      });
      if (result._tag === "Success") setOpen(false);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          setText("");
          setOpen(true);
        }}
      >
        添加项目决定
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!saving) setOpen(next);
        }}
      >
        <DialogPopup className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>记为项目决定</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <label className="grid gap-2 text-sm">
              主会话会参考这条决定，并在派单时把相关内容交给子任务。
              <textarea
                autoFocus
                rows={4}
                maxLength={800}
                className={field}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button disabled={!text.trim() || saving} onClick={() => void save()}>
              确认记入
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
