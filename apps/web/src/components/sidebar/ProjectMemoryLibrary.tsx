import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipboardListIcon,
  FileCheck2Icon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react";
import { useI18n } from "~/i18n/WebI18nContext";
import { cn } from "~/lib/utils";
import { SaveProjectDecision } from "./ProjectCoordinator";
import { Switch } from "../ui/switch";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  CoreMemoryBody,
  CoreMemoryFilter,
  CoreMemoryPage,
  CoreMemorySummary,
  ProjectCoordinator,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import {
  CORE_MEMORY_PAGE_SIZE,
  projectMemoryEntries,
  searchProjectMemoryPage,
} from "@t3tools/shared/coreProjectMemory";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useQuietThreadProjection, readThreadShell } from "../../state/entities";
import { useDebouncedValue } from "../../state/queries";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";

const noPage = Atom.make(AsyncResult.initial<CoreMemoryPage>());
const noBody = Atom.make(AsyncResult.initial<CoreMemoryBody | null>());
const statuses = ["pending", "needs_work", "accepted"] as const;
const zhLabels = {
  all: "全部记忆",
  reports: "任务成果",
  pending: "待验收",
  needs_work: "待补充",
  accepted: "已验收",
  decision: "项目决定",
};
const enLabels = {
  all: "All memories",
  reports: "Task reports",
  pending: "Awaiting review",
  needs_work: "Needs work",
  accepted: "Accepted",
  decision: "Decisions",
};
type LibraryProps = {
  project: SidebarProjectGroupMember;
  config: ProjectCoordinator;
  rootId: ThreadId;
  writable: boolean;
  /** The Settings route owns section navigation; the conversation panel owns its own filters. */
  section?: "decisions" | "reports";
  navigate: (ref: ScopedThreadRef) => Promise<unknown>;
  onNavigate: () => void;
};

export function ProjectMemoryLibrary(props: LibraryProps) {
  const { project, rootId, config } = props;
  const environmentId = project.environmentId;
  const modern = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (value) => value?.environment.capabilities.coreProjectMemory === true,
  );
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const labels = zh ? zhLabels : enLabels;
  const controls = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (value) => value?.environment.capabilities.coreProjectMemoryControls === true,
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedFilter, setFilter] = useState<CoreMemoryFilter>("decision");
  const filter =
    props.section === "reports" && selectedFilter === "decision"
      ? !modern || controls
        ? "reports"
        : "all"
      : selectedFilter;
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const term = useDebouncedValue(query.trim(), 160);
  const target = { projectId: project.id, rootThreadId: rootId };
  const pageAtom = modern
    ? serverEnvironment.coreMemorySearch({
        environmentId,
        input: { ...target, query: term, filter, offset },
      })
    : noPage;
  const result = useAtomValue(pageAtom);
  const refresh = useAtomRefresh(pageAtom);
  // Older Core environments only expose the bounded chat projection.
  const legacy = useQuietThreadProjection(modern ? null : scopeThreadRef(environmentId, rootId));
  const legacyEntries = !modern
    ? projectMemoryEntries(config, legacy?.projection.subagents ?? [])
    : [];
  const page = modern
    ? result._tag === "Success"
      ? result.value
      : null
    : legacy || legacyEntries.length
      ? searchProjectMemoryPage(legacyEntries, term, filter, offset)
      : null;
  const selected = page?.entries.find((entry) => entry.id === expanded);
  const legacyEntry = selected
    ? legacyEntries.find((entry) => entry.id === selected.id)
    : undefined;
  const legacyShell = legacyEntry
    ? readThreadShell(scopeThreadRef(environmentId, legacyEntry.source))
    : null;
  function changePage(next: number) {
    setExpanded(null);
    setOffset(next);
  }
  const kinds: readonly CoreMemoryFilter[] = ["decision", !modern || controls ? "reports" : "all"];
  const viewingReports = filter !== "decision";
  return (
    <>
      {controls && props.section !== "reports" && (
        <div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5">
          <BookOpenIcon aria-hidden className="size-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              {zh ? "自动引用项目记忆" : "Recall project memories"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {zh
                ? "在后续主对话和子任务中引用相关决定与成果。"
                : "Include relevant decisions and reports in future project turns."}
            </p>
          </div>
          <Switch
            aria-label={zh ? "自动引用项目记忆" : "Recall project memories"}
            checked={config.memoryAutoRecall !== false}
            disabled={!props.writable || saving}
            onCheckedChange={(enabled) => {
              setSaving(true);
              void updateSettings({
                environmentId,
                input: {
                  patch: { projectCoordinators: { [project.id]: { memoryAutoRecall: enabled } } },
                },
              }).finally(() => setSaving(false));
            }}
          />
        </div>
      )}
      {(!props.section || viewingReports) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!props.section && (
            <div
              role="group"
              aria-label={zh ? "记忆类型" : "Memory type"}
              className="inline-flex flex-wrap gap-1 rounded-lg bg-muted/55 p-1"
            >
              {kinds.map((kind) => {
                const active = kind === filter || (kind !== "decision" && viewingReports);
                return (
                  <Button
                    key={kind}
                    type="button"
                    size="xs"
                    variant={active ? "outline" : "ghost-muted"}
                    aria-pressed={active}
                    onClick={() => {
                      setFilter(kind);
                      changePage(0);
                    }}
                  >
                    {kind === "decision" ? <BookOpenIcon /> : <ClipboardListIcon />}
                    {kind === "all" ? (zh ? "历史记录" : "History") : labels[kind]}
                  </Button>
                );
              })}
            </div>
          )}
          {(filter === "reports" ||
            statuses.some((status) => status === filter) ||
            (modern && !controls && filter === "all")) && (
            <Select
              items={[
                { value: "any", label: zh ? "全部状态" : "All statuses" },
                ...statuses.map((value) => ({ value, label: labels[value] })),
              ]}
              value={statuses.some((status) => status === filter) ? filter : "any"}
              onValueChange={(next) => {
                if (next === null) return;
                setFilter(
                  next === "any"
                    ? !modern || controls
                      ? "reports"
                      : "all"
                    : (next as CoreMemoryFilter),
                );
                changePage(0);
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto"
                aria-label={zh ? "验收状态" : "Review status"}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="any">{zh ? "全部状态" : "All statuses"}</SelectItem>
                {statuses.map((status) => (
                  <SelectItem key={status} value={status}>
                    {labels[status]}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[min(100%,10rem)] flex-1">
          <InputGroup>
            <InputGroupAddon align="inline-start">
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label={zh ? "搜索项目记忆" : "Search project memories"}
              placeholder={
                viewingReports
                  ? zh
                    ? "查找任务成果或文件名…"
                    : "Find a report or file…"
                  : zh
                    ? "查找项目决定…"
                    : "Find a decision…"
              }
              value={query}
              maxLength={500}
              onChange={(event) => {
                setQuery(event.target.value);
                changePage(0);
              }}
            />
          </InputGroup>
        </div>
        {props.writable && !viewingReports && (
          <SaveProjectDecision
            projectId={project.id}
            environmentId={environmentId}
            threadId={rootId}
          />
        )}
        {modern && (
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={zh ? "刷新项目记忆" : "Refresh memories"}
            title={zh ? "刷新项目记忆" : "Refresh memories"}
            onClick={refresh}
          >
            <RefreshCwIcon aria-hidden />
          </Button>
        )}
      </div>
      {!modern && (
        <p className="text-xs text-muted-foreground">
          {zh
            ? "此环境仅提供当前对话快照中的项目记忆。"
            : "This environment shows memories from the current chat snapshot."}
        </p>
      )}
      {modern && result._tag === "Failure" ? (
        <p role="alert">
          {zh ? "未能读取项目记忆。" : "Could not load project memories."}{" "}
          <Button size="xs" variant="outline" onClick={refresh}>
            {zh ? "重试" : "Retry"}
          </Button>
        </p>
      ) : !page || term !== query.trim() ? (
        <p role="status">{zh ? "正在读取项目记忆…" : "Loading project memories…"}</p>
      ) : (
        <>
          {page.entries.length === 0 && (
            <div
              role="status"
              className="grid justify-items-center gap-2 rounded-lg bg-muted/25 px-4 py-7 text-center text-sm text-muted-foreground"
            >
              {viewingReports ? (
                <ClipboardListIcon aria-hidden className="size-6" />
              ) : (
                <BookOpenIcon aria-hidden className="size-6" />
              )}
              {term
                ? zh
                  ? "没有匹配的项目记忆。"
                  : "No matching memories."
                : filter === "decision"
                  ? zh
                    ? "还没有项目决定。可以保存一条约定，供后续对话引用。"
                    : "No project decisions yet. Save an agreement for future chats to recall."
                  : filter !== "all"
                    ? zh
                      ? `没有“${labels[filter]}”条目。`
                      : `No entries for “${labels[filter]}”.`
                    : zh
                      ? "还没有项目决定或已完成的任务成果。"
                      : "There are no project decisions or completed reports yet."}
            </div>
          )}
          <ul
            className="divide-y divide-border/60"
            aria-label={zh ? "项目记忆" : "Project memories"}
          >
            {page.entries.map((entry) => {
              const day = entry.date?.slice(0, 10);
              const open = expanded === entry.id;
              const decision = entry.status === "decision";
              const Icon = decision
                ? BookOpenIcon
                : entry.status === "accepted"
                  ? FileCheck2Icon
                  : ClipboardListIcon;
              const source = readThreadShell(scopeThreadRef(environmentId, entry.source));
              const sourceLabel =
                entry.source === rootId
                  ? zh
                    ? "主对话"
                    : "Main chat"
                  : source?.title && source.title !== entry.title
                    ? source.title
                    : "";
              return (
                <li key={entry.id}>
                  <div className={cn("rounded-md", open && "bg-muted/25")}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? null : entry.id)}
                      className="flex w-full items-start gap-3 rounded-lg p-3 text-left hover:bg-muted/35 focus-visible:outline-ring"
                    >
                      <span
                        className={cn(
                          "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md",
                          decision
                            ? "bg-primary/10 text-primary"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        <Icon aria-hidden className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm leading-snug font-medium break-words">
                          {entry.title}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                          {!decision && (
                            <span
                              className={cn(
                                "inline-flex items-center gap-1",
                                entry.status === "accepted" && "text-success",
                                entry.status === "needs_work" && "text-warning-foreground",
                              )}
                            >
                              {entry.status === "accepted" && (
                                <CheckIcon className="size-3" aria-hidden />
                              )}
                              {labels[entry.status]}
                            </span>
                          )}
                          {day && <time dateTime={day}>{day}</time>}
                          {sourceLabel && <span className="truncate">{sourceLabel}</span>}
                        </span>
                      </span>
                      <ChevronDownIcon
                        aria-hidden
                        className={cn(
                          "mt-1 size-4 shrink-0 text-muted-foreground",
                          open && "rotate-180",
                        )}
                      />
                    </button>
                    {open && (
                      <div className="border-t border-border/60 px-3 pb-3 sm:px-4">
                        <MemoryBody
                          {...props}
                          entry={entry}
                          modern={modern}
                          legacy={
                            legacyEntry
                              ? {
                                  text: legacyEntry.text,
                                  files: legacyEntry.files,
                                  worktreePath: legacyShell?.worktreePath ?? null,
                                  sourceAvailable: legacyShell
                                    ? legacyShell.projectId === project.id &&
                                      !legacyShell.archivedAt &&
                                      !legacyShell.deletedAt
                                    : true,
                                  ...(legacyEntry.review
                                    ? { reviewNote: legacyEntry.review.note }
                                    : {}),
                                  ...(legacyEntry.decisionKey
                                    ? { decisionKey: legacyEntry.decisionKey }
                                    : {}),
                                }
                              : null
                          }
                        />
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {page.total > 0 && (
              <span>
                {page.offset + 1}–{page.offset + page.entries.length} / {page.total}
              </span>
            )}
            {page.total > CORE_MEMORY_PAGE_SIZE && (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!page.offset}
                  onClick={() => changePage(page.offset - CORE_MEMORY_PAGE_SIZE)}
                >
                  {zh ? "上一页" : "Previous"}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={page.nextOffset === null}
                  onClick={() => page.nextOffset !== null && changePage(page.nextOffset)}
                >
                  {zh ? "下一页" : "Next"}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}

function MemoryBody({
  project,
  rootId,
  writable,
  navigate,
  onNavigate,
  entry,
  modern,
  legacy,
}: LibraryProps & { entry: CoreMemorySummary; modern: boolean; legacy: CoreMemoryBody | null }) {
  const zh = useI18n().locale === "zh-CN";
  const environmentId = project.environmentId;
  const atom = modern
    ? serverEnvironment.coreMemoryLookup({
        environmentId,
        input: {
          projectId: project.id,
          rootThreadId: rootId,
          id: entry.id,
          source: entry.source,
        },
      })
    : noBody;
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  if (modern && result._tag === "Failure")
    return (
      <p role="alert">
        {zh ? "未能读取条目。" : "Could not load this memory."}{" "}
        <Button size="xs" variant="outline" onClick={refresh}>
          {zh ? "重试" : "Retry"}
        </Button>
      </p>
    );
  if (modern && result._tag !== "Success")
    return <p role="status">{zh ? "正在读取正文…" : "Loading details…"}</p>;
  const body = modern && result._tag === "Success" ? result.value : legacy;
  if (!body)
    return (
      <p role="status">
        {zh
          ? "此条目已移除，请刷新项目记忆。"
          : "This memory was removed. Refresh to update the list."}
      </p>
    );
  const sourceRef = scopeThreadRef(environmentId, entry.source);
  const key = body.decisionKey;
  return (
    <div className="space-y-2 pt-2">
      {body.reviewNote && (
        <p className="text-sm text-muted-foreground">
          {zh ? "验收说明 · " : "Review · "}
          {body.reviewNote}
        </p>
      )}
      <ChatMarkdown
        text={body.text}
        cwd={body.worktreePath ?? project.workspaceRoot}
        environmentId={environmentId}
        threadRef={body.sourceAvailable ? sourceRef : scopeThreadRef(environmentId, rootId)}
        renderInsights={false}
      />
      {body.files.length > 0 && (
        <ul
          aria-label={zh ? "引用的文件" : "Referenced files"}
          className="list-inside list-disc text-xs text-muted-foreground"
        >
          {body.files.map((file) => (
            <li className="break-all" key={file}>
              {file}
            </li>
          ))}
        </ul>
      )}
      {body.sourceAvailable ? (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            if (entry.source === rootId) {
              const panels = useRightPanelStore.getState();
              if (
                selectActiveRightPanelSurface(panels.byThreadKey, sourceRef)?.kind === "side-chat"
              )
                panels.close(sourceRef);
            }
            onNavigate();
            void navigate(sourceRef);
          }}
        >
          {zh ? "打开来源对话" : "Open source chat"}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">
          {zh ? "来源对话已归档或不可用。" : "The source chat is archived or unavailable."}
        </p>
      )}
      {key && writable && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            void update({
              environmentId,
              input: {
                patch: {
                  projectCoordinators: { [project.id]: { decisions: { [key]: null } } },
                },
              },
            })
          }
        >
          {zh ? "移除决定" : "Remove decision"}
        </Button>
      )}
    </div>
  );
}
