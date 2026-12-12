import type { ResolvedAppLocale } from "@t3tools/shared/appLocale";
import { translateWebSource } from "~/i18n/messages";
import { useI18n } from "~/i18n/WebI18nContext";
import {
  buildTraitsTriggerDisplay,
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionDescriptor, RuntimeMode } from "@t3tools/contracts";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import {
  InfinityIcon,
  RotateCcwIcon,
  CheckIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ZapIcon,
  WorkflowIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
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
import { Switch } from "../ui/switch";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerPermissionsSection, type RuntimeModeOption } from "./ComposerFooterControls";
import { composerFloatingLayerProps, focusCheckedPermission } from "./composerEventScope";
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

function effortLabel(locale: ResolvedAppLocale, label: string) {
  return label === "Max" ? label : translateWebSource(locale, label);
}

export function describeComposerEffort(
  traits: TraitsSelectionInput | null,
  locale: ResolvedAppLocale = "en",
) {
  const empty = { suffix: null, detail: null, hasEffort: false, hasOptions: false };
  if (!traits) return empty;
  const visibility = getTraitsSectionVisibility(traits);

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
  const controls = columnControls(visibility.selectDescriptors, visibility.booleanDescriptors);
  const reasoning = controls.effort?.descriptor ?? null;
  const hasEffort = reasoning !== null;
  const hasOptions = hasEffort || controls.others.length > 0;
  const ultrathink = visibility.ultrathinkPromptControlled && reasoning === primary;
  const word = !reasoning
    ? null
    : ultrathink
      ? "Ultrathink"
      : reasoning.type === "boolean"
        ? `${translateWebSource(locale, reasoning.label)} ${translateWebSource(locale, reasoning.currentValue === true ? "On" : "Off")}`
        : (getProviderOptionCurrentLabel(
            reasoning,
            modelSelection,
            traits.reportedModelSelection,
          ) ?? (reasoning.id === "thinking" ? reasoning.label : null));
  const detail =
    display.label
      .split(" · ")
      .map((label) => effortLabel(locale, label))
      .join(" · ") || null;
  return {
    detail,
    hasEffort,
    hasOptions,
    suffix: word ? (
      <span
        data-composer-control-label
        className="max-w-24 shrink-0 truncate text-muted-foreground"
      >
        {effortLabel(locale, word)}
      </span>
    ) : null,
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

export function ComposerEffortLevels(props: {
  traits: TraitsSelectionInput;
  modelButton?: ReactNode;
}) {
  const { locale: incrementalLocale } = useI18n();
  const traits = useTraitsSelection(props.traits);
  const { effort } = columnControls(traits.selectDescriptors, traits.booleanDescriptors);
  if (!effort)
    return (
      <>
        {props.modelButton}
        <NoEffortRow />
      </>
    );
  const descriptor = effort.descriptor;
  const model = props.traits.models.find((option) => option.slug === props.traits.model);
  if (traits.modelIsUnavailable) {
    const value = traits.currentLabel(descriptor);
    return (
      <div className="p-2 text-sm text-muted-foreground">
        {props.modelButton}
        {translateWebSource(incrementalLocale, value ?? descriptor.label)}
      </div>
    );
  }
  const locked =
    descriptor.id === traits.primarySelectDescriptor?.id && traits.ultrathinkInBodyText;
  return (
    <EffortRows
      key={JSON.stringify([props.traits.instanceId, props.traits.model, descriptor.id])}
      control={effort}
      traits={traits}
      locked={locked}
      modelButton={props.modelButton}
      speed={<SpeedControl traits={props.traits} />}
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
  modelButton?: ReactNode;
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
        {props.modelButton}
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
  if (!choices.length)
    return (
      <>
        {props.modelButton}
        <NoEffortRow />
      </>
    );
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
    : effortLabel(
        incrementalLocale,
        current?.label ?? traits.currentLabel(descriptor) ?? "Default",
      );
  const persistent = descriptor.id === "reasoningEffort" && current?.id === "persistent";
  const atHighestLevel = Math.round(position) === choices.length - 1;
  const commit = (rawPosition: number) => {
    const next = choices[Math.round(rawPosition)];
    if (!disabled && next && next.id !== value) traits.changeSelect(control.descriptor, next.id);
  };
  const cancelDrag = (event: PointerEvent<HTMLInputElement>) => {
    if (drag?.pointerId === event.pointerId) setDrag(null);
  };
  return (
    <section
      className="core-effort-control"
      data-highest-effort={atHighestLevel || undefined}
      style={{ "--effort-position": fraction } as CSSProperties}
    >
      <div className="relative flex min-h-6 items-center justify-center text-center">
        <div className="absolute -start-2 top-0">{props.speed}</div>
        <div className="min-w-0 text-center">
          <strong
            key={currentLabel}
            className="block truncate text-sm font-medium leading-6 core-effort-value"
          >
            {currentLabel}
          </strong>
        </div>
        <button
          type="button"
          aria-label={incrementalLocale === "zh-CN" ? "恢复默认推理强度" : "Reset reasoning effort"}
          disabled={disabled || !defaultChoice || defaultChoice.id === value}
          className="absolute end-0 grid size-6 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-muted focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() => {
            if (defaultChoice) traits.changeSelect(control.descriptor, defaultChoice.id);
          }}
        >
          <RotateCcwIcon aria-hidden className="size-3.5" />
        </button>
      </div>
      {props.modelButton}
      {persistent && (
        <p id={stopsId + "-usage"} className="mb-1 text-center text-xs text-muted-foreground">
          {translateWebSource(incrementalLocale, "Keeps working on longer tasks. Uses more quota.")}
        </p>
      )}
      <div className="core-effort-track" data-dragging={drag ? "" : undefined}>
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
                label={effortLabel(incrementalLocale, choice.label)}
                data-filled={stop <= position || undefined}
              />
            ))}
          </datalist>
        </div>
        <span className="core-effort-thumb grid place-items-center" aria-hidden>
          {persistent && <InfinityIcon className="size-4 text-primary" />}
        </span>
        <input
          type="range"
          list={stopsId}
          min={minimum}
          max={Math.max(1, choices.length - 1)}
          step={drag ? "any" : 1}
          value={position}
          aria-label={label}
          aria-valuetext={currentLabel}
          aria-describedby={persistent ? stopsId + "-usage" : undefined}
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
        <span>{effortLabel(incrementalLocale, unspecified ? "Default" : choices[0]!.label)}</span>
        <span>
          {choices.length > 1 && effortLabel(incrementalLocale, choices[choices.length - 1]!.label)}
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

const OPTION_ROW = cn(COLUMN_ROW, "h-auto min-h-10 rounded-md bg-muted/75 px-2 py-1.5");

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
      <div className="flex min-w-0 flex-col gap-1.5 pb-1" onKeyDownCapture={moveBetweenRows}>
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
      "grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[active=true]:text-success",
  } as const;
  const icon = <ZapIcon aria-hidden className={cn("size-4", active && "fill-current")} />;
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
