import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import {
  lazy,
  Suspense,
  useLayoutEffect,
  useContext,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type RefObject,
} from "react";
import { useFocusFileReviewComposer } from "../../chat/fileWorkspaceLayout";
import { Popover, PopoverPopup } from "../../ui/popover";
import { cn } from "~/lib/utils";
import { useI18n } from "~/i18n/WebI18nContext";
import { CheckIcon, XIcon } from "lucide-react";
import { captureRegion, attachVisualReview } from "./visualReviewComposer";
import { useVisualReview, type ReviewPick } from "./VisualReviewProvider";
import {
  completeSelection,
  normalizedRect,
  pointAt,
  type VisualSelection,
  type ReviewIntent,
  type ReviewPoint,
  type ReviewRect,
  type SlideReviewShape,
  type VisualMark,
} from "./geometry";
import type { OfficeProposal } from "../office/officeProposal";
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
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  if (!ctx) return null;
  const zh = locale === "zh-CN";
  const choose = (
    area: Pick<VisualSelection, "bounds" | "shape" | "outline">,
    mark?: VisualMark,
  ) => {
    const parent = root.current?.parentElement;
    if (!parent) return;
    const box = parent.getBoundingClientRect();
    const { bounds: b, shape } = area;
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
        ...area,
        ...(quote ? { quote: quote.slice(0, 1800) } : {}),
        ...(slidePart ? { slidePart } : {}),
      },
      crop: captureRegion(parent.querySelector("canvas,img"), b, area.outline),
      ...(mark ? { mark } : {}),
    });
  };
  const current = ctx.current?.selection.pageIndex === pageIndex ? ctx.current : null;
  return (
    <div
      ref={root}
      className="pointer-events-none absolute inset-0"
      data-file-review-layer={pageIndex}
    >
      {ctx.mode && <SelectionSurface zh={zh} shapes={shapes} onSelect={choose} exit={ctx.toggle} />}
      {ctx.marks.map(
        (m, i) =>
          m.selection.pageIndex === pageIndex && (
            <div
              key={m.id}
              style={styleFor(m.selection.bounds)}
              className="pointer-events-none absolute"
            >
              {current?.mark?.id !== m.id && (
                <Outline bounds={m.selection.bounds} points={m.selection.outline} />
              )}
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={zh ? `打开批注：${m.comment}` : `Open annotation: ${m.comment}`}
                      className={cn(
                        "pointer-events-auto absolute flex size-5 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground shadow-sm ring-2 ring-background motion-safe:transition-transform hover:scale-110 focus-visible:outline-ring",
                        m.selection.bounds.y >= 0.09
                          ? "bottom-full mb-1 rounded-bl-sm"
                          : "top-full mt-1 rounded-tl-sm",
                        m.selection.bounds.x > 0.9 ? "right-0" : "left-0",
                      )}
                      onClick={() => choose(m.selection, m)}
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
      {current && (
        <>
          <div ref={anchor} className="absolute" style={styleFor(current.selection.bounds)}>
            <Outline bounds={current.selection.bounds} points={current.selection.outline} active />
          </div>
          <SelectionPopover anchor={anchor} key={current.id} pick={current} />
        </>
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
      crop: captureRegion(page.parentElement?.querySelector("canvas") ?? null, bounds),
    });
  };
}
function Outline({
  bounds,
  points,
  active,
}: {
  bounds: ReviewRect;
  points: readonly ReviewPoint[] | undefined;
  active?: boolean;
}) {
  if (!points)
    return (
      <div
        className={
          active
            ? "absolute inset-0 rounded-sm border-2 border-primary bg-primary/10"
            : "absolute inset-0 rounded-sm border border-primary/75 bg-primary/5"
        }
      />
    );
  return (
    <svg
      aria-hidden
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="absolute inset-0 size-full overflow-visible fill-primary/5 stroke-primary"
    >
      <polygon
        strokeWidth={active ? 2.5 : 1.75}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        points={points
          .map((p) =>
            [
              (100 * (p.x - bounds.x)) / bounds.width,
              (100 * (p.y - bounds.y)) / bounds.height,
            ].join(","),
          )
          .join(" ")}
      />
    </svg>
  );
}

function SelectionSurface({
  zh,
  shapes,
  onSelect,
  exit,
}: {
  zh: boolean;
  shapes: readonly SlideReviewShape[];
  onSelect(area: Pick<VisualSelection, "bounds" | "shape" | "outline">): void;
  exit(): void;
}) {
  const drag = useRef<{ id: number; rect: DOMRect; points: ReviewPoint[] } | null>(null);
  const stroke = useRef<SVGPolylineElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const clear = () => {
    drag.current = null;
    stroke.current?.removeAttribute("points");
    if (box.current) box.current.hidden = true;
  };
  const cancel = (e: PointerEvent) => {
    if (drag.current?.id === e.pointerId) clear();
  };
  return (
    <>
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
          if (e.button !== 0 || !e.isPrimary || drag.current) return;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          drag.current = { id: e.pointerId, rect, points: [pointAt(rect, e.clientX, e.clientY)] };
        }}
        onPointerMove={(e) => {
          const active = drag.current;
          if (!active || active.id !== e.pointerId) return;
          const { points, rect } = active;
          const point = pointAt(rect, e.clientX, e.clientY),
            last = points.at(-1)!;
          if (Math.hypot((point.x - last.x) * rect.width, (point.y - last.y) * rect.height) < 2)
            return;
          if (points.length >= 256) active.points = points.filter((_, i) => i % 2 === 0);
          active.points.push(point);
          stroke.current?.setAttribute(
            "points",
            active.points.map((p) => [100 * p.x, 100 * p.y].join(",")).join(" "),
          );
          if (box.current) {
            box.current.hidden = false;
            Object.assign(box.current.style, styleFor(normalizedRect(points[0]!, point)));
          }
        }}
        onPointerUp={(e) => {
          const active = drag.current;
          if (!active || active.id !== e.pointerId) return;
          const { points, rect } = active;
          clear();
          points.push(pointAt(rect, e.clientX, e.clientY));
          const area = completeSelection(points, rect.width, rect.height, shapes);
          if (area) onSelect(area);
        }}
        onLostPointerCapture={cancel}
        onPointerCancel={cancel}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (drag.current) clear();
            else exit();
          } else if ((e.key === "Enter" || e.key === " ") && !drag.current) {
            e.preventDefault();
            onSelect({ bounds: { x: 0, y: 0, width: 1, height: 1 } });
          }
        }}
      />
      <div
        ref={box}
        hidden
        className="pointer-events-none absolute rounded-sm border border-dashed border-primary/70 bg-primary/5"
      />
      <svg
        aria-hidden
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        fill="none"
        className="pointer-events-none absolute inset-0 size-full stroke-primary"
      >
        <polyline
          ref={stroke}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </>
  );
}

function SelectionPopover({
  pick,
  anchor,
}: {
  pick: ReviewPick;
  anchor: RefObject<HTMLDivElement | null>;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel crop delivery when the displayed file or selection leaves the screen.
  useLayoutEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [],
  );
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
  const save = async (keepSelecting = false, prompt?: string, proposal?: OfficeProposal) => {
    if (pending.current || !comment.trim()) return false;
    const action = new AbortController();
    pending.current = action;
    setBusy(true);
    setNotice("");
    const mark: VisualMark = {
      id: pick.mark?.id ?? pick.id,
      selection: pick.selection,
      comment: comment.trim(),
      intent,
      ...(proposal ? { proposal } : {}),
    };
    try {
      const crop = await pick.crop;
      await attachVisualReview(ctx.target, ctx.source, mark, crop, prompt, action.signal);
    } catch {
      if (!action.signal.aborted) {
        pending.current = null;
        setBusy(false);
        setNotice(zh ? "未能加入聊天，请重试。" : "Could not add to chat. Try again.");
      }
      return false;
    }
    ctx.save(mark);
    if (ctx.mode && !keepSelecting) ctx.toggle();
    else ctx.dismiss();
    if (!keepSelecting) focusComposer();
    return true;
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
  return (
    <Popover
      open
      onOpenChange={(open, details) => {
        if (!open && (details.reason === "escape-key" || !comment.trim())) ctx.dismiss();
      }}
    >
      <PopoverPopup
        anchor={anchor}
        sideOffset={10}
        width="md"
        padding="compact"
        initialFocus={editor}
        finalFocus={false}
        aria-label={zh ? "圈选批注" : "Selection annotation"}
      >
        <div className="flex flex-col gap-2 py-1">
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
            ref={editor}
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
            readOnly={busy}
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
                proposal={pick.mark?.proposal}
                onRequestChange={(prompt, proposal) => save(ctx.mode, prompt, proposal)}
              />
            </Suspense>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
