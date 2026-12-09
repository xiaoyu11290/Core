import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  coreTaskRole,
  type ThreadId,
  PROVIDER_DISPLAY_NAMES,
  ProviderDriverKind,
} from "@t3tools/contracts";
import { ArchiveIcon, EllipsisIcon, MoonIcon, SunIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useId, type Ref } from "react";

import { projectModelName } from "../../deepSeekHarness";
import { translateWebSource } from "../../i18n/messages";
import { useI18n } from "../../i18n/WebI18nContext";
import { cn } from "../../lib/utils";
import { ManagerAvatar, ManagerAvatarPicker } from "../chat/ManagerAvatar";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { projectTaskTones, type ProjectDiscussion } from "./projectTaskState";
import type { SidebarProviderEntry } from "./SidebarThreadRow";
import { openWorkerOnClick, WorkerStatusRing } from "../chat/ProjectWorkerLink";
import { setThreadContextDragData } from "../chat/threadContextDrag";
import { SidebarWorkingRing } from "./SidebarWorkingRing";

import { FinishWorkerPlanButton } from "../chat/FinishWorkerPlanButton";

export function ProjectDiscussionRow({
  discussion: { thread, state, forkParentTitle },
  provider,
  rootId,
  selected,
  compact,
  inCenter,
  jumpLabel,
  revealRef,
  onOpen,
  onRest,
  onArchive,
}: {
  discussion: ProjectDiscussion;
  rootId?: ThreadId;
  provider: SidebarProviderEntry | undefined;
  selected?: boolean | undefined;
  compact?: boolean;
  inCenter?: boolean;
  jumpLabel?: string | undefined;
  revealRef?: Ref<HTMLLIElement> | undefined;
  onOpen?: (() => void) | undefined;
  onRest?: (() => void) | undefined;
  onArchive?: (() => void) | undefined;
}) {
  const { locale, t } = useI18n();
  const archiveHintId = useId();
  const copy = (source: string) => translateWebSource(locale, source);
  const selection = thread.modelSelection;
  const instanceId = selection?.instanceId ?? thread.providerInstanceId;
  const driverKind = provider?.driverKind ?? ProviderDriverKind.make(instanceId);
  const providerName = provider?.displayName ?? PROVIDER_DISPLAY_NAMES[driverKind] ?? instanceId;
  const model =
    selection &&
    projectModelName(
      selection.model,
      provider?.models.find((m) => m.slug === selection.model)?.name,
    );
  const phase = copy(state.label);
  const status =
    state.ring === "sleeping" || state.ring === "archived"
      ? [copy(state.ring === "sleeping" ? "Sleeping" : "Archived"), phase].join(" · ")
      : phase;
  const modelLabel = [providerName, model].filter(Boolean).join(" · ");
  const fork =
    thread.lineage.relationshipToParent === "fork"
      ? [t("chatResidual.copy72"), forkParentTitle].filter(Boolean).join(" · ")
      : undefined;
  const context = contextUsageLabel(thread.contextWindowUsage, locale, t);
  const current = inCenter ? copy("Current conversation") : undefined;
  const details = [current, status, modelLabel, fork, context].filter(Boolean).join(" · ");
  const manager =
    coreTaskRole(rootId ?? thread.lineage.rootThreadId, thread) === "manager"
      ? { environmentId: thread.environmentId, threadId: thread.id }
      : null;
  const providerIcon = (
    <ProviderInstanceIcon
      instanceId={instanceId}
      driverKind={driverKind}
      displayName={providerName}
      accentColor={provider?.accentColor}
      acpRegistryAgentId={provider?.acpRegistryAgentId}
      acpRegistryIconUrl={provider?.acpRegistryIconUrl}
      size="compact"
      className="size-4"
      iconClassName="size-4"
    />
  );
  const triggerClass =
    "flex min-w-0 flex-1 items-center gap-2.5 text-left no-underline outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset";
  return (
    <li
      ref={revealRef}
      draggable
      onDragStart={(event) => setThreadContextDragData(event.dataTransfer, thread)}
      data-task-group={state.group}
      className={cn(
        "group/discussion hover-feedback relative flex min-w-0 items-center gap-1 rounded-md px-2.5 text-xs",
        compact ? "min-h-7" : "min-h-8",
        selected || inCenter
          ? "bg-sidebar-row-active"
          : "hover:bg-sidebar-row-hover has-[:focus-visible]:bg-sidebar-row-hover",
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            !compact && onOpen && !inCenter ? (
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId: thread.environmentId, threadId: thread.id }}
                className={triggerClass}
                aria-label={thread.title}
                aria-description={details}
                aria-current={selected ? "page" : undefined}
                onClick={(event) => openWorkerOnClick(event, onOpen)}
              />
            ) : onOpen || inCenter ? (
              <button
                type="button"
                className={triggerClass}
                onClick={inCenter ? undefined : onOpen}
                aria-label={thread.title}
                aria-description={details}
                aria-current={selected || inCenter ? "page" : undefined}
                aria-disabled={inCenter || undefined}
              />
            ) : (
              <span tabIndex={0} className={triggerClass} aria-description={details} />
            )
          }
        >
          <span
            data-project-model-icon
            aria-hidden
            className="grid size-4.5 shrink-0 place-items-center"
          >
            {manager ? (
              <ManagerAvatar manager={manager} size="row" fallback={providerIcon} />
            ) : (
              providerIcon
            )}
          </span>
          <span className="truncate text-foreground">{thread.title}</span>
          {!compact &&
            (["working", "approval", "user", "failed"].includes(state.group) ? (
              <span
                data-discussion-phase
                key={status}
                className={cn(
                  "ms-auto inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium",
                  projectTaskTones[state.group].text,
                )}
              >
                <span
                  aria-hidden
                  className={cn("size-1.5 rounded-full", projectTaskTones[state.group].dot)}
                />
                {status}
              </span>
            ) : (
              <WorkerStatusRing state={state.ring} label={status} />
            ))}
        </TooltipTrigger>
        <TooltipPopup role="tooltip" align="start" side="bottom">
          <div className="font-medium">{thread.title}</div>
          {current && <div>{current}</div>}
          <div>
            {status} · {modelLabel}
          </div>
          {fork && <div>{fork}</div>}
          {context && <div>{context}</div>}
        </TooltipPopup>
      </Tooltip>
      {manager && !compact && <ManagerAvatarPicker manager={manager} name={thread.title} />}
      {jumpLabel && (
        <Kbd aria-hidden data-jump-hint>
          {jumpLabel}
        </Kbd>
      )}
      {!jumpLabel && compact && state.group === "working" && <SidebarWorkingRing label={status} />}
      {(state.group === "approval" || state.group === "user") && (
        <Link
          to="/$environmentId/$threadId"
          params={{ environmentId: thread.environmentId, threadId: thread.id }}
          title={status}
          className="relative z-10 shrink-0 rounded px-1.5 py-1 text-xs font-medium text-primary hover:underline focus-visible:outline-ring"
        >
          {copy(
            state.label === "Waiting for plan approval"
              ? "Review plan"
              : state.label === "Waiting for your reply"
                ? "Reply to question"
                : "Review request",
          )}
        </Link>
      )}
      {state.label === "Waiting for plan approval" && !thread.archivedAt && (
        <FinishWorkerPlanButton
          threadRef={{ environmentId: thread.environmentId, threadId: thread.id }}
        />
      )}
      {(onArchive || onRest) && (
        <div className="pointer-events-none relative z-10 shrink-0 opacity-0 group-hover/discussion:pointer-events-auto group-hover/discussion:opacity-100 group-focus-within/discussion:pointer-events-auto group-focus-within/discussion:opacity-100 has-[button[aria-expanded=true]]:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100">
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`${copy("Discussion actions")} · ${thread.title}`}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {onRest && (
                <MenuItem onClick={onRest}>
                  {state.resting ? <SunIcon /> : <MoonIcon />}
                  {copy(state.resting ? "Wake discussion" : "Put discussion to rest")}
                </MenuItem>
              )}
              {onArchive && (
                <MenuItem
                  onClick={onArchive}
                  aria-label={copy("Archive discussion")}
                  aria-describedby={archiveHintId}
                  className="items-start"
                >
                  <ArchiveIcon />
                  <span className="min-w-0 max-w-64">
                    <span className="block">{copy("Archive discussion")}</span>
                    <span
                      id={archiveHintId}
                      className="block text-xs leading-snug text-muted-foreground"
                    >
                      {t("project.discussionArchiveHint")}
                    </span>
                  </span>
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
        </div>
      )}
    </li>
  );
}

function contextUsageLabel(
  usage: EnvironmentThreadShell["contextWindowUsage"],
  locale: string,
  t: ReturnType<typeof useI18n>["t"],
) {
  if (!usage) return undefined;
  const used = usage.usedTokens.toLocaleString(locale);
  const limit = usage.maxTokens;
  return limit && limit > 0
    ? t("chatResidual.contextUsed", {
        amount: `${used} / ${limit.toLocaleString(locale)} (${Math.round((usage.usedTokens / limit) * 100)}%)`,
      })
    : t("contextWindow.usedTokens", { tokens: used });
}
