import { randomUUID } from "~/lib/utils";
import { useRef, useState, type PointerEvent as BoardEvent } from "react";
import {
  BoldIcon,
  PaintBucketIcon,
  ArrowDownToLineIcon,
  ArrowUpToLineIcon,
  ArrowUpRightIcon,
  CircleIcon,
  CopyIcon,
  DownloadIcon,
  HandIcon,
  ImagePlusIcon,
  MessageCirclePlusIcon,
  MinusIcon,
  MousePointer2Icon,
  PencilIcon,
  PlusIcon,
  Redo2Icon,
  ScanIcon,
  SquareIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useI18n } from "~/i18n/WebI18nContext";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import {
  boardFeedback,
  clamp,
  emptyBoard,
  fitBoard,
  mark,
  moveLayer,
  resizeLayer,
  stroke,
  type Board,
  type Layer,
  type Point,
} from "./designBoard";
import { useDesignViewport } from "./useDesignViewport";
import { useDesignDraft } from "./useDesignDraft";
import "./designCanvas.css";

const tools = [
  ["select", MousePointer2Icon, "Select", "选择"],
  ["pan", HandIcon, "Pan", "平移"],
  ["pen", PencilIcon, "Draw", "画笔"],
  ["box", SquareIcon, "Rectangle", "矩形"],
  ["ellipse", CircleIcon, "Ellipse", "椭圆"],
  ["arrow", ArrowUpRightIcon, "Arrow", "箭头"],
  ["text", TypeIcon, "Text", "文字"],
  ["pin", MessageCirclePlusIcon, "Comment", "批注"],
] as const;
type Tool = (typeof tools)[number][0];
const formats = [
  [1440, 900, "Web", "网页"],
  [390, 844, "Phone", "手机"],
  [1080, 1080, "Square", "方形"],
  [1080, 1440, "Poster", "海报"],
  [1600, 900, "Slides", "演示"],
] as const;
const paper = "#ffffff";
const inks = ["#222633", "#4666ef", "#ef495a", "#f49a14", "#069273", "#9950db"];
type Gesture = {
  id: number;
  start: Point;
  points: Point[];
  op: Tool | "resize";
  layer: Layer | undefined;
  offset: Point;
};
const zero = { x: 0, y: 0 };
function replace(board: Board, layer: Layer): Board {
  return { ...board, items: board.items.map((item) => (item.id === layer.id ? layer : item)) };
}
const lineSpacing = 1.25;

function fontSize(layer: Layer) {
  return layer.h / (1 + ((layer.text ?? "").split("\n").length - 1) * lineSpacing);
}

function layoutText(layer: Layer, board: Board, text: string, size = fontSize(layer)) {
  const lines = text.split("\n");
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return { ...layer, text };
  ctx.font = (layer.bold ? "700 " : "500 ") + size + "px system-ui, sans-serif";
  const w = Math.max(8, ...lines.map((line) => ctx.measureText(line).width)) + 1;
  const h = size * (1 + (lines.length - 1) * lineSpacing);
  const ratio = Math.min(1, board.width / w, board.height / h);
  return moveLayer({ ...layer, text, w: w * ratio, h: h * ratio }, zero, board);
}

function artwork(item: Layer, number: number) {
  const { w, h, color } = item;
  switch (item.kind) {
    case "image":
      return <image href={item.image} width={w} height={h} />;
    case "pin":
      return (
        <>
          <circle cx={w / 2} cy={h / 2} r={w / 2 - 1} fill={color} stroke={paper} strokeWidth={2} />
          <text
            x={w / 2}
            y={h / 2 + 6}
            fontSize="18"
            fontWeight="bold"
            textAnchor="middle"
            fill={paper}
          >
            {number}
          </text>
        </>
      );
    case "text": {
      const size = fontSize(item);
      return (
        <text
          fontSize={size}
          fontWeight={item.bold ? "700" : "500"}
          fill={color}
          style={{ whiteSpace: "pre" }}
        >
          {(item.text ?? "").split("\n").map((line, i) => {
            const y = size * (0.82 + i * lineSpacing);
            return (
              <tspan key={y} x={0} y={y}>
                {line}
              </tspan>
            );
          })}
        </text>
      );
    }
    case "pen":
      return (
        <svg
          width={w}
          height={h}
          viewBox={"0 0 " + (item.inkWidth ?? w) + " " + (item.inkHeight ?? h)}
          overflow="visible"
        >
          <polyline
            points={item.path}
            fill="none"
            stroke={color}
            strokeWidth={4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "box":
      return (
        <rect
          width={w}
          height={h}
          rx={Math.min(8, w / 5, h / 5)}
          fill={item.filled ? color : "transparent"}
          stroke={color}
          strokeWidth="4"
        />
      );
    case "ellipse":
      return (
        <ellipse
          cx={w / 2}
          cy={h / 2}
          rx={w / 2}
          ry={h / 2}
          fill={item.filled ? color : "transparent"}
          stroke={color}
          strokeWidth="4"
        />
      );
    case "arrow": {
      const x = item.flipX ? 0 : w,
        y = item.flipY ? 0 : h,
        angle = (Math.atan2(2 * y - h, 2 * x - w) * 180) / Math.PI;
      return (
        <g fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
          <line x1={w - x} y1={h - y} x2={x} y2={y} />
          <path
            d="M-16 -8 L0 0 L-16 8"
            transform={"translate(" + x + " " + y + ") rotate(" + angle + ")"}
          />
        </g>
      );
    }
  }
}

function vectorFile(svg: SVGSVGElement, board: Board) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.querySelectorAll("[data-editor-only]").forEach((el) => el.remove());
  copy.querySelectorAll("[data-layer]").forEach((el) => el.removeAttribute("data-layer"));
  copy.removeAttribute("aria-busy");
  copy.removeAttribute("style");
  copy.setAttribute("width", String(board.width));
  copy.setAttribute("height", String(board.height));
  return new File([new XMLSerializer().serializeToString(copy)], "Design.svg", {
    type: "image/svg+xml",
  });
}

async function rasterize(svg: File, board: Board) {
  const url = URL.createObjectURL(svg);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const c = document.createElement("canvas");
    c.width = board.width;
    c.height = board.height;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error();
    ctx.drawImage(image, 0, 0);
    const png = await new Promise<Blob | null>((done) => c.toBlob(done, "image/png"));
    if (!png) throw new Error();
    return new File([png], "Design.png", { type: "image/png" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadReference(file: File) {
  if (!/^image\/(png|jpeg|webp|avif)$/i.test(file.type) || file.size > 20 * 1024 * 1024)
    throw new Error();
  const image = await createImageBitmap(file);
  try {
    const c = document.createElement("canvas");
    const scale = Math.min(1, 1920 / Math.max(image.width, image.height));
    c.width = Math.max(1, Math.round(image.width * scale));
    c.height = Math.max(1, Math.round(image.height * scale));
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error();
    ctx.drawImage(image, 0, 0, c.width, c.height);
    return { url: c.toDataURL("image/webp", 0.95), w: c.width, h: c.height };
  } finally {
    image.close();
  }
}

export default function DesignCanvas({
  draftKey,
  close,
  attach,
  insert,
}: {
  draftKey: string | undefined;
  close: () => void;
  attach: (files: File[]) => Promise<boolean>;
  insert: (text: string) => void;
}) {
  const { locale, t } = useI18n(),
    zh = locale.startsWith("zh");
  const label = (en: string, cn: string) => (zh ? cn : en);
  const { board, status, save, flush } = useDesignDraft(draftKey);
  const [tool, setTool] = useState<Tool>("select");
  const [selected, setSelected] = useState("");
  const [color, setColor] = useState(inks[1]!);
  const [preview, setPreview] = useState<Layer>();
  const [working, setBusy] = useState(false);
  const busy = working || status === "opening";
  const [error, setError] = useState("");
  async function dismiss() {
    setBusy(true);
    const stored = await flush();
    if (stored === false || (status === "unavailable" && board.items.length)) {
      setBusy(false);
      return;
    }
    close();
  }
  const [past, setPast] = useState<Board[]>([]),
    [future, setFuture] = useState<Board[]>([]);
  const gesture = useRef<Gesture | null>(null);
  const pen = useRef<SVGPolylineElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { svg, connect, zoom, pan, setPan, resetView, hand, setHand, stepZoom, frameLayer } =
    useDesignViewport(gesture);
  const activeTool = hand ? "pan" : tool;
  const selection = board.items.find((i) => i.id === selected);
  const layers = board.items.filter((i) => i.kind !== "pin").reverse();
  const pins = board.items.filter((i) => i.kind === "pin");
  const drawn = preview
    ? board.items.some((i) => i.id === preview.id)
      ? replace(board, preview).items
      : [...board.items, preview]
    : board.items;
  const active = drawn.find((i) => i.id === selected);
  const current = useRef("");
  function commit(next: Board, id = "", typing = false) {
    const coalesced = typing && current.current === id;
    if (!coalesced) {
      setPast([...past.slice(-34), board]);
    }
    current.current = typing ? id : "";
    setFuture([]);
    save(next, coalesced);
    setSelected(id);
    setError("");
  }
  function history(redo = false) {
    const next = (redo ? future : past).at(-1);
    if (!next) return;
    setPast(redo ? [...past, board] : past.slice(0, -1));
    setFuture(redo ? future.slice(0, -1) : [...future, board]);
    current.current = "";
    save(next);
    setSelected("");
    setError("");
  }
  function add(item: Layer) {
    commit({ ...board, items: [...board.items, item] }, item.id);
    setTool("select");
  }
  function duplicate() {
    if (!selection || selection.kind === "pin") return;
    add({ ...moveLayer(selection, { x: 18, y: 18 }, board), id: randomUUID() });
  }
  function remove() {
    if (selection) commit({ ...board, items: board.items.filter((i) => i !== selection) });
  }
  async function importImage(file: File | undefined) {
    if (!file || busy || gesture.current) return;
    setBusy(true);
    try {
      const { url, w, h } = await loadReference(file);
      if (!svg.current) return;
      const base = board.items.length ? board : { width: w, height: h, items: [] };
      const scale = Math.min(base.width / w, base.height / h) * (board.items.length ? 0.7 : 1);
      const layer = {
        ...mark("image", zero, { x: w * scale, y: h * scale }, color),
        image: url,
        x: (base.width - w * scale) / 2,
        y: (base.height - h * scale) / 2,
      };
      commit({ ...base, items: [...base.items, layer] }, layer.id);
      resetView();
      setTool("select");
    } catch {
      setError(
        label(
          "Use a PNG, JPEG, WebP or AVIF image under 20 MB.",
          "请使用 20 MB 以内的 PNG、JPEG、WebP 或 AVIF 图片。",
        ),
      );
    }
    setBusy(false);
  }
  async function finish(download?: "png" | "svg") {
    if (!svg.current || busy || gesture.current) return;
    if (!download) {
      const empty = pins.find((i) => !i.text?.trim());
      if (empty) {
        setSelected(empty.id);
        setError(label("Add a comment for this pin.", "请补充这个标记的修改要求。"));
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      const vector = vectorFile(svg.current, board);
      const output = download === "svg" ? vector : await rasterize(vector, board);
      if (!svg.current) return;
      if (download) {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(output);
        link.download = output.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      } else if (await attach([output])) {
        if (!svg.current) return;
        const feedback = boardFeedback(board, zh);
        if (feedback) insert(feedback);
        await flush();
        close();
      } else
        setError(
          label(
            "Could not add the image. Your edits are intact. Check attachment limits and retry.",
            "图片未能加入草稿，画布内容已保留。请检查附件限制后重试。",
          ),
        );
    } catch {
      setError(label("Export failed. Your edits are intact.", "导出失败，画布内容已保留。"));
    }
    setBusy(false);
  }
  function point(e: BoardEvent) {
    const m = svg.current!.getScreenCTM()!;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: Math.round(clamp(p.x, board.width)), y: Math.round(clamp(p.y, board.height)) };
  }
  function appendInk({ x, y }: Point) {
    if (!svg.current || !pen.current) return;
    const point = svg.current.createSVGPoint();
    point.x = x;
    point.y = y;
    pen.current.points.appendItem(point);
  }
  function down(e: BoardEvent<HTMLDivElement>) {
    if ((e.button !== 0 && e.button !== 1) || busy || gesture.current || !svg.current) return;
    const action = e.button === 1 ? "pan" : activeTool;
    const el = e.target as Element;
    e.currentTarget.focus({ preventScroll: true });
    if (action !== "pan" && !svg.current.contains(el)) {
      setSelected("");
      return;
    }
    e.preventDefault();
    const start = point(e);
    const id = el.closest("[data-layer]")?.getAttribute("data-layer");
    const layer = board.items.find((i) => i.id === id);
    const op = action === "select" && el.hasAttribute("data-size") ? "resize" : action;
    current.current = "";
    if (op === "pin" || op === "text") {
      add(
        moveLayer(
          mark(op, start, start, op === "pin" && !inks.includes(color) ? inks[1]! : color),
          zero,
          board,
        ),
      );
      return;
    }
    if (op === "select") {
      setSelected(id ?? "");
      if (!layer) return;
    } else if (op !== "resize" && op !== "pan") setSelected("");
    if (op === "pen") appendInk(start);
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = {
      id: e.pointerId,
      start,
      points: [start],
      layer,
      op,
      offset: { x: pan.x - e.clientX, y: pan.y - e.clientY },
    };
  }
  function cancel() {
    pen.current?.points.clear();
    gesture.current = null;
    setPreview(undefined);
  }
  function drag(e: BoardEvent<HTMLDivElement>, end = false) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const { op, layer, start, points, offset } = g;
    if (end) cancel();
    if (op === "pan") {
      setPan({ x: e.clientX + offset.x, y: e.clientY + offset.y });
      return;
    }
    const p = point(e),
      delta = { x: p.x - start.x, y: p.y - start.y };
    if (op === "select" || op === "resize") {
      if (!layer || (!delta.x && !delta.y)) {
        setPreview(undefined);
        return;
      }
      const next =
        op === "resize"
          ? resizeLayer(
              layer,
              { x: layer.x + layer.w + delta.x, y: layer.y + layer.h + delta.y },
              board,
            )
          : moveLayer(
              layer,
              delta,
              board,
              e.altKey || layer.kind === "pin" ? 0 : 5 / (svg.current?.getScreenCTM()?.a || 1),
            );
      if (end) commit(replace(board, next), next.id);
      else setPreview(next);
      return;
    }
    if (op === "pen") {
      const last = points[points.length - 1]!;
      if (Math.abs(last.x - p.x) + Math.abs(last.y - p.y) > 1) {
        points.push(p);
        if (!end) appendInk(p);
      }
      if (!end) return;
    } else if (Math.abs(delta.x) + Math.abs(delta.y) < 4) {
      setPreview(undefined);
      return;
    }
    const next = op === "pen" ? stroke(points, color) : mark(op, start, p, color);
    if (end) {
      if (op === "pen") commit({ ...board, items: [...board.items, next] });
      else add(next);
    } else setPreview(next);
  }
  const textItem =
    selection && (selection.kind === "pin" || selection.kind === "text") ? selection : undefined;
  const textLabel =
    textItem?.kind === "pin"
      ? label("Comment ", "批注 ") + (pins.indexOf(textItem) + 1)
      : label("Label text", "文字内容");
  const editor = selection && selection.kind !== "pin";
  const ratio = board.width / board.height;
  const outline = 3 / zoom;
  const handle = 16 / zoom;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !working) void dismiss();
      }}
    >
      <DialogPopup
        bottomStickOnMobile={false}
        showCloseButton={false}
        data-core-canvas=""
        className="h-[min(88dvh,60rem)] w-[95vw] max-w-[90rem] overflow-hidden"
        onPaste={(e) => {
          const img = Array.from(e.clipboardData.files).find((f) => f.type.startsWith("image/"));
          if (img) {
            e.preventDefault();
            e.stopPropagation();
            void importImage(img);
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void importImage(e.dataTransfer.files[0]);
        }}
        onKeyDown={(e) => {
          if (busy) return;
          if (e.key === "Escape" && gesture.current) {
            e.preventDefault();
            e.stopPropagation();
            cancel();
            return;
          }
          if (
            e.target instanceof HTMLInputElement ||
            e.target instanceof HTMLTextAreaElement ||
            e.target instanceof HTMLSelectElement ||
            gesture.current
          )
            return;
          if (!e.ctrlKey && !e.metaKey && !e.altKey) {
            if (e.code === "Space" && !e.shiftKey && !(e.target instanceof HTMLButtonElement)) {
              e.preventDefault();
              e.stopPropagation();
              setHand(true);
              return;
            }
            if (e.shiftKey && (e.code === "Digit1" || (e.code === "Digit2" && selection))) {
              e.preventDefault();
              e.stopPropagation();
              if (selection && e.code === "Digit2") frameLayer(selection);
              else resetView();
              return;
            }
          }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
            e.preventDefault();
            e.stopPropagation();
            history(e.shiftKey);
            return;
          }
          if (!selection) return;
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
            e.preventDefault();
            e.stopPropagation();
            duplicate();
            return;
          }
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            remove();
            return;
          }
          const dir: Record<string, number> = {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: -1,
            ArrowDown: 1,
          };
          const step = (dir[e.key] ?? 0) * (e.shiftKey ? 10 : 1);
          if (step) {
            e.preventDefault();
            const dx = e.key === "ArrowLeft" || e.key === "ArrowRight";
            commit(
              replace(board, moveLayer(selection, { x: dx ? step : 0, y: dx ? 0 : step }, board)),
              selected,
            );
          }
        }}
      >
        <header className="flex items-center gap-2 border-b px-4 py-3">
          <DialogTitle>{t("coreMenu.sketch")}</DialogTitle>
          <select
            className="min-w-0 rounded-lg bg-muted px-2 py-1 text-xs"
            aria-label={label("Format", "画布尺寸")}
            disabled={busy}
            value={board.width + "x" + board.height}
            onChange={(e) => {
              const size = formats.find(([w, h]) => e.target.value === w + "x" + h);
              if (size) {
                commit(fitBoard(board, size[0], size[1]));
                resetView();
              }
            }}
          >
            {!formats.some(([w, h]) => board.width === w && board.height === h) && (
              <option value={board.width + "x" + board.height}>
                {board.width} × {board.height}
              </option>
            )}
            {formats.map(([w, h, en, cn]) => (
              <option key={en} value={w + "x" + h}>
                {label(en, cn)} · {w} × {h}
              </option>
            ))}
          </select>
          <span className="flex-1" />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label("Undo", "撤销")}
            disabled={busy || !past.length}
            onClick={() => history()}
          >
            <Undo2Icon />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label("Redo", "重做")}
            disabled={busy || !future.length}
            onClick={() => history(true)}
          >
            <Redo2Icon />
          </Button>
          <Menu>
            <MenuTrigger
              disabled={busy || !board.items.length}
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={label("Export design", "导出设计稿")}
                />
              }
            >
              <DownloadIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => void finish("png")}>
                {label("PNG image", "PNG 图片")}
              </MenuItem>
              <MenuItem onClick={() => void finish("svg")}>
                {label("SVG with editable layers", "SVG 可编辑图层")}
              </MenuItem>
            </MenuPopup>
          </Menu>
          <Button size="sm" disabled={busy || !board.items.length} onClick={() => void finish()}>
            {label("Add to draft", "加入草稿")}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("common.close")}
            disabled={working}
            onClick={() => void dismiss()}
          >
            <XIcon />
          </Button>
        </header>
        {(status === "unsaved" || (status === "unavailable" && board.items.length > 0)) && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border-b bg-muted px-4 py-2 text-xs"
          >
            <span>
              {label(
                "Local edits could not be saved. Export your design before closing.",
                "修改未能保存到本机，请在关闭前导出设计稿。",
              )}
            </span>
            <Button size="xs" variant="outline" disabled={busy} onClick={close}>
              {label("Close without saving", "不保存并关闭")}
            </Button>
          </div>
        )}
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          <div data-design-stage="">
            <div
              ref={connect}
              tabIndex={-1}
              data-design-viewport=""
              data-tool={activeTool}
              onPointerDown={down}
              onPointerMove={(e) => drag(e)}
              onPointerUp={(e) => drag(e, true)}
              onPointerCancel={cancel}
              onLostPointerCapture={cancel}
            >
              <svg
                ref={svg}
                role="img"
                aria-busy={status === "opening"}
                aria-label={
                  status === "opening" ? label("Opening", "正在打开") : label("Artboard", "设计稿")
                }
                viewBox={"0 0 " + board.width + " " + board.height}
                style={{
                  width: "min(100cqw - 64px, (100cqh - 140px) * " + ratio + ")",
                  aspectRatio: String(ratio),
                  transform: "translate(" + pan.x + "px," + pan.y + "px) scale(" + zoom + ")",
                }}
                fontFamily="system-ui, sans-serif"
              >
                <rect width={board.width} height={board.height} fill={paper} />
                {[
                  ...drawn.filter((item) => item.kind !== "pin"),
                  ...drawn.filter((item) => item.kind === "pin"),
                ].map((item) => (
                  <g
                    data-layer={item.id}
                    key={item === preview && !active ? "pending" : item.id}
                    transform={"translate(" + item.x + " " + item.y + ")"}
                  >
                    {artwork(item, pins.findIndex((i) => i.id === item.id) + 1)}
                  </g>
                ))}
                <polyline
                  ref={pen}
                  data-editor-only=""
                  fill="none"
                  stroke={color}
                  strokeWidth={4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
                {preview && active && tool === "select" && active.kind !== "pin" && (
                  <g
                    data-editor-only=""
                    pointerEvents="none"
                    stroke={inks[5]}
                    strokeDasharray="6 4"
                  >
                    {active.x * 2 + active.w === board.width && (
                      <line x1="50%" y1="0" x2="50%" y2="100%" />
                    )}
                    {active.y * 2 + active.h === board.height && (
                      <line x1="0" y1="50%" x2="100%" y2="50%" />
                    )}
                  </g>
                )}
                {active && tool === "select" && (
                  <g data-editor-only="" data-layer={active.id}>
                    <rect
                      x={active.x - outline}
                      y={active.y - outline}
                      width={active.w + 2 * outline}
                      height={active.h + 2 * outline}
                      stroke={inks[1]}
                      strokeWidth={1.5 / zoom}
                      vectorEffect="non-scaling-stroke"
                      fill="transparent"
                      pointerEvents="none"
                    />
                    {active.kind !== "pin" && (
                      <rect
                        data-size=""
                        x={active.x + active.w - handle + outline}
                        y={active.y + active.h - handle + outline}
                        width={handle}
                        height={handle}
                        rx={outline}
                        fill={paper}
                        stroke={inks[1]}
                        vectorEffect="non-scaling-stroke"
                        strokeWidth={1.25 / zoom}
                        style={{ cursor: "nwse-resize" }}
                      />
                    )}
                  </g>
                )}
              </svg>
            </div>
            {!board.items.length && !preview && tool !== "pen" && status !== "opening" && (
              <p data-design-empty="">
                {label(
                  "Draw here, drop an image or paste a screenshot",
                  "在这里绘制，拖入图片或粘贴截图",
                )}
              </p>
            )}
            <fieldset data-design-tools="" disabled={busy}>
              {tools.map(([id, Icon, en, cn]) => (
                <Tooltip key={id}>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-pressed={tool === id}
                        aria-label={label(en, cn)}
                        onClick={(event) => {
                          if (event.detail > 0)
                            svg.current?.parentElement?.focus({ preventScroll: true });
                          setTool(id);
                          if (id !== "select") setSelected("");
                        }}
                      >
                        <Icon />
                      </button>
                    }
                  />
                  <TooltipPopup>
                    {id === "pan"
                      ? label("Pan · Hold Space and drag", "平移 · 按住空格拖动")
                      : label(en, cn)}
                  </TooltipPopup>
                </Tooltip>
              ))}
              <span className="mx-1 h-5 border-l" />
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={label("Import image", "导入图片")}

                      onClick={() => fileInput.current?.click()}
                    >
                      <ImagePlusIcon />
                    </button>
                  }
                />
                <TooltipPopup>{label("Import image", "导入图片")}</TooltipPopup>
              </Tooltip>
              <input
                hidden
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/avif"
                onChange={(e) => {
                  void importImage(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </fieldset>
            <div data-design-zoom="">
              {selection && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        aria-label={label("Zoom to selection", "定位所选图层")}
                        aria-keyshortcuts="Shift+2"
                        onClick={() => frameLayer(selection)}
                      >
                        <ScanIcon />
                      </button>
                    }
                  />
                  <TooltipPopup>{label("Zoom to selection", "定位所选图层")} · ⇧2</TooltipPopup>
                </Tooltip>
              )}
              <button
                aria-label={label("Zoom out", "缩小")}
                disabled={zoom <= 0.5}
                onClick={() => stepZoom(-1)}
              >
                <MinusIcon />
              </button>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      aria-label={label("Fit to view", "适应窗口")}
                      aria-keyshortcuts="Shift+1"
                      onClick={resetView}
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                  }
                />
                <TooltipPopup>{label("Fit to view", "适应窗口")} · ⇧1</TooltipPopup>
              </Tooltip>
              <button
                aria-label={label("Zoom in", "放大")}
                disabled={zoom >= 8}
                onClick={() => stepZoom(1)}
              >
                <PlusIcon />
              </button>
            </div>
          </div>
          <fieldset disabled={busy} data-design-inspector="">
            <div className="flex items-center justify-between gap-2">
              <strong>
                {selection ? label("Selection", "所选元素") : label("Canvas", "画布")}
              </strong>
              <span className="text-xs text-muted-foreground tabular-nums">
                {Math.round(selection?.w ?? board.width)} ×{" "}
                {Math.round(selection?.h ?? board.height)}
              </span>
            </div>
            {selection?.kind !== "image" && (
              <div data-design-colors="">
                {inks.map((ink) => (
                  <button
                    key={ink}
                    aria-label={ink}
                    type="button"
                    style={{ backgroundColor: ink }}
                    aria-pressed={(selection?.color ?? color) === ink}
                    onClick={() => {
                      setColor(ink);
                      if (selection) commit(replace(board, { ...selection, color: ink }), selected);
                    }}
                  />
                ))}
                {selection?.kind !== "pin" && (
                  <input
                    type="color"
                    aria-label={label("Custom color", "自定义颜色")}
                    value={selection?.color ?? color}
                    onChange={(e) => {
                      const ink = e.target.value;
                      setColor(ink);
                      if (selection)
                        commit(replace(board, { ...selection, color: ink }), selected, true);
                    }}
                  />
                )}
              </div>
            )}
            {selection && (
              <div data-design-options="">
                {(selection.kind === "box" || selection.kind === "ellipse") && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          aria-pressed={!!selection.filled}
                          aria-label={label("Fill shape", "填充形状")}
                          onClick={() =>
                            commit(
                              replace(board, { ...selection, filled: !selection.filled }),
                              selected,
                            )
                          }
                        >
                          <PaintBucketIcon />
                        </button>
                      }
                    />
                    <TooltipPopup>{label("Fill shape", "填充形状")}</TooltipPopup>
                  </Tooltip>
                )}
                {selection.kind === "text" && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          aria-pressed={!!selection.bold}
                          aria-label={label("Bold", "加粗")}
                          onClick={() =>
                            commit(
                              replace(
                                board,
                                layoutText(
                                  { ...selection, bold: !selection.bold },
                                  board,
                                  selection.text ?? "",
                                ),
                              ),
                              selected,
                            )
                          }
                        >
                          <BoldIcon />
                        </button>
                      }
                    />
                    <TooltipPopup>{label("Bold", "加粗")}</TooltipPopup>
                  </Tooltip>
                )}
                {editor && (
                  <>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button
                            aria-label={label("Send to back", "置底")}
                            onClick={() =>
                              commit(
                                {
                                  ...board,
                                  items: [selection, ...board.items.filter((i) => i !== selection)],
                                },
                                selected,
                              )
                            }
                          >
                            <ArrowDownToLineIcon />
                          </button>
                        }
                      />
                      <TooltipPopup>{label("Send to back", "置底")}</TooltipPopup>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button
                            aria-label={label("Bring to front", "置顶")}
                            onClick={() =>
                              commit(
                                {
                                  ...board,
                                  items: [...board.items.filter((i) => i !== selection), selection],
                                },
                                selected,
                              )
                            }
                          >
                            <ArrowUpToLineIcon />
                          </button>
                        }
                      />
                      <TooltipPopup>{label("Bring to front", "置顶")}</TooltipPopup>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button aria-label={label("Duplicate", "复制")} onClick={duplicate}>
                            <CopyIcon />
                          </button>
                        }
                      />
                      <TooltipPopup>{label("Duplicate", "复制")}</TooltipPopup>
                    </Tooltip>
                  </>
                )}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button aria-label={label("Delete", "删除")} onClick={remove}>
                        <Trash2Icon />
                      </button>
                    }
                  />
                  <TooltipPopup>{label("Delete", "删除")}</TooltipPopup>
                </Tooltip>
              </div>
            )}
            {textItem?.kind === "text" && (
              <label className="flex items-center justify-between">
                {label("Font size", "字号")}
                <select
                  className="rounded-lg bg-muted px-2 py-1 text-xs tabular-nums"
                  value={Math.round(fontSize(textItem))}
                  onChange={(e) =>
                    commit(
                      replace(
                        board,
                        layoutText(textItem, board, textItem.text ?? "", Number(e.target.value)),
                      ),
                      selected,
                    )
                  }
                >
                  {[
                    ...new Set([
                      Math.round(fontSize(textItem)),
                      12,
                      16,
                      20,
                      24,
                      32,
                      40,
                      48,
                      64,
                      80,
                      96,
                      120,
                    ]),
                  ]
                    .sort((a, b) => a - b)
                    .map((size) => (
                      <option key={size} value={size}>
                        {size} px
                      </option>
                    ))}
                </select>
              </label>
            )}
            {textItem && (
              <label className="grid gap-2">
                {textLabel}
                <textarea
                  key={selected}
                  ref={(node) => {
                    if (node && node.dataset.ready !== "1") {
                      node.dataset.ready = "1";
                      node.focus();
                    }
                  }}
                  className="resize-none rounded-lg border bg-background p-2"
                  rows={3}
                  maxLength={textItem.kind === "text" ? 500 : 1200}
                  placeholder={
                    textItem.kind === "text"
                      ? label("Enter text", "输入文字")
                      : label("What should change here?", "这里想怎么改？")
                  }
                  onBlur={() => void flush()}
                  value={textItem.text ?? ""}
                  onChange={(e) => {
                    const text = e.target.value;
                    const next =
                      textItem.kind === "text"
                        ? layoutText(textItem, board, text)
                        : { ...textItem, text };
                    commit(replace(board, next), selected, true);
                  }}
                />
              </label>
            )}
            <div className="grid gap-2 border-t pt-4">
              <strong>
                {label("Comments", "批注")} · {pins.length}
              </strong>
              {pins.map((pin, n) => (
                <button
                  type="button"
                  data-design-pin=""
                  key={pin.id}
                  aria-pressed={selected === pin.id}
                  onClick={() => {
                    setSelected(pin.id);
                    setTool("select");
                  }}
                >
                  <span style={{ backgroundColor: pin.color }}>{n + 1}</span>
                  <span className="truncate">
                    {pin.text || label("Add your feedback", "补充修改要求")}
                  </span>
                </button>
              ))}
              {!pins.length && (
                <p className="text-muted-foreground">
                  {label(
                    "Place a comment on the canvas. The image and numbered requests go into your draft for review.",
                    "选择批注工具，在画面上点出修改位置。图片和对应的要求会一起加入草稿。",
                  )}
                </p>
              )}
            </div>
            {layers.length > 0 && (
              <section data-design-layers="" className="grid gap-1 border-t pt-4">
                <strong className="mb-1">
                  {label("Layers", "图层")} · {layers.length}
                </strong>
                {layers.map((item, i) => {
                  const tool = tools.find(([kind]) => kind === item.kind);
                  const Icon = tool?.[1] ?? ImagePlusIcon;
                  const kind = tool ? label(tool[2], tool[3]) : label("Image", "图片");
                  return (
                    <button
                      type="button"
                      key={item.id}
                      aria-label={label("Layer ", "图层 ") + (layers.length - i) + " · " + kind}
                      aria-pressed={selected === item.id}
                      onClick={() => {
                        setTool("select");
                        setSelected(item.id);
                      }}
                    >
                      <Icon style={{ color: item.kind === "image" ? undefined : item.color }} />
                      <span className="truncate">{item.text?.trim() || kind}</span>
                      <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                        {layers.length - i}
                      </span>
                    </button>
                  );
                })}
              </section>
            )}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
              <span>
                {status === "opening"
                  ? label("Opening…", "正在打开…")
                  : status === "temporary"
                    ? label("This edit only", "仅本次编辑")
                    : status === "saving"
                      ? label("Saving…", "正在保存…")
                      : status === "saved"
                        ? label("Saved here · Last 5 boards", "已存本机 · 最近 5 份")
                        : status === "ready"
                          ? label("Local · Last 5 boards", "本机保留最近 5 份")
                          : label("Not saved", "未保存")}
              </span>
              <button
                className="hover:text-foreground disabled:opacity-50"
                disabled={!board.items.length}
                onClick={() => {
                  commit(emptyBoard);
                  resetView();
                }}
              >
                {label("Clear", "清空")}
              </button>
            </div>
          </fieldset>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
