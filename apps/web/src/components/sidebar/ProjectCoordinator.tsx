import { useAtomValue } from "@effect/atom-react";
import { projectDecisionId } from "@t3tools/shared/coreProjectMemory";
import { decisionDeadline, DecisionDeadlineInput } from "./ProjectDecisionReview";
import {
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
} from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { useEnvironmentScope } from "../../state/session";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ChevronRightIcon } from "lucide-react";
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
  AuthOrchestrationOperateScope,
  type ThreadId,
  type ProjectId,
  type EnvironmentId,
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

export function SaveProjectDecision({
  supportReview,
  environmentId,
  projectId,
  threadId,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  threadId: ThreadId;
  supportReview: boolean;
}) {
  const zh = useI18n().locale === "zh-CN";
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [day, setDay] = useState("");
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
              decisions: {
                [key]: {
                  text: text.trim(),
                  sourceThreadId: threadId,
                  ...(supportReview ? { manual: true } : {}),
                },
              },
              ...(day && supportReview
                ? {
                    decisionReviews: {
                      [projectDecisionId(key)]: { expiresAt: decisionDeadline(day) },
                    },
                  }
                : {}),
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
          setDay("");
          setOpen(true);
        }}
      >
        {zh ? "添加决定" : "Add decision"}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!saving) setOpen(next);
        }}
      >
        <DialogPopup className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "记为项目决定" : "Save project decision"}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <label className="grid gap-2 text-sm">
              {zh ? "决定内容" : "Decision"}
              <textarea
                autoFocus
                rows={4}
                placeholder={
                  supportReview
                    ? zh
                      ? "例如，导出格式 = PDF"
                      : "For example, Export format = PDF"
                    : undefined
                }
                maxLength={800}
                className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-sm"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            {supportReview && (
              <div className="mt-3 space-y-1">
                <DecisionDeadlineInput day={day} disabled={saving} onChange={setDay} />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {zh
                    ? "留空则长期有效。使用「主题 = 内容」便于发现冲突。"
                    : "Leave the date blank for no expiry. Use “Topic = value” to help spot conflicts."}
                </p>
              </div>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              disabled={!text.trim() || saving || (!!day && !decisionDeadline(day))}
              onClick={() => void save()}
            >
              {zh ? "保存" : "Save"}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
