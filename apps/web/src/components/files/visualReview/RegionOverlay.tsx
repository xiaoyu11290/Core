import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import {
  lazy,
  Suspense,
  useContext,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { useFocusFileReviewComposer } from "../../chat/fileWorkspaceLayout";
import { createPortal } from "react-dom";
import { randomUUID } from "~/lib/utils";
import { useI18n } from "~/i18n/WebI18nContext";
import { CheckIcon, XIcon } from "lucide-react";
import { captureRegion, attachVisualReview } from "./visualReviewComposer";
import { useVisualReview, type ReviewPick } from "./VisualReviewProvider";
import {
  matchShape,
  normalizedRect,
  pointAt,
  regionForPoint,
  type ReviewIntent,
  type ReviewPoint,
  type ReviewRect,
  type SlideReviewShape,
  type VisualMark,
} from "./geometry";
import { OfficeEditSourceContext, OfficeOriginalBytesContext } from "../office/officeEditSource";
const OfficeTextEditControls = lazy(() =>
  import("../office/OfficeTextEditControls").then((m) => ({ default: m.OfficeTextEditControls })),
);
function styleFor(b: ReviewRect): CSSProperties {
  return {
    left: b.x * 100 + "%",
    top: b.y * 100 + "%",
    width: b.width * 100 + "%",
    height: b.height * 100 + "%",
  };
}
const actionClass =
  "inline-flex min-h-7 items-center justify-center rounded-lg px-2 py-1 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm";
export function RegionOverlay({
  pageIndex,
  shapes = [],
  slidePart,
}: {
  pageIndex: number;
  shapes?: readonly SlideReviewShape[] | undefined;
  slidePart?: string | undefined;
}) {
  const ctx = useVisualReview(),
    { locale } = useI18n();
  const root = useRef<HTMLDivElement>(null),
    start = useRef<ReviewPoint | null>(null);
  const [drag, setDrag] = useState<ReviewRect | null>(null);
  if (!ctx) return null;
  const zh = locale === "zh-CN";
  const frame = () => root.current?.parentElement;
  const choose = (b: ReviewRect, at: { x: number; y: number }, mark?: VisualMark) => {
    const parent = frame();
    if (!parent) return;
    const box = parent.getBoundingClientRect();
    const shape = matchShape(b, shapes);
    const pieces =
      ctx.source.kind === "docx"
        ? [...parent.querySelectorAll<HTMLElement>("[data-review-word]")]
            .filter((e) => {
              const s = e.getBoundingClientRect();
              return (
                s.right > box.left + b.x * box.width &&
                s.left < box.left + (b.x + b.width) * box.width &&
                s.bottom > box.top + b.y * box.height &&
                s.top < box.top + (b.y + b.height) * box.height
              );
            })
            .slice(0, 30)
            .map((e) => e.textContent ?? "")
        : [];
    const quote = shape?.text || (pieces.length === 1 ? pieces[0] : undefined);
    ctx.pick({
      selection: mark?.selection ?? {
        pageIndex,
        bounds: b,
        ...(shape ? { shape } : {}),
        ...(quote ? { quote: quote.slice(0, 1800) } : {}),
        ...(slidePart ? { slidePart } : {}),
      },
      at,
      crop: captureRegion(parent.querySelector("canvas,img"), b),
      ...(mark ? { mark } : {}),
    });
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    start.current = null;
    setDrag(null);
    if (!s || !root.current) return;
    const rect = root.current.getBoundingClientRect(),
      p = pointAt(rect, e.clientX, e.clientY);
    const click = Math.abs(s.x - p.x) * rect.width < 4 && Math.abs(s.y - p.y) * rect.height < 4;
    const box = click ? regionForPoint(p) : normalizedRect(s, p);
    if (box.width <= 0 || box.height <= 0) return;
    const shape = click ? matchShape(box, shapes) : undefined;
    choose(shape?.bounds ?? box, { x: e.clientX, y: e.clientY });
  };
  const current = ctx.current?.selection.pageIndex === pageIndex ? ctx.current : null;
  return (
    <div
      ref={root}
      className="pointer-events-none absolute inset-0"
      data-file-review-layer={pageIndex}
    >
      {ctx.mode ? (
        <div
          tabIndex={0}
          role="button"
          aria-label={
            zh
              ? "拖动圈选区域，或按回车选中整页"
              : "Drag to select an area, or press Enter to select the page"
          }
          className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none focus-visible:ring-2 focus-visible:ring-inset"
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = pointAt(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
            setDrag(null);
          }}
          onPointerMove={(e) => {
            if (start.current && e.isPrimary)
              setDrag(
                normalizedRect(
                  start.current,
                  pointAt(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY),
                ),
              );
          }}
          onPointerUp={end}
          onLostPointerCapture={() => {
            start.current = null;
            setDrag(null);
          }}
          onPointerCancel={() => {
            start.current = null;
            setDrag(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              choose(
                { x: 0, y: 0, width: 1, height: 1 },
                { x: r.left + r.width / 2, y: r.top + r.height / 2 },
              );
            } else if (e.key === "Escape") {
              ctx.toggle();
            }
          }}
        />
      ) : null}
      {ctx.marks.map(
        (m, i) =>
          m.selection.pageIndex === pageIndex && (
            <div
              key={m.id}
              style={styleFor(m.selection.bounds)}
              className="pointer-events-none absolute rounded-sm border border-primary/75 bg-primary/5"
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={zh ? `打开批注：${m.comment}` : `Open annotation: ${m.comment}`}
                      className="pointer-events-auto absolute left-0 top-0 flex size-6 -translate-x-1 -translate-y-1 items-center justify-center rounded-full rounded-bl-sm bg-primary text-xs font-semibold text-primary-foreground shadow-md ring-2 ring-background motion-safe:transition-transform hover:scale-110"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        choose(m.selection.bounds, { x: r.right, y: r.bottom }, m);
                      }}
                    >
                      {i + 1}
                    </button>
                  }
                />
                <TooltipPopup>{m.comment}</TooltipPopup>
              </Tooltip>
            </div>
          ),
      )}
      {(drag || current) && (
        <div
          style={styleFor(drag ?? current!.selection.bounds)}
          className="absolute rounded-sm border-2 border-primary bg-primary/10"
        />
      )}
      {current && (
        <SelectionPopover
          key={
            current.mark?.id ?? JSON.stringify([current.selection.bounds, current.selection.quote])
          }
          pick={current}
        />
      )}
    </div>
  );
}
export function useWordSelection(pageIndex: number) {
  const ctx = useVisualReview();
  return (page: HTMLElement) => {
    if (!ctx || ctx.mode) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return;
    const range = sel.getRangeAt(0);
    if (!page.contains(range.startContainer) || !page.contains(range.endContainer)) return;
    const quote = sel.toString().trim();
    if (!quote || quote.length > 1800) return;
    const r = range.getBoundingClientRect(),
      box = page.getBoundingClientRect();
    if (!box.width || !box.height || !r.width || !r.height) return;
    const bounds = normalizedRect(pointAt(box, r.left, r.top), pointAt(box, r.right, r.bottom));
    ctx.pick({
      selection: { pageIndex, bounds, quote },
      at: { x: r.right, y: r.bottom },
      crop: captureRegion(page.parentElement?.querySelector("canvas") ?? null, bounds),
    });
  };
}
function SelectionPopover({ pick }: { pick: ReviewPick }) {
  const ctx = useVisualReview()!,
    { locale } = useI18n();
  const officeSource = useContext(OfficeEditSourceContext),
    originalBytes = useContext(OfficeOriginalBytesContext);
  const focusComposer = useFocusFileReviewComposer(ctx.target);
  const zh = locale === "zh-CN";
  const [comment, setComment] = useState(pick.mark?.comment ?? ""),
    [intent, setIntent] = useState<ReviewIntent>(pick.mark?.intent ?? "modify"),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const save = async (keepSelecting = false, proposal?: string) => {
    if (busy || !comment.trim()) return;
    setBusy(true);
    setNotice("");
    const mark: VisualMark = {
      id: pick.mark?.id ?? randomUUID(),
      selection: pick.selection,
      comment: comment.trim(),
      intent,
    };
    try {
      const crop = await pick.crop;
      await attachVisualReview(ctx.target, ctx.source, mark, crop, proposal);
      ctx.save(mark);
      ctx.dismiss();
      if (!keepSelecting) focusComposer();
    } catch {
      setNotice(zh ? "未能加入聊天，请重试。" : "Could not add to chat. Try again.");
    }
    setBusy(false);
  };
  const s = pick.selection;
  const editTarget =
    ctx.source.kind === "docx" && s.quote
      ? { kind: "docx" as const, text: s.quote }
      : ctx.source.kind === "pptx" && s.shape?.text
        ? {
            kind: "pptx" as const,
            slideIndex: s.pageIndex,
            shapeId: s.shape.id,
            text: s.shape.text,
          }
        : null;
  const label =
    ctx.source.kind === "image"
      ? zh
        ? "图片"
        : "Image"
      : ctx.source.kind === "pptx"
        ? zh
          ? `幻灯片 ${s.pageIndex + 1}`
          : `Slide ${s.pageIndex + 1}`
        : zh
          ? `第 ${s.pageIndex + 1} 页`
          : `Page ${s.pageIndex + 1}`;
  const editing = !!editTarget && !!officeSource && !!originalBytes;
  return createPortal(
    <div
      role="dialog"
      aria-label={zh ? "圈选批注" : "Selection annotation"}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          ctx.dismiss();
        }
      }}
      className="fixed z-[100] flex max-h-[min(60vh,440px)] flex-col gap-2 overflow-y-auto rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl"
      style={{
        width: "min(300px, calc(100vw - 20px))",
        left: Math.max(10, Math.min(window.innerWidth - 310, pick.at.x - 18)),
        top: Math.max(
          10,
          Math.min(
            window.innerHeight - Math.min(window.innerHeight * 0.6, 440) - 10,
            pick.at.y + 10,
          ),
        ),
      }}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <Tooltip>
          <TooltipTrigger
            render={
              <span className="min-w-0 truncate font-medium">
                {label}
                {s.shape ? ` · ${s.shape.name}` : ""} · {ctx.source.path.split(/[\\/]/).pop()}
              </span>
            }
          />
          <TooltipPopup>{ctx.source.path}</TooltipPopup>
        </Tooltip>
        <button
          type="button"
          aria-label={zh ? "关闭批注" : "Close annotation"}
          className={actionClass}
          onClick={ctx.dismiss}
        >
          <XIcon aria-hidden className="size-3.5" />
        </button>
      </div>
      {s.quote ? (
        <blockquote className="line-clamp-2 border-l-2 pl-2 text-xs text-muted-foreground">
          {s.quote}
        </blockquote>
      ) : null}
      <div className="flex self-start gap-1 rounded-xl bg-muted p-1 text-muted-foreground">
        <button
          className={actionClass}
          type="button"
          aria-pressed={intent === "modify"}
          onClick={() => {
            setIntent("modify");
            setNotice("");
          }}
        >
          {zh ? "请求修改" : "Ask for changes"}
        </button>
        <button
          className={actionClass}
          type="button"
          aria-pressed={intent === "ask"}
          onClick={() => {
            setIntent("ask");
            setNotice("");
          }}
        >
          {zh ? "提问" : "Ask a question"}
        </button>
      </div>
      <textarea
        ref={focusAnnotation}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.nativeEvent.isComposing &&
            (event.metaKey || event.ctrlKey) &&
            !(intent === "modify" && editing)
          ) {
            event.preventDefault();
            event.stopPropagation();
            void save(ctx.mode);
          }
        }}
        aria-label={zh ? "批注内容" : "Annotation text"}
        className="min-h-20 resize-y rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:border-ring"
        placeholder={
          intent === "ask"
            ? zh
              ? "你想了解什么？"
              : "What would you like to know?"
            : zh
              ? "你希望这里如何修改？"
              : "What should change here?"
        }
        maxLength={2400}
        value={comment}
        onChange={(e) => {
          setComment(e.target.value);
          setNotice("");
        }}
      />
      <div className="flex flex-wrap items-center justify-end gap-1">
        {ctx.mode && !(intent === "modify" && editing) && (
          <button
            type="button"
            className={actionClass}
            disabled={busy || !comment.trim()}
            onClick={() => void save(true)}
          >
            {zh ? "添加并继续" : "Add another"}
          </button>
        )}
        {!(intent === "modify" && editing) && (
          <button
            className="inline-flex min-h-7 items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-45"
            type="button"
            disabled={busy || !comment.trim()}
            onClick={() => void save()}
          >
            <CheckIcon className="size-3.5" aria-hidden />
            {zh ? "加入聊天" : "Add to chat"}
          </button>
        )}
        {pick.mark && (
          <button
            type="button"
            className={actionClass}
            disabled={busy}
            onClick={() => {
              ctx.remove(pick.mark!.id);
              ctx.dismiss();
            }}
          >
            {zh ? "删除标记" : "Remove mark"}
          </button>
        )}
      </div>
      {notice ? (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      ) : null}
      {intent === "modify" && editing && editTarget ? (
        <Suspense fallback={null}>
          <OfficeTextEditControls
            target={editTarget}
            instruction={comment}
            onRequestChange={(prompt) => void save(ctx.mode, prompt)}
          />
        </Suspense>
      ) : null}
    </div>,
    document.body,
  );
}

function focusAnnotation(node: HTMLTextAreaElement | null) {
  node?.focus({ preventScroll: true });
}
