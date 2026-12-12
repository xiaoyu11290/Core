import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  CoreProjectError,
  CORE_SNAPSHOT_FILE_LIMIT,
  CORE_SNAPSHOT_BYTE_LIMIT,
  type CoreVersionsAction,
  type CoreVersionsReceipt,
  type CoreVersionHistory,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  ArrowRightIcon,
  CameraIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Clock3Icon,
  FolderPlusIcon,
  HardDriveIcon,
  HistoryIcon,
  InfoIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { useOpenProjectMain } from "~/hooks/useCoreProject";
import { useI18n } from "~/i18n/WebI18nContext";
import { CenterHeader, sizeText as formatBytes } from "./WorkbenchUi";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { pointTime, TimeMachineDetails } from "./TimeMachineDetails";
import type { WorkbenchProps } from "./workbenchTypes";

type Operation =
  | { kind: "snapshot" }
  | { kind: "explore" | "removeSnapshot"; point: CoreVersionHistory };
const isCoreError = Schema.is(CoreProjectError);
const toInput = (at: number) => {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const timePrefix = "at~";

export function ProjectTimeMachine(props: WorkbenchProps) {
  const { project, rootThreadId, environmentId, navigate, item } = props;
  const zh = useI18n().locale === "zh-CN";
  const scope = { projectId: project.id, rootThreadId };
  const connected = useEnvironment(environmentId)?.connection.phase === "connected";
  const writable =
    useAtomValue(serverEnvironment.coreVersionsAction.permissionAtom(environmentId)) && connected;
  const [offset, setOffset] = useState(0);
  const [selection, setSelection] = useState(() =>
    toInput(toServerClock(environmentId, Date.now())),
  );
  const [operation, setOperation] = useState<Operation | null>(null);
  const [snapshotName, setSnapshotName] = useState("");
  const [prune, setPrune] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [copy, setCopy] = useState<CoreVersionsReceipt | null>(null);
  const inFlight = useRef(false);
  const formId = useId();
  const query = useEnvironmentQuery(
    serverEnvironment.coreVersionsQuery({
      environmentId,
      input: {
        ...scope,
        kind: "history",
        offset,
        ...(item?.startsWith(timePrefix)
          ? { at: item.slice(timePrefix.length) }
          : item
            ? { snapshotId: item }
            : {}),
      },
    }),
  );
  const action = useAtomCommand(serverEnvironment.coreVersionsAction, { reportFailure: false });
  const openProject = useOpenProjectMain();
  const data = query.data?.kind === "history" ? query.data : null;
  const point = data?.detail;
  const snapshot = point?.snapshot;

  function show(operation: Operation) {
    if (!writable || busy) return;
    setOperation(operation);
    setProblem(null);
    setPrune(false);
  }
  function goToDate(at: number) {
    if (!Number.isFinite(at)) {
      toastManager.add({
        type: "error",
        title: zh ? "请选择有效的过去时间" : "Choose a valid time in the past",
      });
      return;
    }
    setSelection(toInput(at));
    navigate("history", { item: timePrefix + new Date(at).toISOString() });
  }
  async function confirm() {
    if (!operation || inFlight.current || !writable) return;
    let input: CoreVersionsAction;
    if (operation.kind === "snapshot") {
      if (!snapshotName.trim()) return;
      input = { ...scope, kind: "snapshot", label: snapshotName.trim() };
    } else if (operation.kind === "removeSnapshot") {
      if (!operation.point.snapshot) return;
      input = {
        ...scope,
        kind: "removeSnapshot",
        snapshotId: operation.point.snapshot.id,
        pruneFiles: prune,
      };
    } else {
      input = {
        ...scope,
        kind: "explore",
        ...(operation.point.snapshot
          ? { snapshotId: operation.point.snapshot.id }
          : { at: operation.point.at }),
      };
    }
    inFlight.current = true;
    setProblem(null);
    setBusy(true);
    try {
      const result = await action({ environmentId, input });
      if (result._tag === "Failure") {
        const failure = squashAtomCommandFailure(result);
        setProblem(
          isCoreError(failure)
            ? failure.message
            : zh
              ? "操作未能完成，请检查连接和项目权限。"
              : "Check the connection and project permissions.",
        );
        return;
      }
      const receipt = result.value;
      setOperation(null);
      if (input.kind === "explore") setCopy(receipt);
      else {
        setOffset(0);
        setSnapshotName("");
        navigate("history", { item: receipt.snapshot?.id });
        toastManager.add({
          type: "success",
          title: zh
            ? receipt.message
            : input.kind === "snapshot"
              ? "Snapshot saved"
              : "Snapshot removed",
        });
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const create = () => show({ kind: "snapshot" });
  const saved = data?.snapshots ?? [];
  const loading = query.isPending && !data;
  const creation = operation?.kind === "snapshot";
  const deleting = operation?.kind === "removeSnapshot";
  const confirmLabel = creation
    ? zh
      ? "保存快照"
      : "Save snapshot"
    : deleting
      ? zh
        ? "移除快照"
        : "Remove snapshot"
      : zh
        ? "创建副本"
        : "Create copy";

  return (
    <>
      <CenterHeader
        title={zh ? "项目时间机器" : "Project time machine"}
        detail={
          zh
            ? "回看某一刻的文件、分工和决定。想试另一种做法，可以从副本继续。"
            : "Revisit past files, tasks and decisions. Continue from a copy to try another approach."
        }
        refresh={query.refresh}
        pending={query.isPending || busy}
      >
        <Button size="sm" onClick={create} disabled={!writable || busy}>
          <PlusIcon />
          {zh ? "创建快照" : "New snapshot"}
        </Button>
      </CenterHeader>
      {!writable && (
        <p role="status" className="text-sm text-muted-foreground">
          {!connected
            ? zh
              ? "连接已断开，重新连接后可保存或导出。"
              : "Reconnect to save or export snapshots."
            : zh
              ? "当前连接只可查看项目历史。"
              : "History is read-only for this connection."}
        </p>
      )}
      {copy?.directory && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3"
        >
          <FolderPlusIcon className="size-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1 basis-48">
            <p className="text-sm font-medium">
              {zh
                ? copy.message
                : copy.createdProjectId
                  ? "Copy created in a new project."
                  : "Files exported. Open this folder as a project."}
            </p>
            <p className="mt-1 font-mono text-xs wrap-anywhere text-muted-foreground select-text">
              {copy.directory}
            </p>
          </div>
          {copy.createdProjectId && (
            <Button
              size="sm"
              variant="outline"
              disabled={!connected}
              onClick={() => {
                if (copy.createdProjectId)
                  void openProject(scopeProjectRef(environmentId, copy.createdProjectId));
              }}
            >
              {zh ? "打开副本" : "Open copy"}
              <ArrowRightIcon />
            </Button>
          )}
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={zh ? "关闭提示" : "Dismiss"}
            onClick={() => setCopy(null)}
          >
            <XIcon />
          </Button>
        </div>
      )}
      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[17.5rem_minmax(0,1fr)]">
        <aside className="flex min-w-0 flex-col gap-5">
          <form
            className="flex flex-col gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              goToDate(Date.parse(selection));
            }}
          >
            <label htmlFor={formId} className="flex items-center gap-2 text-sm font-medium">
              <Clock3Icon className="size-4 text-muted-foreground" />
              {zh ? "按时间回看" : "Go to a time"}
            </label>
            <div className="flex min-w-0 items-center gap-1.5">
              <Input
                id={formId}
                type="datetime-local"
                value={selection}
                onChange={(e) => setSelection(e.currentTarget.value)}
                required
                nativeInput
              />
              <Button
                type="submit"
                variant="outline"
                size="icon"
                aria-label={zh ? "查看所选时间" : "Show selected time"}
                disabled={!selection || busy}
              >
                <ArrowRightIcon />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1">
              {([1, 24, 168] as const).map((hours, i) => (
                <Button
                  key={hours}
                  size="xs"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    goToDate(toServerClock(environmentId, Date.now()) - hours * 3600000)
                  }
                >
                  {
                    (zh
                      ? ["1 小时前", "昨天", "7 天前"]
                      : ["1 hour ago", "Yesterday", "7 days ago"])[i]
                  }
                </Button>
              ))}
            </div>
          </form>
          <section className="min-w-0 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <CameraIcon className="size-4 text-muted-foreground" />
                {zh ? "保存的快照" : "Saved snapshots"}
              </h3>
              {(offset > 0 || data?.nextOffset != null) && (
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={zh ? "更新的快照" : "Newer snapshots"}
                    disabled={!offset || busy}
                    onClick={() => {
                      setOffset(Math.max(0, offset - 25));
                      navigate("history");
                    }}
                  >
                    <ChevronLeftIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={zh ? "更早的快照" : "Older snapshots"}
                    disabled={data?.nextOffset == null || busy}
                    onClick={() => {
                      if (data?.nextOffset != null) {
                        setOffset(data.nextOffset);
                        navigate("history");
                      }
                    }}
                  >
                    <ChevronRightIcon />
                  </Button>
                </div>
              )}
            </div>
            {!!saved.length && (
              <ol className="mt-3 flex max-h-[52vh] gap-1.5 overflow-auto lg:flex-col">
                {saved.map((record) => (
                  <li key={record.id} className="max-lg:w-56 max-lg:shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={record.id === snapshot?.id}
                      onClick={() => navigate("history", { item: record.id })}
                      className={`group flex w-full min-w-0 items-start gap-2.5 rounded-xl border px-3 py-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${record.id === snapshot?.id ? "border-primary/20 bg-primary/7" : "border-transparent hover:bg-muted/60"}`}
                    >
                      <span
                        className={`mt-1.5 size-2 shrink-0 rounded-full ${record.id === snapshot?.id ? "bg-primary ring-4 ring-primary/10" : "bg-muted-foreground/40 group-hover:bg-muted-foreground"}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block line-clamp-2 text-sm font-medium wrap-anywhere">
                          {record.label}
                        </span>
                        <time className="mt-1 block text-xs text-muted-foreground tabular-nums">
                          {pointTime(record.createdAt, zh)}
                        </time>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {!saved.length && !query.error && !loading && (
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                {zh
                  ? "创建快照后，可以按名称回到项目的关键节点。"
                  : "Save a snapshot to revisit a milestone by name."}
              </p>
            )}
          </section>
          {data && (
            <section className="border-t border-border pt-4 text-xs text-muted-foreground">
              <div className="flex items-center justify-between gap-1">
                <span className="flex items-center gap-1.5">
                  <HardDriveIcon className="size-3.5" />
                  {zh ? "版本存储" : "Storage"}
                </span>
                <span className="tabular-nums">
                  {formatBytes(data.usedBytes)} / {formatBytes(data.limitBytes)}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary/70"
                  style={{
                    width: `${data.usedBytes === 0 ? 0 : Math.min(100, Math.max(1, (data.usedBytes * 100) / data.limitBytes))}%`,
                  }}
                />
              </div>
              <p className="mt-2 leading-5">
                {zh
                  ? "与成果版本共享，相同内容只占一份空间。"
                  : "Shared with Versions. Identical content is stored once."}
              </p>
            </section>
          )}
        </aside>
        <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          {query.error ? (
            <div className="flex min-h-72 flex-col items-center justify-center gap-4 p-6 text-center">
              <p role="alert" className="text-sm text-muted-foreground">
                {query.error}
              </p>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={query.refresh}>
                  {zh ? "重试" : "Try again"}
                </Button>
                {item && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setOffset(0);
                      navigate("history");
                    }}
                  >
                    {zh ? "返回快照列表" : "Back to snapshots"}
                  </Button>
                )}
              </div>
            </div>
          ) : loading ? (
            <div className="grid min-h-72 place-items-center">
              <Spinner size="md" tone="muted" />
            </div>
          ) : point ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-5 pb-3 sm:px-6">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-primary">
                    {snapshot ? (
                      <CameraIcon className="size-3.5" />
                    ) : (
                      <HistoryIcon className="size-3.5" />
                    )}
                    {snapshot
                      ? zh
                        ? "已保存的快照"
                        : "Saved snapshot"
                      : zh
                        ? "历史记录"
                        : "Recorded history"}
                  </p>
                  <h3 className="text-lg font-semibold wrap-anywhere">
                    {snapshot?.label ?? pointTime(point.at, zh)}
                  </h3>
                  {snapshot && (
                    <p className="mt-1.5 text-xs leading-5 text-muted-foreground tabular-nums">
                      {pointTime(snapshot.createdAt, zh)} · {snapshot.count}{" "}
                      {zh ? "个文件" : "files"} · {formatBytes(snapshot.size)}
                    </p>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!point.files.length || !writable || busy}
                    onClick={() => show({ kind: "explore", point })}
                  >
                    <FolderPlusIcon />
                    {zh ? "从副本继续" : "Continue in a copy"}
                  </Button>
                  {!!snapshot && (
                    <Button
                      variant="ghost-destructive"
                      size="icon-sm"
                      aria-label={zh ? "移除快照" : "Remove snapshot"}
                      disabled={!writable || busy}
                      onClick={() => show({ kind: "removeSnapshot", point })}
                    >
                      <Trash2Icon />
                    </Button>
                  )}
                </div>
                {(!snapshot || snapshot.skipped > 0) && (
                  <p className="flex w-full items-start gap-2 rounded-lg bg-muted/55 px-3 py-2 text-xs leading-5 text-muted-foreground">
                    <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
                    {snapshot
                      ? zh
                        ? `跳过 ${snapshot.skipped} 个文件或目录，包括隐藏项、缓存、链接或超出限制的内容。`
                        : `${snapshot.skipped} ${snapshot.skipped === 1 ? "entry" : "entries"} skipped, including hidden items, caches, links or items over the limit.`
                      : zh
                        ? "这里展示截至所选时间最后留存的文件版本和工作记录，未保存过的文件无法还原。"
                        : "These are the last recorded versions and activity up to this time. Unsaved files cannot be restored."}
                  </p>
                )}
              </div>
              <TimeMachineDetails
                key={snapshot?.id ?? point.at}
                detail={point}
                zh={zh}
                navigate={navigate}
                openThread={props.openThread}
              />
            </>
          ) : (
            <div className="flex min-h-80 flex-col items-center justify-center gap-3 px-6 py-12 text-center sm:min-h-96">
              <div className="mb-1 flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <HistoryIcon className="size-6" />
              </div>
              <h3 className="text-base font-medium">
                {zh ? "从一个时间点开始" : "Start at a point in time"}
              </h3>
              <p className="max-w-sm text-sm leading-6 text-muted-foreground">
                {zh
                  ? "先回看最近的项目记录，或在开始修改前保存一份快照，把当前文件与对话一起留住。"
                  : "Look back at recent work, or save a snapshot of your files and chats before the next change."}
              </p>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                <Button
                  variant="outline"
                  disabled={!connected}
                  onClick={() => goToDate(toServerClock(environmentId, Date.now()) - 1000)}
                >
                  {zh ? "查看最近记录" : "View recent activity"}
                </Button>
                <Button disabled={!writable || busy} onClick={create}>
                  <CameraIcon />
                  {zh ? "保存当前项目" : "Save current project"}
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>
      <Dialog
        open={!!operation}
        onOpenChange={(open) => {
          if (!open && !busy) setOperation(null);
        }}
      >
        <DialogPopup showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>
              {creation
                ? zh
                  ? "创建项目快照"
                  : "New project snapshot"
                : deleting
                  ? zh
                    ? "移除这份快照？"
                    : "Remove this snapshot?"
                  : zh
                    ? "从副本继续工作？"
                    : "Continue in a copy?"}
            </DialogTitle>
            <DialogDescription>
              {creation
                ? zh
                  ? "保存项目目录中的常用文件、近期工作记录、决定和分工设置。"
                  : "Save project files, recent activity, decisions and collaboration settings."
                : deleting
                  ? zh
                    ? "此操作不可撤销。项目目录中的文件和其他快照不受影响。"
                    : "This cannot be undone. Project files and other snapshots are unaffected."
                  : zh
                    ? "在独立项目中复制已保存的文件。原项目不变，对话和账号设置不会复制。"
                    : "Copy the saved files into a separate project. Your original project is unchanged. Chats and account settings stay private."}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {operation?.kind === "snapshot" ? (
              <>
                <Input
                  aria-label={zh ? "快照名称" : "Snapshot name"}
                  placeholder={zh ? "例如，提交前的定稿" : "Name this milestone"}
                  value={snapshotName}
                  maxLength={120}
                  disabled={busy}
                  onChange={(e) => setSnapshotName(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void confirm();
                    }
                  }}
                />
                <p className="text-xs leading-5 text-muted-foreground">
                  {zh
                    ? `最多 ${CORE_SNAPSHOT_FILE_LIMIT} 个文件，合计 ${formatBytes(CORE_SNAPSHOT_BYTE_LIMIT)}。会跳过隐藏项、常见凭据、缓存、链接和超过 128 MiB 的单个文件。`
                    : `Up to ${CORE_SNAPSHOT_FILE_LIMIT} files and ${formatBytes(CORE_SNAPSHOT_BYTE_LIMIT)} total. Hidden entries, common credentials, caches, links and files over 128 MiB are skipped.`}
                </p>
              </>
            ) : (
              operation && (
                <>
                  <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
                    <p className="font-medium wrap-anywhere">
                      {operation.point.snapshot?.label ?? pointTime(operation.point.at, zh)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {operation.point.files.length} {zh ? "个文件" : "files"} ·{" "}
                      {formatBytes(operation.point.files.reduce((n, f) => n + f.size, 0))}
                    </p>
                  </div>
                  {deleting ? (
                    <label className="flex items-start gap-2 leading-5 text-sm">
                      <Checkbox checked={prune} onCheckedChange={setPrune} disabled={busy} />
                      <span>
                        {zh
                          ? "同时清理仅由这份快照创建且未被其他快照引用的版本。手动留版与已交付成果会保留。"
                          : "Also remove versions saved only for this snapshot. Manual versions, deliveries and shared versions are retained."}
                      </span>
                    </label>
                  ) : (
                    (!operation.point.snapshot || operation.point.snapshot.skipped > 0) && (
                      <p className="text-xs leading-5 text-muted-foreground">
                        {zh
                          ? "副本只包含这里列出的文件。运行项目可能还需要恢复依赖和本地配置。"
                          : "Only listed files are included. You may need to restore local configuration and dependencies."}
                      </p>
                    )
                  )}
                </>
              )
            )}
            {problem && (
              <p role="alert" className="text-sm text-destructive-foreground">
                {problem}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => setOperation(null)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              variant={deleting ? "destructive" : "default"}
              disabled={!writable || busy || (creation && !snapshotName.trim())}
              onClick={() => void confirm()}
            >
              {busy && <Spinner />}
              {confirmLabel}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
