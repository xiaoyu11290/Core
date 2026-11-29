import { useRef, useState, useCallback } from "react";
import { Undo2Icon } from "lucide-react";
import { Dialog, DialogPopup, DialogTitle, DialogFooter } from "../ui/dialog";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

export type AppshotTarget = { key: string; name: string; icon: string | null };
export async function captureDraftWindow(target: AppshotTarget) {
  const capture = await window.desktopBridge?.coreAppshotCapture?.(target.key);
  if (!capture) throw new Error("WINDOW_CHANGED");
  const bytes = Uint8Array.from(atob(capture.png), (c) => c.charCodeAt(0));
  return new File([bytes], capture.name + " 窗口.png", { type: "image/png" });
}
export function showCaptureError(error: unknown) {
  toastManager.add({
    type: "error",
    title: String(error).includes("WINDOW_CHANGED")
      ? "窗口已切换，请重新选择要附加的窗口。"
      : "无法截取窗口，请检查 macOS 的屏幕录制权限。",
  });
}
export function CoreDraftTools({
  mode,
  close,
  attach,
  insert,
}: {
  mode: "sketch" | "record";
  close: () => void;
  attach: (files: File[]) => Promise<boolean>;
  insert: (text: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const initCanvas = useCallback((node: HTMLCanvasElement | null) => {
    canvas.current = node;
    if (node) {
      const ctx = node.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, node.width, node.height);
      }
    }
  }, []);
  const frames = useRef<ImageData[]>([]);
  const [steps, setSteps] = useState<File[]>([]);
  const [attachmentError, setAttachmentError] = useState(false);
  const [count, setCount] = useState(0),
    [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const recording = mode === "record";
  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      ((e.clientX - r.left) * e.currentTarget.width) / r.width,
      ((e.clientY - r.top) * e.currentTarget.height) / r.height,
    ] as const;
  }
  const addStep = async () => {
    setBusy(true);
    try {
      const target = await window.desktopBridge?.coreAppshotTarget?.();
      if (!target) throw new Error("WINDOW_CHANGED");
      const file = await captureDraftWindow(target);
      if (mounted.current) setSteps((old) => [...old, file]);
    } catch (e) {
      showCaptureError(e);
    } finally {
      setBusy(false);
    }
  };
  const finish = async () => {
    setBusy(true);
    setAttachmentError(false);
    try {
      let files = steps;
      if (!recording) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.current!.toBlob(resolve, "image/png"),
        );
        files = blob ? [new File([blob], "草图.png", { type: "image/png" })] : [];
      }
      if (!mounted.current) return;
      const ready = files.length > 0 && (await attach(files));
      if (!mounted.current) return;
      if (!ready) {
        setAttachmentError(true);
        return;
      }
      if (recording) insert("请根据这些按顺序记录的操作步骤，整理一份可复用的 SKILL.md 草稿。");
      close();
    } catch {
      if (mounted.current) setAttachmentError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup
        className="max-w-xl p-5"
        ref={(node) => {
          mounted.current = node !== null;
        }}
      >
        <DialogTitle>{recording ? "录制技能" : "绘制草图"}</DialogTitle>
        {recording ? (
          <div className="my-4 space-y-3 text-sm">
            <p className="text-muted-foreground">
              切到要演示的应用完成一步，再回到 Core
              点「记录这一步」。完成后，截图和技能草稿请求会放进输入框。
            </p>
            <ol className="max-h-48 overflow-auto">
              {steps.map((f, i) => (
                <li key={i} className="flex items-center justify-between py-1">
                  <span>
                    {i + 1}. {f.name}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setSteps((old) => old.filter((_, n) => n !== i))}
                  >
                    移除
                  </Button>
                </li>
              ))}
            </ol>
            <Button disabled={busy} onClick={() => void addStep()}>
              记录这一步
            </Button>
          </div>
        ) : (
          <canvas
            width={1056}
            height={590}
            ref={initCanvas}
            aria-label="草图画布"
            className="my-4 w-full touch-none rounded-lg border bg-white"
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return;
              const c = e.currentTarget,
                ctx = c.getContext("2d")!;
              if (frames.current.length >= 12) frames.current.shift();
              frames.current.push(ctx.getImageData(0, 0, c.width, c.height));
              c.setPointerCapture(e.pointerId);
              ctx.strokeStyle = "#26272b";
              ctx.fillStyle = "#26272b";
              ctx.lineCap = "round";
              ctx.lineJoin = "round";
              ctx.lineWidth = 4;
              const [x, y] = point(e);
              ctx.beginPath();
              ctx.arc(x, y, 2, 0, 2 * Math.PI);
              ctx.fill();
              ctx.beginPath();
              ctx.moveTo(x, y);
              setCount(frames.current.length);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                const ctx = e.currentTarget.getContext("2d")!;
                const [x, y] = point(e);
                ctx.lineTo(x, y);
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(x, y);
              }
            }}
            onPointerUp={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                e.currentTarget.releasePointerCapture(e.pointerId);
            }}
          />
        )}
        {attachmentError && (
          <p role="alert" className="text-sm text-destructive">
            未能将全部截图加入草稿，请检查附件数量后重试。
          </p>
        )}
        <DialogFooter>
          {!recording && (
            <Button
              variant="ghost"
              disabled={!count || busy}
              onClick={() => {
                const frame = frames.current.pop();
                if (frame) canvas.current?.getContext("2d")?.putImageData(frame, 0, 0);
                setCount(frames.current.length);
              }}
            >
              <Undo2Icon />
              撤销
            </Button>
          )}
          <Button variant="ghost" onClick={close}>
            取消
          </Button>
          <Button
            disabled={busy || !(recording ? steps.length : count)}
            onClick={() => void finish()}
          >
            添加到草稿
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
