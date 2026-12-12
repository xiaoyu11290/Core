import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import { createContext, useContext, useState, type ReactNode } from "react";
import { CheckIcon, ScanLineIcon } from "lucide-react";
import { useComposerDraftStore, type ComposerThreadTarget } from "~/composerDraftStore";
import { randomUUID } from "~/lib/utils";
import { useI18n } from "~/i18n/WebI18nContext";
import { useFocusFileReviewComposer } from "../../chat/fileWorkspaceLayout";
import {
  reviewStoreKey,
  validBounds,
  validOutline,
  type VisualFileSource,
  type VisualMark,
  type VisualSelection,
} from "./geometry";

const storageKey = "core.fileReview.v1";
type Stored = [string, VisualMark[]];
function validMark(m: unknown): m is VisualMark {
  if (!m || typeof m !== "object") return false;
  const p = m as VisualMark;
  return (
    typeof p.id === "string" &&
    typeof p.comment === "string" &&
    p.comment.length <= 2400 &&
    (p.intent === "ask" || p.intent === "modify") &&
    (p.proposal === undefined ||
      (p.intent === "modify" &&
        !!p.proposal &&
        typeof p.proposal.requestId === "string" &&
        /^[a-f0-9-]{36}$/.test(p.proposal.requestId) &&
        typeof p.proposal.sourceSha256 === "string" &&
        /^[a-f0-9]{64}$/.test(p.proposal.sourceSha256))) &&
    Number.isInteger(p.selection?.pageIndex) &&
    p.selection.pageIndex >= 0 &&
    validBounds(p.selection.bounds) &&
    (p.selection.outline === undefined || validOutline(p.selection.outline)) &&
    (p.selection.quote === undefined || typeof p.selection.quote === "string") &&
    (p.selection.slidePart === undefined || typeof p.selection.slidePart === "string") &&
    (!p.selection.shape ||
      (typeof p.selection.shape.name === "string" &&
        typeof p.selection.shape.id === "string" &&
        validBounds(p.selection.shape.bounds) &&
        (p.selection.shape.text === undefined || typeof p.selection.shape.text === "string")))
  );
}
function readLocal(): Stored[] {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "[]") as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter(
      (v): v is Stored =>
        Array.isArray(v) &&
        typeof v[0] === "string" &&
        Array.isArray(v[1]) &&
        v[1].every(validMark),
    );
  } catch {
    return [];
  }
}
function storeLocal(key: string | null, marks: VisualMark[]) {
  if (!key) return;
  try {
    const entry: Stored = [key, marks];
    const entries: Stored[] = [entry, ...readLocal().filter(([k]) => k !== key)].slice(0, 24);
    let data = JSON.stringify(entries);
    while (data.length > 800_000 && entries.length > 1) {
      entries.pop();
      data = JSON.stringify(entries);
    }
    localStorage.setItem(storageKey, data);
  } catch {
    /* Storage can be unavailable in private browsing; the delivered conversation is unaffected. */
  }
}
export type ReviewPick = {
  id: string;
  selection: VisualSelection;
  crop: Promise<Blob | null>;
  mark?: VisualMark;
};
interface Context {
  source: VisualFileSource;
  target: ComposerThreadTarget;
  mode: boolean;
  toggle(): void;
  current: ReviewPick | null;
  pick(value: Omit<ReviewPick, "id">): void;
  dismiss(): void;
  marks: readonly VisualMark[];
  save(mark: VisualMark): void;
  remove(id: string): void;
}
const Ctx = createContext<Context | null>(null);
export const useVisualReview = () => useContext(Ctx);
export type VisualReviewProps = {
  source: VisualFileSource;
  scopeKey?: string;
  target: ComposerThreadTarget;
  children: ReactNode;
};
export function VisualReviewProvider(props: VisualReviewProps) {
  const key = reviewStoreKey(props.scopeKey, props.target, props.source);
  return (
    <BoundReview
      key={JSON.stringify([
        props.scopeKey,
        props.target,
        props.source.path,
        props.source.attachmentId,
        props.source.kind,
        key,
      ])}
      {...props}
      storage={key}
    />
  );
}
function BoundReview({
  source,
  target,
  children,
  storage,
}: VisualReviewProps & { storage: string | null }) {
  const [mode, setMode] = useState(false);
  const [current, setCurrent] = useState<ReviewPick | null>(null);
  const [marks, setMarks] = useState<VisualMark[]>(
    () => readLocal().find(([k]) => k === storage)?.[1] ?? [],
  );
  const update = (next: VisualMark[]) => {
    setMarks(next);
    storeLocal(storage, next);
  };
  return (
    <Ctx.Provider
      value={{
        source,
        target,
        mode,
        toggle: () => {
          setMode(!mode);
          setCurrent(null);
        },
        current,
        pick: (value) => setCurrent({ ...value, id: randomUUID() }),
        dismiss: () => setCurrent(null),
        marks,
        save: (mark) =>
          update(
            marks.some((m) => m.id === mark.id)
              ? marks.map((m) => (m.id === mark.id ? mark : m))
              : [...marks, mark].slice(-32),
          ),
        remove: (id) => {
          const draft = useComposerDraftStore.getState();
          if (
            draft
              .getComposerDraft(target)
              ?.reviewComments.some(
                (m) =>
                  m.id === id &&
                  m.sectionId ===
                    "visual:".concat(source.attachmentId ?? source.path).slice(0, 255),
              )
          ) {
            draft.removeReviewComment(target, id);
          }
          update(marks.filter((x) => x.id !== id));
        },
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
export function VisualReviewToolbar({ onJump }: { onJump?: (pageIndex: number) => void }) {
  const ctx = useVisualReview();
  const { locale } = useI18n();
  const focus = useFocusFileReviewComposer(ctx?.target);
  const staged = useComposerDraftStore((state) => {
    if (!ctx?.marks.length) return 0;
    const comments = state.getComposerDraft(ctx.target)?.reviewComments;
    return comments?.filter((entry) => ctx.marks.some((mark) => mark.id === entry.id)).length ?? 0;
  });
  if (!ctx) return null;
  const zh = locale === "zh-CN";
  const { mode, marks } = ctx;
  return (
    <span className="inline-flex min-w-0 shrink-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={() => {
                ctx.toggle();
                if (mode && staged) focus();
              }}
              aria-pressed={mode}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs font-medium whitespace-nowrap hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary focus-visible:ring-2 focus-visible:ring-inset"
            >
              {mode ? (
                <CheckIcon aria-hidden className="size-3.5" />
              ) : (
                <ScanLineIcon aria-hidden className="size-3.5" />
              )}
              {mode ? (zh ? "完成" : "Done") : zh ? "设计批注" : "Annotate"}
            </button>
          }
        />
        <TooltipPopup>
          {zh
            ? "点击对象、拖出矩形或画圈，添加的批注可在聊天里一起发送"
            : "Click an object, draw a box or circle an area. Send your notes together from chat."}
        </TooltipPopup>
      </Tooltip>
      {marks.length > 0 && onJump && (
        <label className="relative flex h-6 cursor-pointer items-center rounded-md bg-muted px-1.5 text-xs tabular-nums">
          {zh ? "批注" : "Notes"} {marks.length}
          <select
            className="absolute inset-0 w-full cursor-pointer opacity-0"
            aria-label={zh ? "定位批注" : "Jump to annotation"}
            value=""
            onChange={(event) => {
              const mark = marks.find((m) => m.id === event.target.value);
              if (mark) {
                ctx.dismiss();
                onJump(mark.selection.pageIndex);
              }
            }}
          >
            <option value="" disabled>
              {zh ? "定位批注" : "Jump to annotation"}
            </option>
            {marks.map((m, i) => (
              <option key={m.id} value={m.id}>
                #{i + 1} ·{" "}
                {zh
                  ? "第 " + (m.selection.pageIndex + 1) + " 页"
                  : (ctx.source.kind === "pptx" ? "Slide " : "Page ") +
                    (m.selection.pageIndex + 1)}{" "}
                · {m.comment.slice(0, 64)}
              </option>
            ))}
          </select>
        </label>
      )}
      {mode && staged > 0 && (
        <span role="status" className="text-xs text-muted-foreground tabular-nums">
          {zh ? "草稿 " + staged : staged + " staged"}
        </span>
      )}
    </span>
  );
}
