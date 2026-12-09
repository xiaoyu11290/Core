import { useRef, useState, type ReactNode } from "react";
import { type ScopedThreadRef } from "@t3tools/contracts";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { getUnsavedProjectFileQueryData } from "./projectFilesQueryState";
import { useI18n } from "~/i18n/WebI18nContext";
import { projectEnvironment } from "~/state/projects";
import { randomUUID } from "~/lib/utils";
import { useAtomCommand } from "~/state/use-atom-command";
import { useFocusFileReviewComposer } from "~/components/chat/fileWorkspaceLayout";
import {
  type FileSaveTarget,
  discardConflictedDraft,
  useFileWriteProblem,
} from "./fileSaveSessions";
import {
  markdownSelection,
  markdownSelectionComment,
  safeMarkdownCopyPath,
  replaceMarkdownText,
  type MarkdownSelection,
} from "./markdownReview";

const control =
  "shrink-0 rounded border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50";
const field = "min-w-0 rounded border border-border bg-background px-2 py-1 text-sm";

export function MarkdownCreateForm({
  target,
  initialPath,
  contents,
  onDone,
  onCancel,
}: {
  target: FileSaveTarget;
  initialPath: string;
  contents: string;
  onDone: (path: string) => void;
  onCancel: () => void;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const [path, setPath] = useState(initialPath);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  async function submit() {
    const relativePath = safeMarkdownCopyPath(path);
    if (!relativePath) {
      setError(
        zh ? "请输入项目内的 Markdown 文件名。" : "Enter a workspace-relative Markdown filename.",
      );
      return;
    }
    setBusy(true);
    try {
      const result = await write({
        environmentId: target.environmentId,
        input: { cwd: target.cwd, relativePath, contents, expectedContents: null },
      });
      if (result._tag === "Success") {
        onDone(relativePath);
        return;
      }
      setError(
        zh
          ? "未创建文件。请检查写入权限或换一个未使用的文件名。"
          : "File not created. Check write access and choose an unused name.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="flex flex-wrap items-center gap-2 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void submit();
      }}
    >
      <input
        aria-label={zh ? "新文件路径" : "New file path"}
        className={field}
        value={path}
        onChange={(e) => setPath(e.target.value)}
      />
      <button className={control} disabled={busy}>
        {zh ? "创建" : "Create"}
      </button>
      <button className={control} type="button" onClick={onCancel}>
        {zh ? "取消" : "Cancel"}
      </button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

export function MarkdownSaveNotice({
  target,
  contents,
  onOpen,
  refresh,
  writable,
}: {
  target: FileSaveTarget;
  contents: string;
  onOpen: (path: string) => void;
  refresh: () => void;
  writable: boolean;
}) {
  const problem = useFileWriteProblem(target);
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const [action, setAction] = useState<"copy" | "reload" | null>(null);
  if (!problem) return null;
  return (
    <div className="border-y bg-warning-surface px-3 py-2 text-xs" role="alert">
      <p>
        {problem === "conflict"
          ? zh
            ? "磁盘上的文件已被修改。已暂停自动保存，草稿仍在，不会覆盖外部改动。"
            : "File changed on disk. Autosave paused; your draft is kept and the disk version is untouched."
          : zh
            ? "写入失败。草稿仍在，尚未保存。"
            : "Write failed. Your draft is kept but has not been saved."}
      </p>
      <div className="mt-1 flex flex-wrap gap-2">
        {writable && (
          <button className={control} onClick={() => setAction("copy")}>
            {zh ? "另存副本" : "Save a copy"}
          </button>
        )}
        {problem === "conflict" && (
          <button className={control} onClick={() => setAction("reload")}>
            {zh ? "重新载入磁盘版本" : "Reload from disk"}
          </button>
        )}
      </div>
      {action === "copy" && writable && (
        <MarkdownCreateForm
          target={target}
          initialPath={target.relativePath.replace(/(\.[^.]+)$/, "-copy$1")}
          contents={contents}
          onCancel={() => setAction(null)}
          onDone={(path) => {
            // If the original was edited again while this copy was being saved,
            // keep the newer draft instead of silently discarding it.
            const latest = getUnsavedProjectFileQueryData(
              target.environmentId,
              target.cwd,
              target.relativePath,
            )?.contents;
            if (problem === "conflict" && (latest === undefined || latest === contents)) {
              discardConflictedDraft(target);
              refresh();
            }
            setAction(null);
            onOpen(path);
          }}
        />
      )}
      {action === "reload" && problem === "conflict" && (
        <div className="mt-2 flex items-center gap-2">
          {zh ? "放弃未保存的草稿？" : "Discard the unsaved draft?"}
          <button
            className={control}
            onClick={() => {
              discardConflictedDraft(target);
              refresh();
              setAction(null);
            }}
          >
            {zh ? "放弃并载入" : "Discard and reload"}
          </button>
          <button className={control} onClick={() => setAction(null)}>
            {zh ? "取消" : "Cancel"}
          </button>
        </div>
      )}
    </div>
  );
}

export function MarkdownWorkbench({
  path,
  contents,
  composerTarget,
  onEdit,
  children,
  pending,
  readOnly,
}: {
  path: string;
  contents: string;
  composerTarget: ScopedThreadRef | DraftId;
  onEdit?: ((next: string) => void) | undefined;
  children: ReactNode;
  pending: boolean;
  readOnly: boolean;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const [chosen, setChosen] = useState<{ anchor: MarkdownSelection; version: string } | null>(null);
  const rendered = useRef<HTMLDivElement>(null);
  const anchor = chosen?.version === contents ? chosen.anchor : null;
  const choose = (a: MarkdownSelection | null) =>
    setChosen(a ? { anchor: a, version: contents } : null);
  function readSelection() {
    const selection = window.getSelection();
    if (
      !selection ||
      selection.rangeCount !== 1 ||
      !rendered.current?.contains(selection.anchorNode) ||
      !rendered.current?.contains(selection.focusNode)
    ) {
      choose(null);
      return;
    }
    choose(markdownSelection(contents, selection.toString()));
  }
  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      {anchor && (
        <MarkdownPassageNote
          key={JSON.stringify([anchor.start, anchor.end, anchor.quote])}
          anchor={anchor}
          path={path}
          contents={contents}
          composerTarget={composerTarget}
          readOnly={readOnly}
          pending={pending}
          onClose={() => setChosen(null)}
        />
      )}
      <div
        className={
          onEdit
            ? "flex min-h-0 flex-1 flex-col overflow-hidden @4xl:flex-row"
            : "flex min-h-0 flex-1 overflow-hidden"
        }
      >
        {onEdit && (
          <textarea
            aria-label={zh ? "Markdown 源码" : "Markdown source"}
            spellCheck
            className="mx-auto min-h-0 w-full min-w-0 max-w-[72ch] flex-1 resize-none overflow-auto bg-background px-[clamp(1rem,5cqi,3rem)] py-6 font-sans text-base leading-[1.85] text-foreground caret-primary outline-none selection:bg-accent"
            value={contents}
            onChange={(e) => onEdit(replaceMarkdownText(contents, e.target.value))}
            onSelect={(e) => {
              const el = e.currentTarget;
              const start = el.selectionStart,
                end = el.selectionEnd;
              const exact = el.value.slice(start, end);
              if (!contents.includes("\r")) choose(markdownSelection(contents, exact, start));
              else {
                const raw = (n: number) => {
                  let j = 0;
                  for (let i = 0; i < n; i++) {
                    if (contents[j] === "\r" && contents[j + 1] === "\n") j++;
                    j++;
                  }
                  return j;
                };
                const a = raw(start),
                  b = raw(end);
                choose(markdownSelection(contents, contents.slice(a, b), a));
              }
            }}
          />
        )}
        {children && (
          <div
            ref={rendered}
            className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
            onPointerUp={readSelection}
            onKeyUp={readSelection}
          >
            {children}
          </div>
        )}
      </div>
    </div>
  );
}

export function MarkdownPassageNote({
  anchor,
  path,
  contents,
  composerTarget,
  readOnly,
  pending,
  onClose,
}: {
  anchor: MarkdownSelection;
  path: string;
  contents: string;
  composerTarget: ScopedThreadRef | DraftId;
  readOnly: boolean;
  pending: boolean;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const addComment = useComposerDraftStore((s) => s.addReviewComment);
  const focusReviewComposer = useFocusFileReviewComposer();
  const [note, setNote] = useState("");
  function attach(intent: "ask" | "revise") {
    if (!anchor || !note.trim() || (intent === "revise" && (readOnly || pending))) return;
    addComment(
      composerTarget,
      markdownSelectionComment({
        id: randomUUID(),
        path,
        contents,
        selection: anchor,
        intent,
        note,
      }),
    );
    onClose();
    focusReviewComposer();
  }
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-2 py-1.5"
      role="group"
      aria-label={zh ? "选中文本" : "Selected passage"}
    >
      <span className="max-w-40 truncate text-xs text-muted-foreground" title={anchor.quote}>
        “{anchor.quote}”
      </span>
      <input
        className={field + " flex-1"}
        value={note}
        placeholder={
          zh ? "对选中段落提问或描述修改" : "Ask about this passage or describe a change"
        }
        aria-label={zh ? "批注内容" : "Passage note"}
        onChange={(e) => setNote(e.target.value)}
      />
      <button className={control} disabled={!note.trim()} onClick={() => attach("ask")}>
        {zh ? "提问" : "Ask"}
      </button>
      {!readOnly && (
        <button
          className={control}
          disabled={pending || !note.trim()}
          title={pending ? (zh ? "等待保存" : "Waiting for save") : undefined}
          onClick={() => attach("revise")}
        >
          {zh ? "请求修改" : "Ask for changes"}
        </button>
      )}
    </div>
  );
}
