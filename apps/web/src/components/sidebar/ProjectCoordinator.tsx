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
import { ChevronRightIcon, EllipsisIcon } from "lucide-react";
import {
  englishProjectTaskGroups,
  groupProjectDiscussions,
  projectTaskGroupOrder,
  projectTaskGroups,
  taskPageSize,
  type ProjectDiscussion,
} from "./projectTaskState";
import { ProjectDiscussionRow } from "./ProjectDiscussionRow";
import { highlightConversation } from "../chat/ConversationHighlight";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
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
  navigate: (ref: ScopedThreadRef) => Promise<unknown>;
}
const field = "w-full rounded-md border border-input bg-background px-2.5 py-2 text-sm";

export function CoordinatorSettings(
  props: ProjectProps & {
    config?: ProjectCoordinator | undefined;
    openMenu: (
      position: { x: number; y: number },
      source: ContextMenuSource,
      openMemory?: () => void,
    ) => void;
  },
) {
  const { locale } = useI18n();
  const actionsLabel = translateWebSource(locale, "Project actions");
  const [memoryOpen, setMemoryOpen] = useState(false);
  const rootId = props.config?.rootThreadId;
  const writable = useEnvironmentScope(props.project.environmentId, AuthSettingsWriteScope);
  return (
    <>
      <div className="flex shrink-0 items-center">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={actionsLabel}
                aria-haspopup="menu"
                onClick={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  props.openMenu(
                    { x: box.left, y: box.bottom },
                    event.detail === 0 ? "keyboard" : "mouse",
                    rootId && props.config?.enabled ? () => setMemoryOpen(true) : undefined,
                  );
                }}
              />
            }
          >
            <EllipsisIcon />
          </TooltipTrigger>
          <TooltipPopup>{actionsLabel}</TooltipPopup>
        </Tooltip>
      </div>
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
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(taskPageSize);
  const threads = useQuietThreadShells();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain older family members while this project's discussion list is mounted.
  useEffect(
    () => threadFamilies.mount(appAtomRegistry, project.environmentId, rootId),
    [project.environmentId, rootId],
  );
  const archive = useArchivedThreadSnapshots(archiveOpen ? [project.environmentId] : []);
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
    expanded: true,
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
  const selectedId =
    activeSurface?.kind === "side-chat" && !activeSurface.environmentId
      ? activeSurface.threadId
      : null;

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
        rootId={rootId}
        provider={providerById.get(thread.modelSelection?.instanceId ?? thread.providerInstanceId)}
        selected={selectedId === thread.id}
        inCenter={thread.id === centralThreadId}
        onOpen={
          thread.archivedAt || thread.id === centralThreadId
            ? undefined
            : () => {
                useRightPanelStore.getState().openSideChat(host, thread.id, rootId);
                highlightConversation(scopedThreadKey(ref), true);
              }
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

  return (
    <section
      aria-label={copy("Discussions")}
      data-core-project-children
      className="flex h-full min-h-0 min-w-0 flex-col"
    >
      <div
        data-core-child-rows
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 pt-1 pb-4"
      >
        {projectTaskGroupOrder.map((group) => {
          if (group === "archived") return null;
          const rows = groups.get(group) ?? [];
          if (!rows.length && group !== "working") return null;
          return (
            <DiscussionGroup
              key={group}
              label={groupTitles[group]}
              count={rows.length}
              initiallyExpanded={group !== "sleeping"}
            >
              {rows.map((row) => renderRow(row, true))}
              {!rows.length && (
                <li className="px-3 py-1 text-xs text-muted-foreground">
                  {copy("No discussions in progress.")}
                </li>
              )}
            </DiscussionGroup>
          );
        })}
        {related.length > 0 && (
          <DiscussionGroup
            label={copy("Related discussions")}
            count={related.length}
            initiallyExpanded={false}
          >
            {related.map((row) => renderRow(row, false))}
          </DiscussionGroup>
        )}
        <DiscussionGroup
          label={groupTitles.archived}
          count={
            archiveOpen && !archive.isLoading && !archive.error
              ? (groups.get("archived")?.length ?? 0)
              : undefined
          }
          initiallyExpanded={false}
          onToggle={setArchiveOpen}
        >
          {(groups.get("archived") ?? []).map((row) => renderRow(row, true))}
          {archive.isLoading && (
            <li role="status" className="px-3 py-1 text-xs text-muted-foreground">
              {copy("Loading archived discussions…")}
            </li>
          )}
          {archive.error && (
            <li>
              <Button variant="ghost" size="xs" onClick={archive.refresh}>
                {copy("Retry loading archived discussions")}
              </Button>
            </li>
          )}
          {!archive.isLoading && !archive.error && !groups.get("archived")?.length && (
            <li className="px-3 py-1 text-xs text-muted-foreground">
              {copy("No archived discussions.")}
            </li>
          )}
        </DiscussionGroup>
        {older.failed && (
          <Button size="xs" variant="ghost" onClick={older.retry}>
            {copy("Retry loading older discussions")}
          </Button>
        )}
        {unloaded > 0 && !older.failed && (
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
  onToggle,
  children,
}: {
  label: string;
  count: number | undefined;
  initiallyExpanded: boolean;
  onToggle?: (expanded: boolean) => void;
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
          onClick={() => {
            setExpanded(!expanded);
            onToggle?.(!expanded);
          }}
          className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-ring"
        >
          <ChevronRightIcon aria-hidden className={cn("size-3.5", expanded && "rotate-90")} />
          {label}{" "}
          {count !== undefined && <span className="font-normal tabular-nums">· {count}</span>}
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
    }).finally(() => setSaving(false));
    if (result._tag === "Success") setOpen(false);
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
