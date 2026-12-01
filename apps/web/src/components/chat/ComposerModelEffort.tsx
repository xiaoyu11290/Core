import type { ResolvedAppLocale } from "@t3tools/shared/appLocale";
import { translateWebSource } from "~/i18n/messages";
import { useI18n } from "~/i18n/WebI18nContext";
import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionDescriptor, RuntimeMode } from "@t3tools/contracts";
import type { EffortDisplay } from "@t3tools/contracts/settings";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import {
  RotateCcwIcon,
  CheckIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  WorkflowIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  use,
  useId,
  useRef,
  useState,
} from "react";

import { cn } from "~/lib/utils";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { ComposerControlSize } from "./ComposerControl";
import { ComposerPermissionsSection, type RuntimeModeOption } from "./ComposerFooterControls";
import { composerFloatingLayerProps, focusCheckedPermission } from "./composerEventScope";
import { EffortGlyph, FastBolt, resolveEffortGlyph } from "./EffortGlyph";
import { DockedPickerContext } from "./ProviderModelPicker";
import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  ULTRATHINK_IN_BODY_NOTE,
  useTraitsSelection,
} from "./TraitsPicker";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;
type BooleanDescriptor = Extract<ProviderOptionDescriptor, { type: "boolean" }>;

/** Service tiers, Claude's Fast mode, and Ultracode sit in the footer, not the column. */
function splitSpeed(
  selects: ReadonlyArray<SelectDescriptor>,
  toggles: ReadonlyArray<BooleanDescriptor>,
) {
  const speedSelect = selects.find((descriptor) => descriptor.id === "serviceTier") ?? null;
  const fastToggle = toggles.find((descriptor) => descriptor.id === "fastMode") ?? null;
  const ultracodeToggle = toggles.find((descriptor) => descriptor.id === "ultracode") ?? null;
  return {
    speedSelect,
    fastToggle,
    ultracodeToggle,
    columnSelects: selects.filter((descriptor) => descriptor !== speedSelect),
    columnToggles: toggles.filter(
      (descriptor) => descriptor !== fastToggle && descriptor !== ultracodeToggle,
    ),
  };
}

const ADVANCED_OPTION_DESCRIPTIONS = new Map([
  ["_t3/session-mode", "Chooses how the provider runs this session."],
  ["mode", "Chooses how the provider runs this session."],
  ["sandbox", "Chooses whether tools run locally or in the provider’s isolated environment."],
  ["multitask", "Lets CodeBuddy handle parallel tasks within this session."],
  ["auto_approve", "Controls whether the provider requests tool approval."],
]);

type ColumnControl =
  | { kind: "select"; descriptor: SelectDescriptor }
  | { kind: "boolean"; descriptor: BooleanDescriptor };

/**
 * Reasoning belongs to the composer control. The model picker lists the other provider options.
 */
function columnControls(
  selects: ReadonlyArray<SelectDescriptor>,
  toggles: ReadonlyArray<BooleanDescriptor>,
) {
  const { columnSelects, columnToggles } = splitSpeed(selects, toggles);
  const controls: ReadonlyArray<ColumnControl> = [
    ...columnSelects.map((descriptor) => ({ kind: "select" as const, descriptor })),
    ...columnToggles.map((descriptor) => ({ kind: "boolean" as const, descriptor })),
  ];
  const effort = controls.find((control) => isReasoningControl(control.descriptor)) ?? null;
  return { effort, others: controls.filter((control) => control !== effort) };
}

/**
 * What the model trigger shows after the model name: the effort word (or bars, per the
 * Appearance setting), a bolt for Fast, a workflow icon for Ultracode, and other traits such as a
 * context window.
 */
export function describeComposerEffort(
  traits: TraitsSelectionInput | null,
  effortDisplay: EffortDisplay,
  size: ComposerControlSize,
  locale: ResolvedAppLocale = "en",
): { suffix: ReactNode; detail: string | null } {
  if (!traits) return { suffix: null, detail: null };
  const visibility = getTraitsSectionVisibility(traits);
  if (!visibility.hasAnyControls) return { suffix: null, detail: null };
  const modelSelection =
    traits.instanceId && traits.model
      ? { instanceId: traits.instanceId, model: traits.model, options: traits.modelOptions ?? [] }
      : null;
  const primary = visibility.primarySelectDescriptor;
  const display = buildTraitsTriggerDisplay({
    descriptors: visibility.descriptors.filter(
      (descriptor) => !ADVANCED_OPTION_DESCRIPTIONS.has(descriptor.id),
    ),
    primarySelectDescriptorId: primary?.id ?? null,
    ultrathinkPromptControlled: visibility.ultrathinkPromptControlled,
    modelSelection,
    reportedModelSelection: traits.reportedModelSelection,
  });
  // Reasoning can appear anywhere among the provider's options.
  const reasoning =
    columnControls(visibility.selectDescriptors, visibility.booleanDescriptors).effort
      ?.descriptor ?? null;
  const ultrathink = visibility.ultrathinkPromptControlled && reasoning === primary;
  const glyph =
    reasoning?.type === "select"
      ? resolveEffortGlyph(
          reasoning,
          ultrathink
            ? "ultrathink"
            : getDescriptorStringValue(reasoning, modelSelection, traits.reportedModelSelection),
        )
      : null;
  // Workflow levels such as Ultracode always show their name; the setting names every level.
  const word = glyph
    ? (glyph.special ?? (effortDisplay === "label" ? glyph.label : null))
    : !reasoning
      ? null
      : reasoning.type === "boolean"
        ? `${translateWebSource(locale, reasoning.label)} ${translateWebSource(locale, reasoning.currentValue === true ? "On" : "Off")}`
        : ultrathink
          ? "Ultrathink"
          : (getProviderOptionCurrentLabel(
              reasoning,
              modelSelection,
              traits.reportedModelSelection,
            ) ?? (reasoning.id === "thinking" ? reasoning.label : null));
  const fast = display.speedLabel === "Fast" || display.speedLabel === "Ultrafast";
  // Agent options such as modes live in the picker; the trigger adds only the context window.
  const contextWindow =
    visibility.contextWindowDescriptor &&
    getProviderOptionCurrentLabel(
      visibility.contextWindowDescriptor,
      modelSelection,
      traits.reportedModelSelection,
    );
  const detail =
    display.label
      .split(" · ")
      .map((label) => translateWebSource(locale, label))
      .join(" · ") || null;
  if (!word && !glyph && !fast && !display.ultracode && !contextWindow)
    return { suffix: null, detail };
  return {
    detail,
    suffix: (
      <span
        className={cn(
          "flex shrink-0 items-center gap-1.5 text-muted-foreground group-hover/model-trigger:text-foreground group-data-pressed/model-trigger:text-foreground group-data-popup-open/model-trigger:text-foreground",
          // A word space after the model name: the regular trigger's gap is wider than one.
          size === "sm" && "-ms-0.5",
        )}
      >
        {word ? (
          <span data-composer-control-label className="max-w-24 truncate">
            {translateWebSource(locale, word)}
          </span>
        ) : glyph ? (
          <EffortGlyph count={glyph.count} filled={glyph.filled} size={size} />
        ) : null}
        {fast ? <FastBolt ultra={display.speedLabel === "Ultrafast"} /> : null}
        {display.ultracode ? (
          <WorkflowIcon aria-hidden="true" data-composer-control-icon className="size-3" />
        ) : null}
        {contextWindow ? (
          <span
            // A label, so icon-only footers drop it; compacted rows drop it before the model.
            data-composer-control-label
            data-composer-secondary-trait
            className="max-w-24 truncate text-xs"
          >
            {translateWebSource(locale, contextWindow)}
          </span>
        ) : null}
      </span>
    ),
  };
}

const COLUMN_ROW =
  "flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-sm px-2 text-left text-sm text-foreground outline-none hover:bg-foreground/[0.09] focus-visible:bg-foreground/[0.09] disabled:cursor-not-allowed disabled:opacity-64";
const COLUMN_LABEL = "px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs";

function ColumnRow(props: {
  label: string;
  /** Shown on hover; the column is too narrow to print it under the label. */
  description?: string | undefined;
  selected: boolean;
  /** The column's one tab stop: the selected level, else the first when none shows as selected. */
  tabStop: boolean;
  isDefault?: boolean | undefined;
  disabled?: boolean;
  onPick: () => void;
}) {
  const { locale: incrementalLocale } = useI18n();
  const rowProps = {
    type: "button",
    role: "radio",
    "aria-checked": props.selected,
    disabled: props.disabled,
    "data-effort-row": true,
    // Focus lands on a level after a model pick.
    "data-effort-level": true,
    // Up and Down move between rows.
    tabIndex: props.tabStop ? 0 : -1,
    className: COLUMN_ROW,
    onClick: props.onPick,
  } as const;
  const content = (
    <>
      <span className="min-w-0 flex-1 truncate">
        {translateWebSource(incrementalLocale, props.label)}
      </span>
      {props.selected ? (
        <>
          {props.isDefault ? (
            <span className="sr-only">{translateWebSource(incrementalLocale, "Default")}</span>
          ) : null}
          <CheckIcon aria-hidden="true" className="size-3.5" />
        </>
      ) : props.isDefault ? (
        <span className="text-muted-foreground/70 text-xs">
          {translateWebSource(incrementalLocale, "Default")}
        </span>
      ) : null}
    </>
  );
  if (!props.description) return <button {...rowProps}>{content}</button>;
  return (
    <Tooltip>
      <TooltipTrigger render={<button {...rowProps} />}>{content}</TooltipTrigger>
      <TooltipPopup side="right" className="max-w-56">
        {translateWebSource(incrementalLocale, props.description)}
      </TooltipPopup>
    </Tooltip>
  );
}

function moveBetweenRows(event: KeyboardEvent<HTMLElement>) {
  if (
    event.target instanceof HTMLInputElement ||
    (event.key !== "ArrowDown" && event.key !== "ArrowUp")
  )
    return;
  // An option's side menu is a React child here, but it moves through its own items.
  if (!event.currentTarget.contains(event.target as Node)) return;
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-effort-row]:not(:disabled)"),
  );
  const index = rows.findIndex((row) => row === document.activeElement);
  const next =
    rows[Math.min(rows.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))];
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
  next.scrollIntoView({ block: "nearest" });
}

function QuickEffortLevels(props: { traits: TraitsSelectionInput }) {
  const { locale: incrementalLocale } = useI18n();
  const traits = useTraitsSelection(props.traits);
  const { effort } = columnControls(traits.selectDescriptors, traits.booleanDescriptors);
  if (!effort) return <NoEffortRow />;
  const descriptor = effort.descriptor;
  if (traits.modelIsUnavailable) {
    const value = traits.currentLabel(descriptor);
    return (
      <div className="p-2 text-sm text-muted-foreground">
        {translateWebSource(incrementalLocale, value ?? descriptor.label)}
      </div>
    );
  }
  const model = props.traits.models.find((model) => model.slug === props.traits.model);
  const locked =
    descriptor.id === traits.primarySelectDescriptor?.id && traits.ultrathinkInBodyText;
  return (
    <EffortRows
      key={JSON.stringify([props.traits.instanceId, props.traits.model, descriptor.id])}
      control={effort}
      traits={traits}
      locked={locked}
      speed={<SpeedControl traits={props.traits} />}
      modelLabel={model?.name ?? props.traits.model}
      modelDefault={
        model?.capabilities?.optionDescriptors?.find((option) => option.id === descriptor.id)
          ?.currentValue
      }
    />
  );
}

type TraitsSelection = ReturnType<typeof useTraitsSelection>;

function EffortRows(props: {
  control: ColumnControl;
  traits: TraitsSelection;
  locked: boolean;
  speed: ReactNode;
  modelLabel?: string | null | undefined;
  modelDefault?: string | boolean | undefined;
}) {
  const { locale: incrementalLocale } = useI18n();
  const stopsId = useId();
  const [drag, setDrag] = useState<{ pointerId: number; position: number } | null>(null);
  const { control, traits } = props;
  const { descriptor } = control;
  if (control.kind === "boolean") {
    return (
      <div
        role="radiogroup"
        aria-label={translateWebSource(incrementalLocale, descriptor.label)}
        className="flex flex-col gap-0.5"
      >
        {([true, false] as const).map((value) => (
          <ColumnRow
            key={String(value)}
            label={value ? "On" : "Off"}
            selected={(control.descriptor.currentValue === true) === value}
            tabStop={(control.descriptor.currentValue === true) === value}
            onPick={() => traits.changeBoolean(descriptor.id, value)}
          />
        ))}
      </div>
    );
  }
  const { locked } = props;
  const value = traits.selectValue(control.descriptor);
  const choices = selectableProviderOptionChoices(control.descriptor);
  const selectedIndex = choices.findIndex((option) => option.id === value);
  const index = locked ? Math.max(0, choices.length - 1) : Math.max(0, selectedIndex);
  const defaultChoice =
    choices.find((option) => option.isDefault) ??
    choices.find((option) => option.id === props.modelDefault);
  if (!choices.length) return <NoEffortRow />;
  const disabled = locked || choices.length === 1;
  const unspecified = !locked && selectedIndex < 0 && choices.length > 1;
  const minimum = unspecified ? -1 : 0;
  const preview = disabled ? undefined : drag?.position;
  const position = preview ?? (unspecified ? -1 : index);
  const current = choices[preview === undefined ? selectedIndex : Math.round(preview)];
  const steps = choices.length - 1 - minimum;
  const fraction = steps > 0 ? (position - minimum) / steps : 1;
  const label = translateWebSource(incrementalLocale, descriptor.label);
  const currentLabel = locked
    ? "Ultrathink"
    : translateWebSource(
        incrementalLocale,
        current?.label ?? traits.currentLabel(descriptor) ?? "Default",
      );
  const commit = (rawPosition: number) => {
    const next = choices[Math.round(rawPosition)];
    if (!disabled && next && next.id !== value) traits.changeSelect(control.descriptor, next.id);
  };
  const cancelDrag = (event: PointerEvent<HTMLInputElement>) => {
    if (drag?.pointerId === event.pointerId) setDrag(null);
  };
  return (
    <section className="core-effort-control">
      <div className="grid grid-cols-[1.75rem_minmax(0,1fr)_1.75rem] items-start gap-1">
        <div>{props.speed}</div>
        <div className="min-w-0 text-center">
          <strong
            key={currentLabel}
            className="core-effort-value block truncate text-base font-semibold text-foreground"
          >
            {currentLabel}
          </strong>
          <span className="block truncate text-xs text-muted-foreground">{props.modelLabel}</span>
        </div>
        <button
          type="button"
          aria-label={incrementalLocale === "zh-CN" ? "恢复默认推理强度" : "Reset reasoning effort"}
          disabled={disabled || !defaultChoice || defaultChoice.id === value}
          className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-30"
          onClick={() => {
            if (defaultChoice) traits.changeSelect(control.descriptor, defaultChoice.id);
          }}
        >
          <RotateCcwIcon aria-hidden className="size-3.5" />
        </button>
      </div>
      <div
        className="core-effort-track"
        data-dragging={drag ? "" : undefined}
        style={{ "--effort-position": fraction } as CSSProperties}
      >
        <div className="core-effort-rail" aria-hidden>
          <div className="core-effort-fill" />
          <datalist id={stopsId} className="core-effort-stops">
            {unspecified && (
              <option
                value={-1}
                label={translateWebSource(incrementalLocale, "Default")}
                data-filled
              />
            )}
            {choices.map((choice, stop) => (
              <option
                key={choice.id}
                value={stop}
                label={translateWebSource(incrementalLocale, choice.label)}
                data-filled={stop <= position || undefined}
              />
            ))}
          </datalist>
        </div>
        <input
          type="range"
          list={stopsId}
          min={minimum}
          max={Math.max(1, choices.length - 1)}
          step={drag ? "any" : 1}
          value={position}
          aria-label={label}
          aria-valuetext={currentLabel}
          disabled={disabled}
          data-effort-level
          data-effort-row
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || drag) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDrag({ pointerId: event.pointerId, position });
          }}
          onPointerUp={(event) => {
            if (drag?.pointerId !== event.pointerId) return;
            commit(event.currentTarget.valueAsNumber);
            setDrag(null);
          }}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={cancelDrag}
          onKeyDown={(event) => {
            if (
              ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
            )
              event.stopPropagation();
          }}
          onChange={(event) => {
            const next = event.currentTarget.valueAsNumber;
            if (drag) setDrag({ ...drag, position: next });
            else commit(next);
          }}
        />
      </div>
      <div className="sr-only">
        <span>
          {translateWebSource(incrementalLocale, unspecified ? "Default" : choices[0]!.label)}
        </span>
        <span>
          {choices.length > 1 &&
            translateWebSource(incrementalLocale, choices[choices.length - 1]!.label)}
        </span>
      </div>
      {locked && (
        <p className="text-xs text-muted-foreground">
          {translateWebSource(incrementalLocale, ULTRATHINK_IN_BODY_NOTE)}
        </p>
      )}
    </section>
  );
}

const OPTION_ROW = cn(COLUMN_ROW, "h-auto py-1");

/** An option's name over its current value. */
function OptionRowText(props: { label: string; value: string; description?: string | undefined }) {
  const { locale: incrementalLocale } = useI18n();
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-muted-foreground text-xs">
        {translateWebSource(incrementalLocale, props.label)}
      </span>
      <span className="truncate">{translateWebSource(incrementalLocale, props.value)}</span>
      {props.description && (
        <span className="mt-0.5 text-2xs text-muted-foreground">
          {translateWebSource(incrementalLocale, props.description)}
        </span>
      )}
    </span>
  );
}

/**
 * One select besides reasoning, such as an agent's session mode. It names the current choice and
 * opens the rest beside the column, so any number of options leaves the levels in place.
 */
function OptionMenuRow(props: {
  descriptor: SelectDescriptor;
  traits: TraitsSelection;
  description?: string | undefined;
  /** Holds the column's tab stop when the model has no levels. */
  tabStop: boolean;
}) {
  const { locale: incrementalLocale } = useI18n();
  const { descriptor, traits } = props;
  const [open, setOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement>(null);
  const choices = selectableProviderOptionChoices(descriptor);
  const value = traits.selectValue(descriptor);
  const current = choices.find((choice) => choice.id === value)?.label ?? "";
  return (
    <Menu
      open={open}
      // A modal menu would cover the picker, so the next click there would only close it.
      modal={false}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) return;
        const checked = popupRef.current?.querySelector<HTMLElement>(
          '[role="menuitemradio"][aria-checked="true"]',
        );
        checked?.focus({ preventScroll: true });
        checked?.scrollIntoView({ block: "nearest" });
      }}
    >
      {/* No hover opening: an opened menu takes focus, which would steal typing from search. */}
      <MenuTrigger
        render={
          <button
            type="button"
            data-effort-row
            tabIndex={props.tabStop ? 0 : -1}
            aria-label={`${translateWebSource(incrementalLocale, descriptor.label)}: ${translateWebSource(incrementalLocale, current)}`}
            className={cn(OPTION_ROW, "data-popup-open:bg-foreground/[0.09]")}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight") return;
              event.preventDefault();
              event.stopPropagation();
              setOpen(true);
            }}
          />
        }
      >
        <OptionRowText label={descriptor.label} value={current} description={props.description} />
        <ChevronRightIcon
          aria-hidden="true"
          className="-me-1 size-3.5 shrink-0 text-muted-foreground"
        />
      </MenuTrigger>
      <MenuPopup
        ref={popupRef}
        side="right"
        align="start"
        sideOffset={6}
        // A full-width column on phones leaves no room beside it, so fall below or above.
        collisionAvoidance={{ fallbackAxisSide: "end" }}
        className="max-w-72"
        data-model-picker-option-menu
        {...composerFloatingLayerProps}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft") return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }}
      >
        <MenuRadioGroup
          aria-label={translateWebSource(incrementalLocale, descriptor.label)}
          value={value}
          onValueChange={(next: string) => {
            if (next !== value) traits.changeSelect(descriptor, next);
          }}
        >
          {choices.map((choice) => (
            <MenuRadioItem key={choice.id} value={choice.id} closeOnClick>
              <span className="flex items-center gap-3">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">
                    {translateWebSource(incrementalLocale, choice.label)}
                  </span>
                  {choice.description ? (
                    <span className="line-clamp-2 text-muted-foreground text-xs">
                      {translateWebSource(incrementalLocale, choice.description)}
                    </span>
                  ) : null}
                </span>
                {choice.isDefault ? (
                  <span className="text-muted-foreground/70 text-xs">
                    {translateWebSource(incrementalLocale, "Default")}
                  </span>
                ) : null}
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** A two-state option toggles in place; a menu would add a click for nothing. */
function OptionSwitchRow(props: {
  descriptor: BooleanDescriptor;
  traits: TraitsSelection;
  description?: string | undefined;
  tabStop: boolean;
}) {
  const { locale: incrementalLocale } = useI18n();
  const { descriptor, traits } = props;
  const checked = descriptor.currentValue === true;
  return (
    <label className={cn(OPTION_ROW, "has-focus-visible:bg-foreground/[0.09]")}>
      <OptionRowText
        label={descriptor.label}
        value={checked ? "On" : "Off"}
        description={props.description}
      />
      <Switch
        size="sm"
        checked={checked}
        onCheckedChange={(next) => traits.changeBoolean(descriptor.id, next)}
        aria-label={translateWebSource(incrementalLocale, descriptor.label)}
        data-effort-row
        tabIndex={props.tabStop ? 0 : -1}
      />
    </label>
  );
}

function NoEffortRow() {
  const { locale: incrementalLocale } = useI18n();
  return (
    <div className="flex h-8 items-center px-2 text-muted-foreground text-sm">
      {translateWebSource(incrementalLocale, "No effort levels")}
    </div>
  );
}

export function ComposerModelOptionsColumn(props: { traits: TraitsSelectionInput }) {
  const { locale } = useI18n();
  const picker = use(DockedPickerContext);
  const traits = useTraitsSelection(props.traits);
  const { others } = columnControls(traits.selectDescriptors, traits.booleanDescriptors);
  const visibleOptions = traits.modelIsUnavailable
    ? others.filter(({ descriptor }) => traits.currentLabel(descriptor))
    : others;
  if (visibleOptions.length === 0) return null;

  const advanced = visibleOptions.filter(({ descriptor }) =>
    ADVANCED_OPTION_DESCRIPTIONS.has(descriptor.id),
  );
  const quick = visibleOptions.filter(
    ({ descriptor }) => !ADVANCED_OPTION_DESCRIPTIONS.has(descriptor.id),
  );
  const optionRow = (control: ColumnControl, tabStop: boolean) => {
    const { descriptor } = control;
    if (traits.modelIsUnavailable) {
      return (
        <div key={descriptor.id}>
          <div className={COLUMN_LABEL}>{translateWebSource(locale, descriptor.label)}</div>
          <div className="px-2 pb-1.5 text-muted-foreground/80 text-xs">
            {translateWebSource(locale, traits.currentLabel(descriptor) ?? "")}
          </div>
        </div>
      );
    }
    const description =
      descriptor.label === "Permission Mode"
        ? "Controls when CodeBuddy asks before running tools."
        : ADVANCED_OPTION_DESCRIPTIONS.get(descriptor.id);
    return control.kind === "boolean" ? (
      <OptionSwitchRow
        key={descriptor.id}
        descriptor={control.descriptor}
        description={description}
        traits={traits}
        tabStop={tabStop}
      />
    ) : (
      <OptionMenuRow
        key={descriptor.id}
        descriptor={control.descriptor}
        description={description}
        traits={traits}
        tabStop={tabStop}
      />
    );
  };
  return (
    <>
      {quick.length > 0 && (
        <div className="shrink-0 px-3 pt-2.5">
          <div className="flex h-8 items-center gap-2 border-b border-border/70 pb-1.5">
            <span className="shrink-0 text-xs font-medium text-muted-foreground">
              {translateWebSource(locale, "Options")}
            </span>
            <span className="ms-auto min-w-0 truncate text-muted-foreground text-xs">
              {picker.modelLabel}
            </span>
          </div>
        </div>
      )}
      <div
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-2"
        onKeyDownCapture={moveBetweenRows}
      >
        {quick.map((control, index) => optionRow(control, index === 0))}
        {advanced.length > 0 && (
          <Collapsible key={props.traits.instanceId} className="min-w-0">
            <CollapsibleTrigger
              data-effort-row
              tabIndex={quick.length === 0 ? 0 : -1}
              className="group flex w-full items-center justify-between gap-1 rounded-md px-2 py-2 text-left text-xs font-medium text-muted-foreground outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:bg-foreground/[0.09]"
            >
              {translateWebSource(locale, "Advanced runtime options")}
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 shrink-0 group-aria-expanded:rotate-90"
              />
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="flex flex-col gap-0.5">
                {advanced.map((control) => optionRow(control, true))}
              </div>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </div>
    </>
  );
}

const FOOTER_SEGMENT =
  "flex h-6 cursor-pointer items-center justify-center gap-1 px-2 text-muted-foreground text-xs outline-none first:rounded-l-md last:rounded-r-md hover:text-foreground data-checked:bg-input/72 data-checked:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

function SpeedControl(props: { traits: TraitsSelectionInput }) {
  const { locale } = useI18n();
  const traits = useTraitsSelection(props.traits);
  const { speedSelect, fastToggle } = splitSpeed(
    traits.selectDescriptors,
    traits.booleanDescriptors,
  );
  const options = speedSelect
    ? selectableProviderOptionChoices(speedSelect)
    : fastToggle
      ? [
          { id: "default", label: "Standard", description: undefined },
          { id: "fast", label: "Fast", description: undefined },
        ]
      : [];
  if (traits.modelIsUnavailable || options.length < 2) return null;
  const id = speedSelect
    ? traits.selectValue(speedSelect)
    : fastToggle?.currentValue
      ? "fast"
      : "default";
  const current = options.find((choice) => choice.id === id);
  const standard = options.find(
    (o) => ["default", "standard", "auto"].includes(o.id) || o.label === "Standard",
  );
  const active = !!current && !!standard && current.id !== standard.id;
  const pick = (next: string) => {
    if (speedSelect) traits.changeSelect(speedSelect, next);
    else if (fastToggle) traits.changeBoolean(fastToggle.id, next === "fast");
  };
  const name =
    translateWebSource(locale, "Speed") +
    " · " +
    translateWebSource(locale, current?.label ?? "Default");
  const buttonProps = {
    type: "button",
    "aria-label": name,
    "data-core-speed": true,
    "data-active": active,
    className:
      "grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[active=true]:bg-info/10 data-[active=true]:text-info-foreground",
  } as const;
  const icon = <FastBolt ultra={current?.id === "ultrafast"} />;
  if (options.length === 2 && standard) {
    const fast = options.find((o) => o !== standard)!;
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              {...buttonProps}
              aria-pressed={active}
              onClick={() => pick(active ? standard.id : fast.id)}
            />
          }
        >
          {icon}
        </TooltipTrigger>
        <TooltipPopup>
          {translateWebSource(locale, active ? standard.label : fast.label)}
        </TooltipPopup>
      </Tooltip>
    );
  }
  return (
    <Menu>
      <MenuTrigger render={<button {...buttonProps} />}>{icon}</MenuTrigger>
      <MenuPopup
        side="top"
        align="start"
        data-model-picker-option-menu
        {...composerFloatingLayerProps}
      >
        <MenuRadioGroup value={id ?? ""} onValueChange={pick}>
          {options.map((o) => (
            <MenuRadioItem key={o.id} value={o.id} closeOnClick>
              <span className="min-w-0 flex-1">
                <span className="block">{translateWebSource(locale, o.label)}</span>
                {o.description && (
                  <span className="block text-xs text-muted-foreground">
                    {translateWebSource(locale, o.description)}
                  </span>
                )}
              </span>
              <MenuRadioItemIndicator />
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

export function QuickComposerEffort(props: {
  traits: TraitsSelectionInput;
  suffix: ReactNode;
  disabled: boolean;
}) {
  const { locale } = useI18n();
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={props.disabled}
            data-core-quick-effort
            data-composer-shortcut="composer.effort"
            aria-label={translateWebSource(locale, "Reasoning effort")}
            className="inline-flex min-h-7 shrink-0 items-center rounded-lg px-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        {props.suffix}
      </PopoverTrigger>
      <PopoverPopup
        ref={popupRef}
        side="top"
        align="end"
        padding="none"
        className="w-64"
        initialFocus={(interaction) => {
          if (interaction === "touch") return false;
          return (
            popupRef.current?.querySelector<HTMLElement>(
              '[data-effort-level]:is(input, [aria-checked="true"]):not(:disabled)',
            ) ?? true
          );
        }}
        onKeyDownCapture={moveBetweenRows}
      >
        <QuickEffortLevels traits={props.traits} />
      </PopoverPopup>
    </Popover>
  );
}

function UltracodeControl(props: { traits: TraitsSelectionInput }) {
  const traits = useTraitsSelection(props.traits);
  const { ultracodeToggle } = splitSpeed(traits.selectDescriptors, traits.booleanDescriptors);
  if (traits.modelIsUnavailable || !ultracodeToggle) return null;
  const on = ultracodeToggle.currentValue === true;
  return (
    <div className="flex rounded-lg bg-input/40 p-0.5">
      <button
        type="button"
        aria-pressed={on}
        data-checked={on || undefined}
        className={FOOTER_SEGMENT}
        onClick={() => traits.changeBoolean(ultracodeToggle.id, !on)}
      >
        <WorkflowIcon aria-hidden="true" className="size-3" />
        {ultracodeToggle.label}
      </button>
    </div>
  );
}

/** Permissions change rarely, so the footer names the mode and nests the choice in a menu. */
function PermissionsMenu(props: {
  runtimeMode: RuntimeMode;
  options: ReadonlyArray<RuntimeModeOption>;
  onChange: (mode: RuntimeMode) => void;
}) {
  const { locale: incrementalLocale } = useI18n();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = props.options.find((option) => option.mode === props.runtimeMode);
  if (!current) return null;
  const CurrentIcon = current.icon;
  return (
    <Menu
      onOpenChangeComplete={(open) => {
        if (open) focusCheckedPermission(triggerRef.current);
      }}
    >
      <MenuTrigger
        render={
          <button
            ref={triggerRef}
            type="button"
            data-composer-permissions-trigger
            aria-label={`${translateWebSource(incrementalLocale, "Permissions")}: ${translateWebSource(incrementalLocale, current.label)}`}
            className="ms-auto flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-muted-foreground text-xs outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-foreground/[0.09] data-popup-open:text-foreground"
          />
        }
      >
        <CurrentIcon aria-hidden="true" className="size-3.5" />
        {translateWebSource(incrementalLocale, current.label)}
        <ChevronUpIcon aria-hidden="true" className="size-3" />
      </MenuTrigger>
      <MenuPopup side="top" align="end" {...composerFloatingLayerProps}>
        <ComposerPermissionsSection
          runtimeMode={props.runtimeMode}
          runtimeModeOptions={props.options}
          onRuntimeModeChange={props.onChange}
        />
      </MenuPopup>
    </Menu>
  );
}

/** The model picker's footer: speed stays one click away, permissions sit one menu deeper. */
export function ComposerPickerFooter(props: {
  traits: TraitsSelectionInput | null;
  showPermissions?: boolean;
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border/70 bg-muted/40 px-3 py-2 empty:hidden">
      {props.traits &&
      !getTraitsSectionVisibility(props.traits).selectDescriptors.some(isReasoningControl) ? (
        <SpeedControl traits={props.traits} />
      ) : null}
      {props.traits ? <UltracodeControl traits={props.traits} /> : null}
      {props.showPermissions !== false && (
        <PermissionsMenu
          runtimeMode={props.runtimeMode}
          options={props.runtimeModeOptions}
          onChange={props.onRuntimeModeChange}
        />
      )}
    </div>
  );
}
