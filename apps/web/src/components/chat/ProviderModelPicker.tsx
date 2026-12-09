import { modelVendorAvatar } from "@t3tools/client-runtime/model-vendor-avatars";
import { VendorAvatar } from "./VendorAvatar";
import { useI18n } from "~/i18n/WebI18nContext";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type ProviderInstanceId,
  type EnvironmentId,
  type ProviderDriverKind,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import {
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { ChevronRightIcon, Settings2Icon } from "lucide-react";
import { flushSync } from "react-dom";
import { translateWebSource } from "../../i18n/messages";
import { Badge } from "../ui/badge";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { ModelPickerContent, resolveModelPickerSelectedModel } from "./ModelPickerContent";
import { ModelPickerTriggerAccountIndicator } from "./ModelPickerAccountBar";
import {
  duplicateAccountMarkers,
  retainedModelWhileProviderLocked,
} from "./ProviderModelPicker.logic";
import { ChatGptSharingControl } from "./ChatGptSharingControl";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ModelEsque, getDisplayModelName, getTriggerDisplayModelName } from "./providerIconUtils";
import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { takeOpenToPermissions, useComposerMenuProps } from "./composerEventScope";
import { shortcutLabelForCommand } from "../../keybindings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/** Holds the page still behind the open picker; its lifetime is the popup element's. */
function lockBackgroundScroll(popup: HTMLElement | null) {
  if (!popup) return;
  const { documentElement, body } = document;
  const previousDocumentOverscrollBehavior = documentElement.style.overscrollBehavior;
  const previousBodyOverflow = body.style.overflow;
  const previousBodyPaddingRight = body.style.paddingRight;
  const scrollbarWidth = window.innerWidth - documentElement.clientWidth;

  documentElement.style.overscrollBehavior = "contain";
  body.style.overflow = "hidden";
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${scrollbarWidth}px`;
  }

  const shouldAllowOverlayScroll = (target: EventTarget | null) => {
    return (
      target instanceof Element &&
      target.closest(
        "[data-model-picker-content], [data-model-picker-effort], [data-model-picker-option-menu]",
      )
    );
  };
  const preventBackgroundWheel = (event: WheelEvent) => {
    if (shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };
  const preventBackgroundTouchMove = (event: TouchEvent) => {
    if (shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };

  document.addEventListener("wheel", preventBackgroundWheel, { capture: true, passive: false });
  document.addEventListener("touchmove", preventBackgroundTouchMove, {
    capture: true,
    passive: false,
  });

  return () => {
    document.removeEventListener("wheel", preventBackgroundWheel, { capture: true });
    document.removeEventListener("touchmove", preventBackgroundTouchMove, { capture: true });
    documentElement.style.overscrollBehavior = previousDocumentOverscrollBehavior;
    body.style.overflow = previousBodyOverflow;
    body.style.paddingRight = previousBodyPaddingRight;
  };
}

export const ProviderModelPicker = memo(function ProviderModelPicker(props: {
  environmentId: EnvironmentId | null;
  workspaceCwd?: string | null;
  activeInstanceId: ProviderInstanceId;
  model: string;
  selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  onToggleModel?: (instanceId: ProviderInstanceId, model: string) => void;
  lockedProvider: ProviderDriverKind | null;
  lockedContinuationGroupKey?: string | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings?: ResolvedKeybindingsConfig;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  activeProviderIconClassName?: string;
  instanceIndicatorBackground?: string;
  size?: ComposerControlSize;
  compact?: boolean;
  isComposerOwned?: boolean;
  disabled?: boolean;
  terminalOpen?: boolean;
  open?: boolean;
  popupAlign?: "start" | "end";
  triggerClassName?: string;
  triggerLabel?: string;
  triggerAriaLabel?: string;
  onOpenChange?: (open: boolean) => void;
  onOpenProviderSetup?: (instanceId: ProviderInstanceId, target?: "models") => void;
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
  /** Shown after the model name inside the same trigger, such as the effort level. */
  triggerSuffix?: ReactNode;
  /** Names the suffix for the tooltip and screen readers. */
  triggerDetail?: string | null;
  /** Composer shortcuts this trigger answers besides the picker's own. */
  triggerShortcuts?: string;
  /**
   * Model options open inside the composer picker. ArrowRight on a model selects it and opens its options.
   */
  renderEffortColumn?: ((modelButton: ReactNode) => ReactNode) | null;
  modelOptionsFooter?: ReactNode;
  footer?: ReactNode;
}) {
  const { locale, t: controlsT } = useI18n();
  const composerFloatingLayerProps = useComposerMenuProps();
  const [uncontrolledIsMenuOpen, setUncontrolledIsMenuOpen] = useState(false);
  const isMenuOpen = props.open ?? uncontrolledIsMenuOpen;
  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshModelCatalog = useEffectEvent((environmentId: EnvironmentId | null) => {
    if (environmentId === null) return;
    // An older server drops the field and probes every provider.
    const config = registry.get(serverEnvironment.configValueAtom(environmentId));
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProviders({ environmentId, input: { modelCatalogOnly: true } });
  });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  // Touch opens on the popup itself so the on-screen keyboard stays down until the search is tapped.
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const size = props.size ?? "sm";
  const docked = props.renderEffortColumn !== undefined;
  const [pickerView, setPickerView] = useState<"options" | "models" | null>(null);
  if (!isMenuOpen && pickerView !== null) setPickerView(null);
  const optionsVisible =
    Boolean(props.renderEffortColumn) &&
    (pickerView === "options" || (pickerView === null && props.selectedModels === undefined));
  const showingCatalog = isMenuOpen && !optionsVisible;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh the environment catalog when its list becomes visible through any entry point
  useEffect(() => {
    if (showingCatalog) refreshModelCatalog(props.environmentId);
  }, [showingCatalog, props.environmentId]);
  const tx = (label: string) => translateWebSource(locale, label);

  const accountMarkers = duplicateAccountMarkers(props.instanceEntries);
  const catalogEntries =
    accountMarkers.size === 0
      ? props.instanceEntries
      : props.instanceEntries.map((entry) => {
          const marker = accountMarkers.get(entry.instanceId);
          return marker ? { ...entry, displayName: `${entry.displayName} ${marker}` } : entry;
        });
  const activeMarker =
    props.selectedModels === undefined ? accountMarkers.get(props.activeInstanceId) : undefined;
  const activeEntry =
    props.instanceEntries.find((entry) => entry.instanceId === props.activeInstanceId) ?? null;

  const activeInstanceId = props.activeInstanceId;
  const selectedInstanceOptions = props.modelOptionsByInstance.get(activeInstanceId) ?? [];
  const selectedModel =
    resolveModelPickerSelectedModel({
      driverKind: activeEntry?.driverKind,
      model: props.model,
      options: selectedInstanceOptions,
    }) ??
    retainedModelWhileProviderLocked(activeEntry, props.model) ??
    (activeEntry?.driverKind === "opencode" || activeEntry?.driverKind === "antigravity"
      ? undefined
      : selectedInstanceOptions[0]);
  const triggerTitle = selectedModel
    ? getTriggerDisplayModelName(selectedModel, activeEntry?.driverKind, locale)
    : props.model === ANTIGRAVITY_DEFAULT_MODEL
      ? controlsT("chatControls.copy49")
      : props.model || controlsT("chatControls.copy49");
  const triggerLabel = selectedModel
    ? `${getDisplayModelName(selectedModel, { driverKind: activeEntry?.driverKind, locale })}${selectedModel.isUnavailable ? controlsT("chatControls.copy50") : ""}`
    : triggerTitle;
  const showInstanceBadge =
    activeEntry !== null && shouldShowInstanceBadge(activeEntry, props.instanceEntries);

  const setIsMenuOpen = (open: boolean) => {
    props.onOpenChange?.(open);
    if (props.open === undefined) {
      setUncontrolledIsMenuOpen(open);
    }
  };

  const effortFocusTarget = () => {
    const column = popupRef.current?.querySelector("[data-model-picker-effort]");
    const level =
      column?.querySelector<HTMLElement>(
        '[data-effort-level][aria-checked="true"]:not(:disabled)',
      ) ?? column?.querySelector<HTMLElement>("[data-effort-level]:not(:disabled)");
    // No aria-checked here: an On switch is checked but is not where focus belongs.
    return level ?? column?.querySelector<HTMLElement>("[data-effort-row]:not(:disabled)") ?? null;
  };
  const focusEffort = () => {
    const row = effortFocusTarget();
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    return row != null;
  };
  const openPermissions = () => {
    popupRef.current
      ?.querySelector<HTMLButtonElement>("[data-composer-permissions-trigger]")
      ?.click();
  };

  const openOptions = () => {
    flushSync(() => setPickerView("options"));
    if (!focusEffort())
      popupRef.current?.querySelector<HTMLButtonElement>("[data-model-options-back]")?.focus();
  };
  const backToModels = () => {
    flushSync(() => setPickerView("models"));
    if (!isCoarsePointer) searchInputRef.current?.focus();
  };
  const openShortcutTarget = () => {
    if (takeOpenToPermissions(triggerRef.current)) {
      flushSync(() => setPickerView("models"));
      openPermissions();
      return true;
    }
    if (triggerRef.current?.dataset.openToEffort) {
      delete triggerRef.current.dataset.openToEffort;
      openOptions();
      return true;
    }
    return false;
  };

  const handleInstanceModelChange = (
    instanceId: ProviderInstanceId,
    model: string,
    openModelOptions?: boolean,
  ) => {
    if (props.disabled) return;
    props.onInstanceModelChange(instanceId, model);
    if (openModelOptions && docked) {
      window.requestAnimationFrame(openOptions);
      return;
    }
    setIsMenuOpen(false);
  };

  const shortcutLabel = props.keybindings
    ? shortcutLabelForCommand(props.keybindings, "modelPicker.toggle")
    : null;
  const selectedEntries = props.selectedModels?.map((selection) => {
    const entry = props.instanceEntries.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const model = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: props.modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    const unavailable = model?.isUnavailable ? controlsT("chatControls.copy50") : "";
    const marker = accountMarkers.get(selection.instanceId);
    const suffix = marker && entry ? ` · ${entry.displayName} ${marker}` : "";
    return {
      ...selection,
      entry,
      label: model
        ? `${getTriggerDisplayModelName(model, entry?.driverKind, locale)}${unavailable}${suffix}`
        : selection.model + suffix,
      fullLabel: model
        ? `${getDisplayModelName(model, { driverKind: entry?.driverKind, locale })}${unavailable}${suffix}`
        : selection.model + suffix,
    };
  });
  const multipleLabel = selectedEntries
    ? selectedEntries.length === 0
      ? controlsT("chatControls.copy51")
      : `${selectedEntries
          .slice(0, 2)
          .map((selection) => selection.label)
          .join(
            ", ",
          )}${selectedEntries.length > 2 ? controlsT("chatControls.moreModels", { count: selectedEntries.length - 2 }) : ""}`
    : undefined;
  const allModelNames = selectedEntries
    ? selectedEntries.map((selection) => selection.fullLabel).join(", ") ||
      controlsT("chatControls.copy51")
    : undefined;
  const activeAccountHint =
    activeMarker && activeEntry ? `${activeEntry.displayName} ${activeMarker}` : undefined;
  const triggerTooltipContent = [
    props.triggerLabel ?? allModelNames ?? triggerLabel,
    activeAccountHint,
    props.triggerDetail,
    shortcutLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  const triggerText =
    props.triggerLabel ?? multipleLabel ?? (props.isComposerOwned ? triggerLabel : triggerTitle);
  const triggerTextProps = {
    className: cn(
      "min-w-0 flex-1 overflow-hidden truncate",
      // Long names such as "Fusion (Claude Opus 5.5 Medium + SWE-2 High)" would push the composer.
      props.isComposerOwned && "max-w-56",
    ),
    "data-chat-provider-model-picker-label": "true",
  } as const;

  const picker = (
    <ModelPickerContent
      searchInputRef={searchInputRef}
      environmentId={props.environmentId}
      workspaceCwd={props.workspaceCwd ?? null}
      activeInstanceId={activeInstanceId}
      model={props.model}
      {...(props.selectedModels !== undefined ? { selectedModels: props.selectedModels } : {})}
      {...(props.onToggleModel
        ? {
            onToggleModel: (instanceId: ProviderInstanceId, model: string) => {
              if (!props.disabled) props.onToggleModel?.(instanceId, model);
            },
          }
        : {})}
      lockedProvider={props.lockedProvider}
      lockedContinuationGroupKey={props.lockedContinuationGroupKey ?? null}
      instanceEntries={catalogEntries}
      accountMarkers={accountMarkers}
      {...(props.keybindings ? { keybindings: props.keybindings } : {})}
      modelOptionsByInstance={props.modelOptionsByInstance}
      terminalOpen={props.terminalOpen ?? false}
      onRequestClose={() => setIsMenuOpen(false)}
      {...(props.onOpenProviderSetup ? { onOpenProviderSetup: props.onOpenProviderSetup } : {})}
      getModelDisabledReason={(instanceId, model) =>
        props.disabled
          ? controlsT("chatControls.copy52")
          : (props.getModelDisabledReason?.(instanceId, model) ?? null)
      }
      onInstanceModelChange={handleInstanceModelChange}
      {...(docked
        ? {
            docked,
            onFocusEffort: openOptions,
            // Inside the fixed height, so switching to or from a ChatGPT plan never resizes it.
            ...(props.selectedModels === undefined
              ? { listFooter: <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} /> }
              : {}),
          }
        : {})}
    />
  );

  const modelIcon = (
    <VendorAvatar
      avatar={modelVendorAvatar(
        { instanceId: activeInstanceId, model: props.model },
        activeEntry?.snapshot ? [activeEntry.snapshot] : undefined,
      )}
      size={16}
      decorative
    />
  );
  const modelButton = (
    <button
      type="button"
      aria-label={[controlsT("providers.models.title"), triggerLabel, activeAccountHint]
        .filter(Boolean)
        .join(" · ")}
      data-model-options-back
      onClick={backToModels}
      className="mx-auto flex max-w-full items-center justify-center gap-1 rounded-sm px-1 text-xs leading-4 text-muted-foreground hover:text-foreground focus-visible:outline-ring"
    >
      {modelIcon}
      <span className="truncate">{triggerLabel}</span>
      {activeMarker ? (
        <span aria-hidden="true" className="shrink-0 font-mono">
          {activeMarker}
        </span>
      ) : null}
      <ChevronRightIcon aria-hidden className="size-3 shrink-0 opacity-70" />
    </button>
  );
  return (
    <Popover
      open={isMenuOpen}
      onOpenChange={(open) => {
        if (props.disabled) {
          setIsMenuOpen(false);
          return;
        }
        setIsMenuOpen(open);
      }}
      onOpenChangeComplete={(open) => {
        if (open && docked) openShortcutTarget();
      }}
    >
      <PopoverTrigger
        render={
          <ComposerControl
            ref={triggerRef}
            aria-label={[
              props.triggerAriaLabel ?? props.triggerLabel ?? allModelNames ?? triggerLabel,
              activeAccountHint,
              props.triggerDetail,
            ]
              .filter(Boolean)
              .join(", ")}
            size={size}
            data-chat-provider-model-picker="true"
            data-composer-shortcut={props.triggerShortcuts}
            onClick={(event) => {
              if (!isMenuOpen || !docked) return;
              if (!openShortcutTarget()) return;
              // A shortcut aimed at the open picker moves within it instead of closing it.
              (
                event as typeof event & { preventBaseUIHandler?: () => void }
              ).preventBaseUIHandler?.();
            }}
            className={cn(
              "min-w-0 shrink justify-between whitespace-nowrap",
              props.compact
                ? "max-w-42 shrink-0"
                : !props.isComposerOwned && "max-w-48 sm:max-w-56",
              props.triggerClassName,
            )}
            disabled={props.disabled}
          />
        }
      >
        <span
          className={cn("flex min-w-0 flex-1 items-center", size === "xs" ? "gap-1" : "gap-1.5")}
        >
          {selectedEntries && props.triggerLabel === undefined ? (
            <span
              data-chat-provider-model-picker-icon
              className="flex shrink-0 items-center -space-x-1"
              aria-hidden="true"
            >
              {selectedEntries
                .slice(0, 3)
                .map((selection) =>
                  selection.entry ? (
                    <ProviderInstanceIcon
                      key={`${selection.instanceId}:${selection.model}`}
                      instanceId={selection.instanceId}
                      driverKind={selection.entry.driverKind}
                      displayName={selection.entry.displayName}
                      accentColor={selection.entry.accentColor}
                      acpRegistryAgentId={selection.entry.acpRegistryAgentId}
                      acpRegistryIconUrl={selection.entry.acpRegistryIconUrl}
                      className="size-4 rounded-full bg-(--chat-composer-glass-surface,var(--background)) ring-2 ring-(--chat-composer-glass-surface,var(--background))"
                      iconClassName="size-4"
                    />
                  ) : null,
                )}
              {selectedEntries.length > 3 ? (
                <span className="relative z-30 flex size-4 items-center justify-center rounded-full bg-(--chat-composer-glass-surface,var(--background)) text-3xs ring-2 ring-(--chat-composer-glass-surface,var(--background))">
                  +{selectedEntries.length - 3}
                </span>
              ) : null}
            </span>
          ) : props.isComposerOwned && props.triggerLabel === undefined ? (
            <span data-chat-provider-model-picker-icon className="contents">{modelIcon}</span>
          ) : activeEntry && props.triggerLabel === undefined ? (
            // Narrow compacted composers hide the provider icon before truncating the name.
            <span data-chat-provider-model-picker-icon className="contents">
              <ProviderInstanceIcon
                instanceId={activeEntry.instanceId}
                driverKind={activeEntry.driverKind}
                displayName={activeEntry.displayName}
                accentColor={activeEntry.accentColor}
                acpRegistryAgentId={activeEntry.acpRegistryAgentId}
                acpRegistryIconUrl={activeEntry.acpRegistryIconUrl}
                showBadge={showInstanceBadge}
                className="size-4"
                iconClassName={cn("size-4", props.activeProviderIconClassName)}
                indicatorBackground={props.instanceIndicatorBackground ?? "var(--contrast-input)"}
                badgeClassName={cn(
                  "right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs",
                  size === "xs" && "shadow-none",
                )}
              />
            </span>
          ) : null}
          {props.isComposerOwned && !activeAccountHint ? (
            <span {...triggerTextProps}>{triggerText}</span>
          ) : (
            <Tooltip>
              <TooltipTrigger render={<span {...triggerTextProps} />}>{triggerText}</TooltipTrigger>
              <TooltipPopup side="top">{triggerTooltipContent}</TooltipPopup>
            </Tooltip>
          )}
          {activeMarker ? (
            <span
              aria-hidden="true"
              className="shrink-0 font-mono text-2xs text-muted-foreground"
            >
              {activeMarker}
            </span>
          ) : null}
          {props.triggerSuffix}
          {!selectedEntries && props.triggerLabel === undefined && activeEntry ? (
            <ModelPickerTriggerAccountIndicator
              environmentId={props.environmentId}
              instanceId={activeEntry.instanceId}
            />
          ) : null}
          {selectedModel?.isUnavailable && !selectedEntries && props.triggerLabel === undefined ? (
            <Badge variant="outline" size="sm">
              {controlsT("chatControls.copy29")}
            </Badge>
          ) : null}
        </span>
      </PopoverTrigger>
      <PopoverPopup
        {...(props.isComposerOwned ? composerFloatingLayerProps : {})}
        ref={(popup) => {
          popupRef.current = popup;
          const unlock = lockBackgroundScroll(popup);
          return () => {
            popupRef.current = null;
            unlock?.();
          };
        }}
        initialFocus={() =>
          isCoarsePointer
            ? popupRef.current
            : optionsVisible
              ? (effortFocusTarget() ?? popupRef.current)
              : searchInputRef.current
        }
        align={props.popupAlign ?? (docked ? "end" : "start")}
        // Docked, the popup opens above the composer and slides over it when that space is short,
        // so a short window gets its full height (Floating UI sizes to the viewport) instead of a sliver.
        {...(docked
          ? { side: "top" as const, collisionAvoidance: { side: "shift", align: "shift" } as const }
          : {})}
        data-model-effort-popup={optionsVisible || undefined}
        className="before:hidden"
        padding="none"
        touchBackdrop
      >
        {docked ? (
          <div
            className={cn(
              "flex max-h-(--available-height) flex-col overflow-hidden",
              optionsVisible
                ? "w-[min(15.875rem,calc(100vw-1rem))]"
                : "w-[min(20rem,calc(100vw-1rem))]",
            )}
          >
            {optionsVisible ? (
              <>
                <div
                  data-model-picker-effort
                  className="min-h-0 overflow-y-auto overscroll-contain px-3 py-2"
                  onKeyDown={(event) => {
                    if (
                      event.key === "ArrowLeft" &&
                      !(event.target instanceof HTMLInputElement) &&
                      event.currentTarget.contains(event.target as Node)
                    ) {
                      event.preventDefault();
                      backToModels();
                    }
                  }}
                >
                  {props.renderEffortColumn?.(modelButton)}
                </div>
              </>
            ) : (
              <>
                {picker}
                {props.modelOptionsFooter && (
                  <div className="max-h-40 overflow-y-auto px-2 empty:hidden">
                    {props.modelOptionsFooter}
                  </div>
                )}
              </>
            )}
            {!optionsVisible && props.footer}
            {!optionsVisible && (
              <div className="flex shrink-0 items-center justify-between gap-1 border-t border-border/70 px-1.5 py-1 empty:hidden">
                {props.onOpenProviderSetup && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      props.onOpenProviderSetup?.(activeInstanceId, "models");
                    }}
                    className="hover-feedback inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-ring"
                  >
                    <Settings2Icon aria-hidden className="size-3.5" />
                    {tx("Manage models")}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          picker
        )}
        {props.selectedModels === undefined && !docked ? (
          <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
});
