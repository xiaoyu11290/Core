import {
  type CoreWorkflowRun,
  type CoreWorkflowsAction,
  type CoreWorkflowsReceipt,
  type CoreWorkflowsView,
} from "@t3tools/contracts";
import {
  ChevronDownIcon,
  CircleCheckIcon,
  CircleAlertIcon,
  Clock3Icon,
  CircleDashedIcon,
  PauseCircleIcon,
  XCircleIcon,
} from "lucide-react";
import { projectModelName } from "../../deepSeekHarness";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import type { ReactNode } from "react";

export type Template = CoreWorkflowsView["templates"][number];
export type Model = CoreWorkflowRun["steps"][number]["model"];
type Payload<T> = T extends CoreWorkflowsAction
  ? Omit<T, "projectId" | "rootThreadId" | "requestId">
  : never;
export type WorkflowAction = Payload<CoreWorkflowsAction>;
export interface WorkflowUi {
  readonly view: CoreWorkflowsView;
  readonly zh: boolean;
  readonly busy: boolean;
  readonly allowed: boolean;
  readonly error: string | null;
  readonly submit: (input: WorkflowAction) => Promise<CoreWorkflowsReceipt | null>;
}

export function modelKey(model: Model) {
  return JSON.stringify([model.instanceId, model.model]);
}
function labelOptions(models: CoreWorkflowsView["models"]) {
  const options = models.map((m) => ({
    key: modelKey(m),
    label: `${projectModelName(m.model, m.label)} · ${m.provider}`,
  }));
  const seen = new Map<string, number>();
  for (const option of options) seen.set(option.label, (seen.get(option.label) ?? 0) + 1);
  const occurrence = new Map<string, number>();
  return options.map(({ key, label }) => {
    const n = (occurrence.get(label) ?? 0) + 1;
    occurrence.set(label, n);
    return { key, label: (seen.get(label) ?? 0) > 1 ? `${label} #${n}` : label };
  });
}

export function modelLabel(view: CoreWorkflowsView, model: Model) {
  const key = modelKey(model);
  const option = labelOptions(view.models).find((item) => item.key === key);
  return option?.label ?? projectModelName(model.model);
}
export function WorkflowModelSelect({
  ui,
  model,
  label,
  change,
  automatic = false,
}: {
  ui: WorkflowUi;
  model: Model | null;
  label: string;
  change: (m: Model | null) => void;
  automatic?: boolean;
}) {
  const { view, zh } = ui;
  const key = model ? modelKey(model) : "";
  const available = view.models.some((m) => modelKey(m) === key);
  const options = labelOptions(view.models);
  return (
    <label className="relative flex h-8 min-w-0 items-center rounded-lg border border-input bg-background text-xs focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring">
      <select
        value={key}
        aria-label={label}
        disabled={ui.busy || !ui.allowed}
        className="h-full min-w-0 flex-1 cursor-pointer appearance-none truncate bg-transparent ps-2 pe-7 outline-none disabled:opacity-65"
        onChange={(e) => {
          const choice = view.models.find((m) => modelKey(m) === e.currentTarget.value);
          change(choice ? { instanceId: choice.instanceId, model: choice.model } : null);
        }}
      >
        {(automatic || !model) && (
          <option value="">
            {automatic
              ? zh
                ? "运行时选择"
                : "Choose at launch"
              : zh
                ? "无可用模型"
                : "No eligible model"}
          </option>
        )}
        {model && !available && (
          <option value={key} disabled>
            {modelLabel(view, model)} · {zh ? "不可用" : "Unavailable"}
          </option>
        )}
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDownIcon
        aria-hidden
        className="pointer-events-none absolute end-2 size-3.5 text-muted-foreground"
      />
    </label>
  );
}

export function WorkflowStatus({
  state,
  zh,
}: {
  state: CoreWorkflowRun["state"] | CoreWorkflowRun["steps"][number]["state"];
  zh: boolean;
}) {
  const statuses = {
    completed: [CircleCheckIcon, "已完成", "Completed", "text-success"],
    pending: [CircleDashedIcon, "待开始", "Pending", "text-muted-foreground"],
    launching: [Clock3Icon, "正在启动", "Starting", "text-primary"],
    running: [Clock3Icon, "进行中", "Running", "text-primary"],
    paused: [PauseCircleIcon, "已暂停", "Paused", "text-muted-foreground"],
    review: [CircleAlertIcon, "待验收", "Needs review", "text-warning"],
    failed: [CircleAlertIcon, "待处理", "Needs attention", "text-destructive"],
    cancelling: [Clock3Icon, "正在取消", "Cancelling", "text-warning"],
    cancelled: [XCircleIcon, "已取消", "Cancelled", "text-muted-foreground"],
  } as const;
  const [Icon, cn, en, tone] = statuses[state];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${tone}`}>
      <Icon aria-hidden className="size-3.5" />
      {zh ? cn : en}
    </span>
  );
}

export function WorkflowConfirmation({
  ui,
  title,
  detail,
  action,
  confirm,
  close,
  children,
  destructive = false,
  disabled = false,
}: {
  ui: WorkflowUi;
  title: string;
  detail: string;
  action: string;
  confirm: () => void;
  close: () => void;
  children?: ReactNode;
  destructive?: boolean;
  disabled?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !ui.busy) close();
      }}
    >
      <DialogPopup className="max-w-xl" showCloseButton={!ui.busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{detail}</DialogDescription>
        </DialogHeader>
        {(children || ui.error) && (
          <DialogPanel>
            {children}
            {ui.error && (
              <p role="alert" className="text-sm text-destructive">
                {ui.error}
              </p>
            )}
          </DialogPanel>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={ui.busy} onClick={close}>
            {ui.zh ? "返回" : "Back"}
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={!ui.allowed || ui.busy || disabled}
            onClick={confirm}
          >
            {action}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function WorkflowCost({
  ui,
  count,
  parallel,
}: {
  ui: WorkflowUi;
  count: number;
  parallel: number;
}) {
  const { zh, view } = ui;
  const modes = {
    "approval-required": zh ? "需要审批" : "Approval required",
    "auto-accept-edits": zh ? "自动接受编辑" : "Auto-accept edits",
    auto: zh ? "自动" : "Auto",
    "full-access": zh ? "完全访问" : "Full access",
  };
  return (
    <div className="space-y-1.5 rounded-lg bg-muted/55 p-3 text-xs leading-relaxed">
      <div className="flex flex-wrap gap-x-3 font-medium">
        <span>{zh ? `${count} 个执行对话` : `${count} execution chats`}</span>
        <span>{zh ? `最多 ${parallel} 个并行` : `Up to ${parallel} at once`}</span>
        <span>{modes[view.runtimeMode]}</span>
      </div>
      <p className="wrap-anywhere text-muted-foreground">{view.workspaceRoot}</p>
      <p>
        {zh
          ? "确认后会将任务和相关前置结果发给所选模型，按实际用量计费或扣减额度。流程会在后台继续，共用项目文件。"
          : "Confirmation sends the task and relevant prior results to the selected models. Usage or quota charges apply. Steps share project files and continue in the background."}
      </p>
    </div>
  );
}
