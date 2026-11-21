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
const labels = {
  all: "全部",
  pending: "待验收",
  needs_work: "待补充",
  accepted: "已验收",
  decision: "决定",
} as const;
const inputStyle = "rounded-md border border-input bg-background px-2.5 py-2 text-sm";
type LibraryProps = {
  project: SidebarProjectGroupMember;
  config: ProjectCoordinator;
  rootId: ThreadId;
  writable: boolean;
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
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CoreMemoryFilter>("all");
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
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          className={inputStyle + " min-w-32 flex-1"}
          aria-label="搜索项目记忆"
          placeholder="搜索决定、成果或文件名…"
          value={query}
          maxLength={500}
          onChange={(e) => {
            setQuery(e.target.value);
            changePage(0);
          }}
        />
        <select
          aria-label="筛选项目记忆"
          className={inputStyle}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as CoreMemoryFilter);
            changePage(0);
          }}
        >
          {Object.entries(labels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {!modern && (
        <p className="text-xs text-muted-foreground">此环境仅提供当前对话快照中的项目记忆。</p>
      )}
      {modern && result._tag === "Failure" ? (
        <p role="alert">
          未能读取项目记忆。{" "}
          <Button size="xs" variant="outline" onClick={refresh}>
            重试
          </Button>
        </p>
      ) : !page || term !== query.trim() ? (
        <p role="status">正在读取项目记忆…</p>
      ) : (
        <>
          {page.entries.length === 0 && (
            <p role="status" className="text-sm text-muted-foreground">
              {term
                ? "没有匹配的项目记忆。"
                : filter !== "all"
                  ? `没有“${labels[filter]}”条目。`
                  : "还没有项目决定或已完成的任务成果。"}
            </p>
          )}
          {page.entries.map((entry) => (
            <details key={entry.id} className="border-b pb-2 text-sm" open={expanded === entry.id}>
              <summary
                className="cursor-pointer py-1"
                onClick={(event) => {
                  event.preventDefault();
                  setExpanded((current) => (current === entry.id ? null : entry.id));
                }}
              >
                <span className="font-medium">{entry.title}</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  {entry.status !== "decision" && "成果 · "}
                  {labels[entry.status]}
                  {entry.date && " · " + entry.date.slice(0, 10)}
                </span>
              </summary>
              {expanded === entry.id && (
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
                          ...(legacyEntry.review ? { reviewNote: legacyEntry.review.note } : {}),
                          ...(legacyEntry.decisionKey
                            ? { decisionKey: legacyEntry.decisionKey }
                            : {}),
                        }
                      : null
                  }
                />
              )}
            </details>
          ))}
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
                  上一页
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={page.nextOffset === null}
                  onClick={() => page.nextOffset !== null && changePage(page.nextOffset)}
                >
                  下一页
                </Button>
              </>
            )}
            {modern && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setExpanded(null);
                  refresh();
                }}
              >
                刷新项目记忆
              </Button>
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
        未能读取条目。{" "}
        <Button size="xs" variant="outline" onClick={refresh}>
          重试
        </Button>
      </p>
    );
  if (modern && result._tag !== "Success") return <p role="status">正在读取正文…</p>;
  const body = modern && result._tag === "Success" ? result.value : legacy;
  if (!body) return <p role="status">此条目已移除，请刷新项目记忆。</p>;
  const sourceRef = scopeThreadRef(environmentId, entry.source);
  const key = body.decisionKey;
  return (
    <div className="space-y-2 pt-2">
      {body.reviewNote && (
        <p className="text-sm text-muted-foreground">验收说明 · {body.reviewNote}</p>
      )}
      <ChatMarkdown
        text={body.text}
        cwd={body.worktreePath ?? project.workspaceRoot}
        environmentId={environmentId}
        threadRef={body.sourceAvailable ? sourceRef : scopeThreadRef(environmentId, rootId)}
        renderInsights={false}
      />
      {body.files.length > 0 && (
        <ul aria-label="引用的文件" className="list-inside list-disc text-xs text-muted-foreground">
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
          打开来源对话
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">来源对话已归档或不可用。</p>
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
          移除决定
        </Button>
      )}
    </div>
  );
}
