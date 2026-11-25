import { useAtomValue } from "@effect/atom-react";
import {
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
} from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ProjectMemoryLibrary } from "./ProjectMemoryLibrary";
import { useEnvironmentScope } from "../../state/session";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { BookOpenIcon, ChevronRightIcon, EllipsisIcon, GitBranchIcon } from "lucide-react";
import {
  englishProjectTaskGroups,
  groupProjectDiscussions,
  projectTaskGroupOrder,
  projectTaskGroups,
  taskPageSize,
  type ProjectDiscussion,
  type TaskFilter,
} from "./projectTaskState";
import { ProjectDiscussionRow } from "./ProjectDiscussionRow";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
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
import { useQuietThreadShells } from "../../state/entities";
import { useThreadActions, formatThreadActionError } from "../../hooks/useThreadActions";
import { useArchiveThreadWithConfirmation } from "../../hooks/useArchiveThreadWithConfirmation";
import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { toastManager } from "../ui/toast";
import { cn, randomUUID } from "../../lib/utils";
import { threadFamilies } from "../../state/threads";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { type ReactNode, useEffect, useId, useState } from "react";

import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

import { Button } from "../ui/button";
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

export function ProjectChildrenPanel({
  project,
  rootId,
  centralThreadId,
}: {
  project: Pick<SidebarProjectGroupMember, "id" | "environmentId">;
  rootId: ThreadId;
  centralThreadId?: ThreadId;
}) {
  const { locale, t } = useI18n();
  const copy = (source: string) => translateWebSource(locale, source);
  const groupTitles = locale === "zh-CN" ? projectTaskGroups : englishProjectTaskGroups;
  const dates = {
    short: new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }),
    full: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }),
  };
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [visibleLimit, setVisibleLimit] = useState(taskPageSize);
  const threads = useQuietThreadShells();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain older family members while this project's discussion list is mounted.
  useEffect(
    () => threadFamilies.mount(appAtomRegistry, project.environmentId, rootId),
    [project.environmentId, rootId],
  );
  const archive = useArchivedThreadSnapshots(filter === "archived" ? [project.environmentId] : []);
  const archivedThreads = archive.snapshots.flatMap(({ environmentId, snapshot }) =>
    snapshot.threads
      .filter((thread) => thread.projectId === project.id)
      .map((thread) => presentThreadShell(environmentId, thread)),
  );
  const { available, discussions, groups, related } = groupProjectDiscussions(
    project,
    rootId,
    threads,
    archivedThreads,
  );
  const older = useOlderSettledShelf({
    scopes: [{ environmentId: project.environmentId, projectIds: [project.id] }],
    expanded: filter !== "archived",
    visibleCount: visibleLimit,
  });
  useOlderSettledShelfGrowth(older, discussions);
  const unloaded = older.unloadedCount(available);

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
  const writable = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  const { archiveThread, settleThread, unsettleThread } = useThreadActions();
  const onArchive = useArchiveThreadWithConfirmation(archiveThread);
  const host = scopeThreadRef(project.environmentId, centralThreadId ?? rootId);
  const activeSurface = useRightPanelStore((state) =>
    selectActiveRightPanelSurface(state.byThreadKey, host),
  );
  const selectedId = activeSurface?.kind === "side-chat" ? activeSurface.threadId : null;

  async function onRestChange(ref: ScopedThreadRef, rest: boolean) {
    const result = rest ? await settleThread(ref) : await unsettleThread(ref);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: copy(rest ? "Could not put discussion to rest" : "Could not wake discussion"),
        description: formatThreadActionError(
          squashAtomCommandFailure(result),
          locale,
          t("common.error"),
        ),
      });
    }
  }
  function renderRow(discussion: ProjectDiscussion, managed: boolean) {
    const { thread, state } = discussion;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const canManage = managed && writable && !thread.archivedAt;
    return (
      <ProjectDiscussionRow
        key={thread.id}
        discussion={discussion}
        dates={dates}
        provider={providerById.get(thread.modelSelection?.instanceId ?? thread.providerInstanceId)}
        selected={selectedId === thread.id}
        inCenter={thread.id === centralThreadId}
        onOpen={
          thread.archivedAt || thread.id === centralThreadId
            ? undefined
            : () => useRightPanelStore.getState().openSideChat(host, thread.id, rootId)
        }
        onRest={
          canManage && state.canChangeRest
            ? () => void onRestChange(ref, !state.resting)
            : undefined
        }
        onArchive={
          canManage && threadRuntimeCanArchive(thread.runtime)
            ? () =>
                void onArchive(ref, thread.title, () => {
                  useRightPanelStore.getState().closeSurface(host, `side-chat:${thread.id}`);
                })
            : undefined
        }
      />
    );
  }

  const count =
    filter === "all" ? discussions.length + related.length : (groups.get(filter)?.length ?? 0);
  const limited = filter !== "all" && filter !== "archived";
  const hasMore = limited && count > visibleLimit;
  return (
    <section
      aria-label={copy("Discussions")}
      data-core-project-children
      className="flex h-full min-h-0 min-w-0 flex-col"
    >
      <div className="flex shrink-0 justify-end px-4 pt-2 pb-1">
        <select
          aria-label={copy("Filter discussions")}
          className="max-w-full cursor-pointer rounded-md bg-transparent px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-ring"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value as TaskFilter);
            setVisibleLimit(taskPageSize);
          }}
        >
          <option value="all">{copy("All statuses")}</option>
          {projectTaskGroupOrder.map((group) => (
            <option key={group} value={group}>
              {groupTitles[group]}
              {group === "archived" && filter !== "archived"
                ? ""
                : ` · ${groups.get(group)?.length ?? 0}`}
            </option>
          ))}
        </select>
      </div>
      <div
        data-core-child-rows
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 pt-1 pb-4"
      >
        {projectTaskGroupOrder.map((group) => {
          if (filter === "all" ? group === "archived" : filter !== group) return null;
          const rows = groups.get(group);
          if (!rows?.length) return null;
          const visible = limited
            ? rows.filter((row, index) => index < visibleLimit || row.thread.id === selectedId)
            : rows;
          return (
            <DiscussionGroup
              key={`${filter}:${group}`}
              label={groupTitles[group]}
              count={rows.length}
              initiallyExpanded={filter !== "all" || group !== "sleeping"}
            >
              {visible.map((row) => renderRow(row, true))}
            </DiscussionGroup>
          );
        })}
        {filter === "all" && related.length > 0 && (
          <DiscussionGroup
            label={copy("Related discussions")}
            count={related.length}
            initiallyExpanded={false}
          >
            {related.map((row) => renderRow(row, false))}
          </DiscussionGroup>
        )}
        {count === 0 && !(filter === "archived" && (archive.isLoading || archive.error)) && (
          <p className="px-2.5 py-4 text-sm text-muted-foreground">
            {copy(
              filter === "all"
                ? "Discussions will appear here when the main chat delegates work."
                : "No discussions with this status.",
            )}
          </p>
        )}
        {filter === "archived" && archive.isLoading && (
          <p role="status" className="px-2.5 py-2 text-xs text-muted-foreground">
            {copy("Loading archived discussions…")}
          </p>
        )}
        {filter === "archived" && archive.error && (
          <Button variant="ghost" size="xs" onClick={archive.refresh}>
            {copy("Retry loading archived discussions")}
          </Button>
        )}
        {hasMore && (
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => setVisibleLimit((n) => n + taskPageSize)}
          >
            {copy("Show more discussions")}
          </Button>
        )}
        {filter !== "archived" && older.failed && (
          <Button size="xs" variant="ghost" onClick={older.retry}>
            {copy("Retry loading older discussions")}
          </Button>
        )}
        {filter !== "archived" && !hasMore && unloaded > 0 && !older.failed && (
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
              setVisibleLimit((n) => n + taskPageSize);
            }}
          >
            {copy(older.loading ? "Loading older discussions…" : "Load older discussions")}
          </Button>
        )}
      </div>
    </section>
  );
}

function DiscussionGroup({
  label,
  count,
  initiallyExpanded,
  children,
}: {
  label: string;
  count: number;
  initiallyExpanded: boolean;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const id = useId();
  return (
    <section>
      <h3>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
          className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-ring"
        >
          <ChevronRightIcon aria-hidden className={cn("size-3.5", expanded && "rotate-90")} />
          {label} <span className="font-normal tabular-nums">· {count}</span>
        </button>
      </h3>
      <ul id={id} hidden={!expanded}>
        {expanded && children}
      </ul>
    </section>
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
