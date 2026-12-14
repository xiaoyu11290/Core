import { modelVendorAvatar } from "@t3tools/client-runtime/model-vendor-avatars";
import { VendorAvatar } from "./VendorAvatar";
import { managerActivityAuthorRef, type ActivityAuthor } from "./managerActivityAuthor";
import { ManagerAvatar } from "./ManagerAvatar";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { useRightPanelStore, type ProjectTaskContext } from "../../rightPanelStore";
import {
  ProviderDriverKind,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { createContext, useContext, type MouseEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  CircleIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleMinusIcon,
  CirclePauseIcon,
  CircleXIcon,
  MessageSquareIcon,
} from "lucide-react";
import { useModelPresentation } from "./modelPresentation";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { useI18n } from "~/i18n/WebI18nContext";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ContextChip, ContextChipLabel } from "../ContextChip";

export const WorkerLinkTask = createContext<ProjectTaskContext | undefined>(undefined);

const states = {
  pending: [CircleIcon, "text-muted-foreground", "排队中", "Queued"],
  running: [CircleDashedIcon, "text-info", "进行中", "In progress"],
  waiting: [CircleDotIcon, "text-warning", "等待中", "Waiting"],
  input: [CircleAlertIcon, "text-warning", "等待用户", "Waiting for you"],
  completed: [CircleCheckIcon, "text-success", "完成", "Completed"],
  failed: [CircleXIcon, "text-destructive", "失败", "Failed"],
  cancelled: [CircleMinusIcon, "text-muted-foreground", "已停止", "Stopped"],
  interrupted: [CircleMinusIcon, "text-muted-foreground", "已中断", "Interrupted"],
  sleeping: [CirclePauseIcon, "text-muted-foreground", "休眠", "Sleeping"],
  archived: [CircleMinusIcon, "text-muted-foreground", "已归档", "Archived"],
  idle: [CircleIcon, "text-muted-foreground", "空闲", "Idle"],
} as const;

export function openWorkerOnClick(event: MouseEvent<HTMLAnchorElement>, open: () => void) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  event.preventDefault();
  open();
}

export function WorkerStatusRing({ state, label }: { state: keyof typeof states; label: string }) {
  const [Icon, color] = states[state];
  return (
    <span data-worker-status={state} className={color}>
      <Icon
        aria-hidden="true"
        ref={state === "running" ? observeVisibleAnimation : undefined}
        className={
          state === "running"
            ? "size-[1em] shrink-0 motion-safe:visible-animate-spin"
            : "size-[1em] shrink-0"
        }
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function WorkerLinkLabel({ title, enabled }: { title: string; enabled: boolean }) {
  return (
    <ContextChipLabel
      className={
        enabled
          ? "text-foreground/85 decoration-muted-foreground/45 decoration-dotted hover:text-foreground"
          : undefined
      }
    >
      {title}
    </ContextChipLabel>
  );
}

export function ProjectWorkerLink({
  target,
  host,
  title,
  status,
  shell,
  driver,
  providerInstanceId,
  model,
  activityAuthor,
  assignment,
  managerAvatar,
  copyMarkdown,
  dispatchSummary,
  showStatus = true,
  appearance = "chip",
  size = "default",
}: {
  target: ScopedThreadRef | null;
  host?: ScopedThreadRef;
  title: string;
  status: OrchestrationV2Subagent["status"];
  shell?: EnvironmentThreadShell | null;
  driver?: ProviderDriverKind | undefined;
  providerInstanceId?: OrchestrationV2Subagent["providerInstanceId"] | undefined;
  model?: string | undefined;
  activityAuthor?: ActivityAuthor;
  assignment?: ProjectTaskContext | undefined;
  managerAvatar?: ScopedThreadRef | undefined;
  copyMarkdown?: string;
  dispatchSummary?: string | null;
  showStatus?: boolean;
  appearance?: "chip" | "plain";
  size?: "compact" | "default" | undefined;
}) {
  const { locale } = useI18n();
  const inheritedTask = useContext(WorkerLinkTask);
  const task = assignment ?? inheritedTask;
  const compact = appearance === "plain" && size === "compact";
  const waitingForUser =
    shell?.hasPendingUserInput ||
    shell?.hasPendingApprovals ||
    shell?.pendingSubagentRequest === "user_input" ||
    shell?.pendingSubagentRequest === "approval" ||
    shell?.source.pendingRuntimeRequest?.kind === "auth_refresh";
  const active = status === "running" || status === "waiting" || status === "pending";
  const state = waitingForUser && active ? "input" : status;
  const [, color, chinese, english] = states[state];
  const label = locale === "zh-CN" ? chinese : english;
  const instanceId = providerInstanceId ?? shell?.providerInstanceId;
  const modelName = model ?? shell?.modelSelection?.model;
  const presentation = useModelPresentation(
    target?.environmentId ?? shell?.environmentId ?? null,
    instanceId ?? "",
    modelName ?? "",
  );
  const kind =
    presentation?.driverKind ?? driver ?? (instanceId && ProviderDriverKind.make(instanceId));
  const providerIcon =
    instanceId && modelName ? (
      <VendorAvatar
        avatar={modelVendorAvatar({ instanceId, model: modelName }, undefined)}
        size={compact ? 14 : 16}
        decorative
      />
    ) : (
      kind && (
        <span aria-hidden="true">
          <ProviderInstanceIcon
            driverKind={kind}
            instanceId={instanceId}
            displayName={presentation?.providerDisplayName ?? instanceId ?? kind}
            acpRegistryAgentId={presentation?.acpRegistryAgentId}
            acpRegistryIconUrl={presentation?.acpRegistryIconUrl}
            className="z-auto"
            iconClassName="size-[1em] text-muted-foreground"
          />
        </span>
      )
    );
  const legacyManager = activityAuthor
    ? managerActivityAuthorRef(activityAuthor, target)
    : (managerAvatar ?? (shell?.lineage.coreTaskRole === "manager" ? target : null));
  const fallbackIcon =
    providerIcon ??
    (appearance === "plain" && <MessageSquareIcon className="size-4 text-muted-foreground" />);
  const icon = legacyManager ? (
    <ManagerAvatar manager={legacyManager} fallback={fallbackIcon} />
  ) : (
    fallbackIcon
  );
  const onOpen =
    target && host
      ? (event: MouseEvent<HTMLAnchorElement>) =>
          openWorkerOnClick(event, () =>
            useRightPanelStore
              .getState()
              .openSideChat(host, target.threadId, host.threadId, target.environmentId, task),
          )
      : undefined;
  if (appearance === "plain") {
    const content: ReactNode = (
      <>
        <span
          aria-hidden="true"
          data-testid="project-worker-link-icon"
          className={`inline-flex shrink-0 items-center justify-center ${compact ? "size-3.5" : "size-4"}`}
        >
          {icon}
        </span>
        <span className="min-w-0 truncate text-foreground">{title}</span>
        {showStatus && (
          <span className="inline-flex shrink-0">
            <WorkerStatusRing state={state} label={label} />
          </span>
        )}
      </>
    );
    const className = `project-chat-thread-link font-semibold focus-visible:outline-ring ${showStatus ? color : "text-foreground"}`;
    const link = target ? (
      <Link
        to="/$environmentId/$threadId"
        params={target}
        onClick={onOpen}
        data-markdown-copy={copyMarkdown}
        data-size={size}
        className={className}
      >
        {content}
      </Link>
    ) : (
      <span className={className} data-size={size}>
        {content}
      </span>
    );
    return (
      <Tooltip>
        <TooltipTrigger render={link} />
        <TooltipPopup>
          <div>{title}</div>
          {[presentation?.label ?? modelName, showStatus && label].filter(Boolean).join(" · ")}
        </TooltipPopup>
      </Tooltip>
    );
  }
  const chip = (
    <ContextChip
      kind="thread"
      className="max-w-full align-baseline no-underline"
      data-markdown-copy={copyMarkdown}
      render={
        target ? (
          <Link to="/$environmentId/$threadId" params={target} onClick={onOpen} />
        ) : undefined
      }
    >
      {icon}
      <WorkerLinkLabel title={title} enabled={target !== null} />
      {showStatus && <WorkerStatusRing state={state} label={label} />}
    </ContextChip>
  );
  return (
    <Tooltip>
      <TooltipTrigger render={chip} />
      <TooltipPopup>
        {dispatchSummary !== undefined && <div>{title}</div>}
        {[presentation?.label ?? modelName, label].filter(Boolean).join(" · ")}
        {dispatchSummary && <div>{dispatchSummary}</div>}
      </TooltipPopup>
    </Tooltip>
  );
}
