import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import type {
  CoreVersionsAction,
  CoreVersionRecord,
  CoreVersionsReceipt,
  CoreVersionsView,
} from "@t3tools/contracts";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FilesIcon,
  GitForkIcon,
  HistoryIcon,
  NetworkIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { projectDeliverablesQuery } from "~/state/orchestration";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { VersionComparison } from "./VersionComparison";
import type { WorkbenchProps } from "./workbenchTypes";
import {
  CenterHeader,
  EmptyNotice,
  fieldClass,
  QueryNotice,
  sectionTitle,
  sizeText,
  when,
} from "./WorkbenchUi";

type Page = Extract<CoreVersionsView, { kind: "list" }>;
type Action = (input: CoreVersionsAction) => Promise<CoreVersionsReceipt | undefined>;
const stateNames = {
  changed: ["有新修改", "Modified"],
  current: ["与最新版本一致", "Up to date"],
  missing: ["已移除", "Missing"],
  unavailable: ["暂时无法读取", "Unavailable"],
};
const sourceNames: Record<CoreVersionRecord["source"], [string, string]> = {
  manual: ["手动保存", "Manual"],
  restore: ["恢复", "Restore"],
  merge: ["局部采用", "Merged"],
  review: ["验收", "Review"],
  delivery: ["交付", "Delivery"],
  edit: ["文件编辑", "Edited"],
  backup: ["修改前", "Before change"],
  snapshot: ["时间快照", "Snapshot"],
};

export function VersionLibrary(props: WorkbenchProps) {
  return <Library key={JSON.stringify([props.path, props.item])} workbench={props} />;
}
function Library({ workbench: wb }: { workbench: WorkbenchProps }) {
  const { environmentId, project, rootThreadId, path, item, navigate } = wb;
  const { locale } = useI18n(),
    zh = locale === "zh-CN";
  const [offset, setOffset] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [filename, setFilename] = useState(path ?? "");
  const [saving, setSaving] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [search, setSearch] = useState("");
  const busy = useRef(false);
  const optionsId = useId();
  const connected = useEnvironment(environmentId)?.connection.phase === "connected";
  const writable = useAtomValue(serverEnvironment.coreVersionsAction.permissionAtom(environmentId));
  const scope = { projectId: project.id, rootThreadId };
  const update = useAtomCommand(serverEnvironment.coreVersionsAction);
  const query = useEnvironmentQuery(
    serverEnvironment.coreVersionsQuery({
      environmentId,
      input: {
        ...scope,
        kind: "list",
        ...(path ? { path } : {}),
        ...(offset === null && item ? { versionId: item } : {}),
        ...(offset !== null ? { offset } : {}),
      },
    }),
  );
  const recent = useEnvironmentQuery(
    !path && !item
      ? projectDeliverablesQuery({ environmentId, input: { projectId: project.id } })
      : null,
  );
  const latest = [
    ...new Set(
      recent.data?.items
        .filter((row) => !row.attachment && row.kind !== "render" && !/^https?:/iu.test(row.target))
        .map((row) => row.target) ?? [],
    ),
  ];
  const page = query.data?.kind === "list" ? query.data : null;
  const file = path || item ? page?.files[0] : undefined;
  const showForm = capturing || (!query.error && page?.files.length === 0);
  const disabled = !!query.error || !connected || !writable || saving || query.isPending;
  const refresh = query.refresh;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh the file fingerprint on returning from an external editor.
  useEffect(() => {
    const onFocus = () => {
      if (!busy.current && !document.hidden) refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);
  const run: Action = async (input) => {
    if (disabled || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const result = await update({ environmentId, input });
      if (result._tag === "Failure") return;
      const success = {
        capture: "Version saved",
        restore: "Restored with a backup of any replaced file",
        remove: "Saved version removed",
        merge: "Selected edits applied",
        fork: "Copy created",
        snapshot: "Snapshot saved",
        removeSnapshot: "Snapshot removed",
        explore: "Copy created",
      };
      toastManager.add({ type: "success", title: zh ? result.value.message : success[input.kind] });
      return result.value;
    } finally {
      setSaving(false);
      busy.current = false;
    }
  };
  const display =
    page?.files.filter((v) => v.path.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  return (
    <div className="min-w-0 space-y-5">
      <CenterHeader
        title={zh ? "成果版本" : "File versions"}
        detail={
          zh
            ? "保存重要节点，对比修改，或从旧版本另起一份副本。已留版的交付保留原始文件内容。"
            : "Compare changes or continue from a copy of a saved version."
        }
        pending={query.isPending}
        refresh={refresh}
      >
        <Button size="sm" variant="outline" onClick={() => navigate("history")}>
          <HistoryIcon />
          {zh ? "时间机器" : "Time machine"}
        </Button>
        {!showForm && writable && (
          <Button size="sm" disabled={disabled} onClick={() => setCapturing(true)}>
            <PlusIcon />
            {zh ? "保存版本" : "Save version"}
          </Button>
        )}
      </CenterHeader>
      {(path || item) && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="xs" variant="ghost" onClick={() => navigate("versions")}>
            <ArrowLeftIcon />
            {zh ? "所有文件" : "All files"}
          </Button>
          <span className="min-w-0 flex-1 text-sm font-medium break-all">{file?.path ?? path}</span>
          {file && (
            <>
              <span className="text-xs text-muted-foreground">
                {stateNames[file.state][zh ? 0 : 1]}
              </span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => navigate("impact", { path: file.path })}
              >
                <NetworkIcon />
                {zh ? "检查影响" : "Check impact"}
              </Button>
            </>
          )}
        </div>
      )}
      <QueryNotice error={query.error} pending={!page && query.isPending} />
      {showForm && writable && (
        <form
          className="space-y-3 rounded-xl border border-border bg-muted/30 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const target = file?.path ?? filename.trim();
            if (!target) return;
            void run({
              ...scope,
              kind: "capture",
              path: target,
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            }).then((receipt) => {
              if (!receipt?.version) return;
              setCapturing(false);
              setReason("");
              navigate("versions", { path: receipt.version.path, item: receipt.version.id });
            });
          }}
        >
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-0 flex-1 basis-52 flex-col gap-1.5 text-sm font-medium">
              {zh ? "项目文件" : "Project file"}
              <input
                list={optionsId}
                required
                disabled={!!file}
                value={file?.path ?? filename}
                maxLength={1024}
                onChange={(e) => setFilename(e.target.value)}
                className={fieldClass}
                placeholder={zh ? "选择近期成果或输入项目内路径" : "Recent file or project path"}
              />
            </label>
            <datalist id={optionsId}>
              {latest.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <label className="flex min-w-0 flex-1 basis-52 flex-col gap-1.5 text-sm font-medium">
              {zh ? "修改说明" : "Reason"}
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={400}
                className={fieldClass}
                placeholder={zh ? "例如，根据复核更新了图 3" : "What changed?"}
              />
            </label>
            <Button size="sm" type="submit" disabled={disabled || !(file?.path ?? filename.trim())}>
              {zh ? "保存当前版本" : "Save current version"}
            </Button>
            {capturing && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setCapturing(false)}>
                {zh ? "取消" : "Cancel"}
              </Button>
            )}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {zh
              ? "只记录当前项目内的普通文件。相同内容自动去重，旧文件在首次留版前的内容无法补回。"
              : "Regular files in this project only. Identical content is deduplicated. Earlier bytes cannot be recovered retroactively."}
          </p>
        </form>
      )}
      {!writable && (
        <p className="text-xs text-muted-foreground">
          {zh ? "当前连接仅可查看版本。" : "This connection can view versions only."}
        </p>
      )}
      {page && (
        <>
          {!path && !item && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={zh ? "筛选本页文件" : "Filter this page"}
                placeholder={zh ? "筛选本页文件" : "Filter this page"}
                className={fieldClass + " w-60"}
              />
              <Button
                size="sm"
                variant="ghost"
                render={
                  <Link
                    to="/project-deliverables/$deliverablesEnvironmentId/$deliverablesProjectId"
                    params={{
                      deliverablesEnvironmentId: environmentId,
                      deliverablesProjectId: project.id,
                    }}
                  />
                }
              >
                <FilesIcon />
                {zh ? "浏览交付文件" : "Browse deliveries"}
              </Button>
            </div>
          )}
          {file ? (
            <History
              key={JSON.stringify([page.offset, item, file.latest.id, file.currentHash])}
              wb={wb}
              page={page}
              disabled={disabled}
              run={run}
            />
          ) : display.length ? (
            <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border">
              {display.map((entry) => (
                <li key={entry.path}>
                  <button
                    type="button"
                    className="flex w-full cursor-pointer flex-wrap items-center gap-3 px-4 py-3 text-left text-sm hover:bg-muted/50"
                    onClick={() => navigate("versions", { path: entry.path })}
                  >
                    <span className="min-w-0 flex-1 basis-48">
                      <span className="block truncate font-medium">
                        {entry.path.split("/").pop()}
                      </span>
                      <span className="mt-1 block truncate text-xs text-muted-foreground">
                        {entry.path.includes("/") ? entry.path + " · " : ""}
                        {!zh && entry.latest.author === "你" ? "You" : entry.latest.author} ·{" "}
                        {when(entry.latest.createdAt, locale)} · {sizeText(entry.latest.size)}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {stateNames[entry.state][zh ? 0 : 1]}
                    </span>
                    <span className="rounded-md bg-muted px-2 py-1 text-xs tabular-nums">
                      v{entry.latest.number} · {entry.count} {zh ? "版" : "saved"}
                    </span>
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyNotice
              title={zh ? (search ? "本页没有匹配项" : "尚未保存版本") : "No versions here"}
            >
              {zh
                ? "可以先保存当前文件。后续交付、验收和已跟踪文件的编辑也会记录版本。"
                : "Save the current file to start its history. Subsequent deliveries, reviews and in-app edits of tracked files can add versions."}
            </EmptyNotice>
          )}
          <footer className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {zh ? "版本存储" : "Version storage"} · {sizeText(page.usedBytes)} /{" "}
              {sizeText(page.limitBytes)}
            </span>
            {page.total > page.pageSize && (
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!page.offset || query.isPending}
                  onClick={() => setOffset(Math.max(0, page.offset - page.pageSize))}
                >
                  <ChevronLeftIcon />
                  {zh ? "上一页" : "Previous"}
                </Button>
                <span>
                  {page.offset + 1}–{Math.min(page.total, page.offset + page.pageSize)} /{" "}
                  {page.total}
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={page.nextOffset === null || query.isPending}
                  onClick={() => setOffset(page.nextOffset)}
                >
                  {zh ? "下一页" : "Next"}
                  <ChevronRightIcon />
                </Button>
              </div>
            )}
          </footer>
        </>
      )}
    </div>
  );
}
function History({
  wb,
  page,
  run,
  disabled,
}: {
  wb: WorkbenchProps;
  page: Page;
  run: Action;
  disabled: boolean;
}) {
  const { locale } = useI18n(),
    zh = locale === "zh-CN";
  const file = page.files[0]!;
  const scope = { projectId: wb.project.id, rootThreadId: wb.rootThreadId };
  const [selected, setSelected] = useState(
    wb.item ?? page.versions.find((v) => v.hash !== file.currentHash)?.id,
  );
  const [operation, setOperation] = useState<"restore" | "remove" | "fork" | null>(null);
  const version = page.versions.find((v) => v.id === selected) ?? page.versions[0]!;
  const choose = (id: string) => {
    setSelected(id);
    setOperation(null);
  };
  const confirm = async () => {
    if (!operation) return;
    const base = { ...scope, versionId: version.id };
    const receipt = await run(
      operation === "restore"
        ? { ...base, kind: operation, expectedHash: file.currentHash }
        : { ...base, kind: operation },
    );
    if (!receipt) return;
    setOperation(null);
    if (operation === "fork" && receipt.copyPath) {
      wb.draft(
        zh
          ? `请从 ${JSON.stringify(receipt.copyPath)} 继续。这是 ${JSON.stringify(version.path)} 第 ${version.number} 版的副本。只修改副本并保留原文件。\n`
          : `Continue from ${JSON.stringify(receipt.copyPath)}, a copy of version ${version.number}. Edit the copy only.\n`,
      );
    } else if (operation === "remove")
      wb.navigate("versions", page.total === 1 ? {} : { path: file.path });
    else if (receipt.version)
      wb.navigate("versions", { path: file.path, item: receipt.version.id });
  };
  const actions = {
    restore: [
      zh ? "恢复这一版" : "Restore version",
      zh
        ? "当前文件会先留版，再写回选中的内容。若文件已被其他程序修改，恢复会停止。"
        : "The current file is saved before replacement. Concurrent changes stop the operation.",
    ],
    remove: [
      zh ? "删除此版本" : "Delete version",
      zh
        ? "删除后无法从版本库恢复这一条记录。磁盘上的工作文件保持原样。"
        : "This removes the saved version permanently. Your working file stays in place.",
    ],
    fork: [
      zh ? "从此版继续" : "Continue from copy",
      zh
        ? "将在项目中创建独立副本并起草派工要求。你可以编辑后再发送。"
        : "Create a separate copy and prepare an editable assignment in the main chat.",
    ],
  };
  return (
    <section className="min-w-0 space-y-4">
      <h3 className={sectionTitle}>
        {zh ? "版本记录" : "Revision history"} · {page.total}
      </h3>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {page.versions.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={version.id === v.id}
            className="w-52 shrink-0 rounded-xl border border-border bg-card p-3 text-left text-xs hover:border-primary/60 aria-pressed:border-primary aria-pressed:bg-primary/5"
            onClick={() => choose(v.id)}
          >
            <span className="flex items-center justify-between gap-2">
              <strong className="text-sm tabular-nums">v{v.number}</strong>
              <span className="text-muted-foreground">{when(v.createdAt, locale)}</span>
            </span>
            <span className="mt-2 block truncate text-sm">
              {v.reason || sourceNames[v.source][zh ? 0 : 1]}
            </span>
            <span className="mt-1 block truncate text-muted-foreground">
              {!zh && v.author === "你" ? "You" : v.author} · {sizeText(v.size)}
            </span>
          </button>
        ))}
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">v{version.number}</span>
          <span>{sourceNames[version.source][zh ? 0 : 1]}</span>
          <time>{new Date(version.createdAt).toLocaleString(locale)}</time>
          <span className="wrap-anywhere">
            {!zh && version.author === "你" ? "You" : version.author}
          </span>
          <code>{version.hash.slice(0, 12)}</code>
          {version.threadId && (
            <Button size="xs" variant="ghost" onClick={() => wb.openThread(version.threadId!)}>
              {zh ? "来源对话" : "Source"}
              <ArrowUpRightIcon />
            </Button>
          )}
        </div>
        {version.reason && (
          <p className="text-sm whitespace-pre-wrap wrap-anywhere">{version.reason}</p>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" disabled={disabled} onClick={() => setOperation("fork")}>
            <GitForkIcon />
            {actions.fork[0]}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || file.state === "unavailable" || version.hash === file.currentHash}
            onClick={() => setOperation("restore")}
          >
            <RotateCcwIcon />
            {actions.restore[0]}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled || version.snapshotCount > 0}
            onClick={() => setOperation("remove")}
          >
            <Trash2Icon />
            {actions.remove[0]}
          </Button>
          {version.snapshotCount > 0 && (
            <span className="text-xs text-muted-foreground">
              {zh
                ? `被 ${version.snapshotCount} 个快照引用`
                : `Referenced by ${version.snapshotCount} snapshots`}
            </span>
          )}
        </div>
      </div>
      {operation && (
        <div
          role="group"
          className="space-y-2 rounded-xl border border-border bg-muted/30 p-4 text-sm"
        >
          <p className="font-medium">
            {actions[operation][0]} · v{version.number}
          </p>
          <p>{actions[operation][1]}</p>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={disabled}
              variant={operation === "remove" ? "destructive" : "default"}
              onClick={() => void confirm()}
            >
              {zh ? "确认" : "Confirm"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOperation(null)}>
              {zh ? "取消" : "Cancel"}
            </Button>
          </div>
        </div>
      )}
      <VersionComparison
        key={version.id}
        wb={wb}
        file={file}
        versions={page.versions}
        version={version}
        disabled={disabled || operation !== null}
        merge={async (contentsBase64, reason) => {
          const response = await run({
            ...scope,
            kind: "merge",
            versionId: version.id,
            expectedHash: file.currentHash,
            contentsBase64,
            reason,
          });
          if (response?.version)
            wb.navigate("versions", { path: file.path, item: response.version.id });
        }}
      />
    </section>
  );
}
