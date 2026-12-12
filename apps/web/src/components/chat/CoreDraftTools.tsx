import { randomUUID } from "~/lib/utils";
import { useRef, useState } from "react";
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
async function recordStep() {
  const target = await window.desktopBridge?.coreAppshotTarget?.();
  if (!target) throw new Error("WINDOW_CHANGED");
  return { id: randomUUID(), file: await captureDraftWindow(target) };
}
export function SkillRecorder({
  close,
  attach,
  insert,
}: {
  close: () => void;
  attach: (files: File[]) => Promise<boolean>;
  insert: (text: string) => void;
}) {
  const [steps, setSteps] = useState<{ id: string; file: File }[]>([]);
  const [attachmentError, setAttachmentError] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const addStep = async () => {
    setBusy(true);
    try {
      const step = await recordStep();
      if (mounted.current) setSteps((old) => [...old, step]);
    } catch (e) {
      showCaptureError(e);
    }
    setBusy(false);
  };
  const finish = async () => {
    setBusy(true);
    setAttachmentError(false);
    try {
      const files = steps.map((step) => step.file);
      if (!mounted.current) return;
      const ready = files.length > 0 && (await attach(files));
      if (!mounted.current) return;
      if (!ready) setAttachmentError(true);
      else {
        insert("请根据这些按顺序记录的操作步骤，整理一份可复用的 SKILL.md 草稿。");
        close();
      }
    } catch {
      if (mounted.current) setAttachmentError(true);
    }
    setBusy(false);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup
        className="max-w-xl"
        ref={(node) => {
          mounted.current = node !== null;
        }}
      >
        <div className="p-5">
          <DialogTitle>录制技能</DialogTitle>
          <div className="my-4 space-y-3 text-sm">
            <p className="text-muted-foreground">
              切到要演示的应用完成一步，再回到 Core
              点「记录这一步」。完成后，截图和技能草稿请求会放进输入框。
            </p>
            <ol className="max-h-48 overflow-auto">
              {steps.map(({ file: f, id }, i) => (
                <li key={id} className="flex items-center justify-between py-1">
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
          {attachmentError && (
            <p role="alert" className="text-sm text-destructive">
              未能将全部截图加入草稿，请检查附件数量后重试。
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={close}>
              取消
            </Button>
            <Button disabled={busy || !steps.length} onClick={() => void finish()}>
              添加到草稿
            </Button>
          </DialogFooter>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
