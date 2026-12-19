import { ChatDisplayPreferences, SidebarPreferences } from "./SettingsPanels";
import {
  PaletteIcon,
  PanelsTopLeftIcon,
  MousePointerClickIcon,
  LeafIcon,
  ZapIcon,
  CheckIcon,
  ArrowUpIcon,
} from "lucide-react";
import { chatWidthLabel } from "./settingsFollowupPresentation";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import type { CSSProperties } from "react";
import {
  DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE,
  DEFAULT_UNIFIED_SETTINGS,
  type EnvironmentIdentificationMode,
  UserMessageBackground,
  MAX_APPEARANCE_CONTRAST,
  MAX_GLASS_OPACITY,
  MAX_PANEL_ANIMATION_DURATION_MS,
  MIN_APPEARANCE_CONTRAST,
  MIN_GLASS_OPACITY,
  MIN_PANEL_ANIMATION_DURATION_MS,
} from "@t3tools/contracts/settings";
import {
  resolveSidebarStageBackdropVariant,
  type SidebarStageBackdropVariant,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Switch } from "../ui/switch";
import { ProviderAccentColorPicker } from "./ProviderAccentColorPicker";
import { ThemeLibrary } from "./ThemeSettings";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";
import { AdvancedSettings } from "./AdvancedSettings";
import { PanelAnimationsPreview } from "./PanelAnimationsPreview";
import { TypographySection } from "./TypographySettings";
import { ThreadDetailsItemsRow } from "./ThreadDetailsItemsRow";

const ENVIRONMENT_IDENTIFICATION_LABELS: Record<EnvironmentIdentificationMode, string> = {
  artwork: "Artwork",
  "nightly-artwork": "Nightly artwork",
  "dev-artwork": "Dev artwork",
  pill: "Version pill",
  none: "None",
};

// The default "artwork" follows the running channel, so it is labeled as that channel's art,
// or as "None" on Latest. The other channel's art is offered as a fixed choice.
function environmentIdentificationOptions(
  stageVariant: SidebarStageBackdropVariant | null,
): ReadonlyArray<readonly [EnvironmentIdentificationMode, string]> {
  if (stageVariant === "dev") {
    return [
      ["artwork", "Dev artwork"],
      ["nightly-artwork", "Nightly artwork"],
      ["pill", "Version pill"],
      ["none", "None"],
    ];
  }
  if (stageVariant === "nightly") {
    return [
      ["artwork", "Nightly artwork"],
      ["dev-artwork", "Dev artwork"],
      ["pill", "Version pill"],
      ["none", "None"],
    ];
  }
  return [
    ["artwork", "None"],
    ["nightly-artwork", "Nightly artwork"],
    ["dev-artwork", "Dev artwork"],
  ];
}

export function AppearanceSettingsPanel() {
  const { locale, t } = useI18n();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const bubbleOptions = UserMessageBackground.literals.map((value) => ({
    value,
    label: t(`appearance.userMessageBackground.${value}`),
  }));
  const environmentStageLabel = useEnvironmentStageLabel();
  const environmentStageVariant = resolveSidebarStageBackdropVariant(environmentStageLabel);
  const environmentIdentificationOptionList =
    environmentIdentificationOptions(environmentStageVariant);
  const environmentIdentificationLabel =
    environmentIdentificationOptionList.find(
      ([value]) => value === settings.environmentIdentificationMode,
    )?.[1] ?? ENVIRONMENT_IDENTIFICATION_LABELS[settings.environmentIdentificationMode];
  const effectiveEnvironmentIdentificationMode = useEnvironmentIdentificationMode();
  const themeHidesEnvironmentArtwork =
    effectiveEnvironmentIdentificationMode === "pill" &&
    resolveSidebarStageBackdropVariant(
      environmentStageLabel,
      settings.environmentIdentificationMode,
    ) !== null;
  const environmentIdentificationDescription = themeHidesEnvironmentArtwork
    ? environmentStageVariant
      ? "Only built-in themes show artwork, so this theme shows the version pill."
      : "Only built-in themes show artwork."
    : environmentStageVariant
      ? "Choose how Dev and Nightly environments are identified."
      : "Show Dev or Nightly artwork in the sidebar header.";
  const glassOpacityRatio =
    (settings.glassOpacity - MIN_GLASS_OPACITY) / (MAX_GLASS_OPACITY - MIN_GLASS_OPACITY);
  const glassOpacitySliderStyle = {
    "--settings-slider-progress": `${glassOpacityRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - glassOpacityRatio}rem`,
  } as CSSProperties;
  const appearanceContrastRatio =
    (settings.appearanceContrast - MIN_APPEARANCE_CONTRAST) /
    (MAX_APPEARANCE_CONTRAST - MIN_APPEARANCE_CONTRAST);
  const appearanceContrastSliderStyle = {
    "--settings-slider-progress": `${appearanceContrastRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - appearanceContrastRatio}rem`,
  } as CSSProperties;
  const panelAnimationDurationRatio =
    (settings.panelAnimationDurationMs - MIN_PANEL_ANIMATION_DURATION_MS) /
    (MAX_PANEL_ANIMATION_DURATION_MS - MIN_PANEL_ANIMATION_DURATION_MS);
  const panelAnimationDurationSliderStyle = {
    "--settings-slider-progress": `${panelAnimationDurationRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - panelAnimationDurationRatio}rem`,
  } as CSSProperties;

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="interaction-style"
        icon={<MousePointerClickIcon />}
        title={searchableSetting("interaction-style", locale).title}
      >
        <div
          className="style-options"
          role="group"
          aria-label={searchableSetting("interaction-style", locale).title}
        >
          {(["classic", "sakuga"] as const).map((style) => {
            const active = settings.interactionStyle === style;
            const comic = style === "sakuga";
            const name = comic ? "Sakuga" : "Core";
            return (
              <button
                key={style}
                type="button"
                data-style-choice={style}
                aria-pressed={active}
                aria-label={name}
                onClick={() => {
                  if (!active) updateSettings({ interactionStyle: style });
                }}
              >
                <span className="style-sample" aria-hidden>
                  <span className="sample-orbit" />
                  <span className="sample-check">
                    <CheckIcon strokeWidth={2.8} />
                  </span>
                  <span className="sample-toggle">
                    <span />
                  </span>
                  <span className="sample-send">
                    <ArrowUpIcon strokeWidth={2.6} />
                  </span>
                  {comic && (
                    <svg className="sample-ink" viewBox="0 0 220 80" fill="none">
                      <path
                        d="M27 49 8 54l15-9M34 32 17 17l21 9M184 26l18-15-11 20M191 50l20 11-24-5"
                        fill="currentColor"
                      />
                      <path
                        d="m13 30 9 6m165-1 24-8m-175 32-8 7"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                      />
                      <path
                        d="m139 4 2 8 8 2-8 3-3 8-2-8-8-2 8-3ZM69 55l3 9 8 2-8 3-3 8-2-8-8-2 8-3Z"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        fill="var(--sk-star)"
                      />
                    </svg>
                  )}
                </span>
                <span className="style-choice-name">
                  <strong>{name}</strong>
                  <span className="style-choice-mark">
                    {active && <CheckIcon strokeWidth={3} />}
                  </span>
                </span>
                <span className="style-choice-hint">
                  {comic ? t("appearance.style.sakuga") : t("appearance.style.classic")}
                </span>
              </button>
            );
          })}
        </div>
        {settings.interactionStyle === "sakuga" && (
          <SettingsRow
            title={t("appearance.style.scope")}
            description={t("appearance.style.scopeHint")}
            control={
              <ToggleGroup
                variant="segmented"
                aria-label={t("appearance.style.scope")}
                value={[settings.sakugaWorkspace ? "workspace" : "controls"]}
                onValueChange={([next]) => {
                  if (next === "workspace" || next === "controls")
                    updateSettings({ sakugaWorkspace: next === "workspace" });
                }}
              >
                <Toggle value="controls">{t("appearance.style.controls")}</Toggle>
                <Toggle value="workspace">{t("appearance.style.full")}</Toggle>
              </ToggleGroup>
            }
          />
        )}
        <SettingsRow
          {...searchableSetting("motion-mode", locale)}
          description={t("appearance.motion.description")}
          control={
            <ToggleGroup
              variant="segmented"
              aria-label={searchableSetting("motion-mode", locale).title}
              value={[settings.motionMode]}
              onValueChange={([next]) => {
                if (next === "performance" || next === "power-saver")
                  updateSettings({ motionMode: next });
              }}
            >
              <Toggle value="performance" className="min-w-16">
                <ZapIcon aria-hidden />
                {t("appearance.motion.performance")}
              </Toggle>
              <Toggle value="power-saver" className="min-w-16">
                <LeafIcon aria-hidden />
                {t("appearance.motion.powerSaver")}
              </Toggle>
            </ToggleGroup>
          }
        />
      </SettingsSection>

      <SettingsSection
        icon={<PaletteIcon />}
        id="appearance"
        title={translateWebSource(locale, "Colors & themes")}
      >
        <div id={searchableSetting("theme").id}>
          <ThemeLibrary />
        </div>
        <SettingsRow
          {...searchableSetting("interface-accent-color", locale)}
          description={t("appearance.interfaceAccent.description")}
          control={
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-muted-foreground">
                {settings.interfaceAccentColor?.toUpperCase() ??
                  t("appearance.interfaceAccent.default")}
              </span>
              <ProviderAccentColorPicker
                layout="inline"
                displayName={translateWebSource(locale, "Interface")}
                value={settings.interfaceAccentColor ?? undefined}
                onCommit={(color) => updateSettings({ interfaceAccentColor: color || null })}
              />
            </div>
          }
        />
      </SettingsSection>

      <SettingsSection
        icon={<PanelsTopLeftIcon />}
        id="appearance-interface"
        title={translateWebSource(locale, "Interface")}
      >
        <SettingsRow
          {...searchableSetting("setting-appearance-contrast")}
          description={translateWebSource(
            locale,
            "Adjust the contrast of colors and borders across the interface.",
          )}
          resetAction={
            settings.appearanceContrast !== DEFAULT_UNIFIED_SETTINGS.appearanceContrast ? (
              <SettingResetButton
                label={translateWebSource(locale, "contrast")}
                onClick={() =>
                  updateSettings({
                    appearanceContrast: DEFAULT_UNIFIED_SETTINGS.appearanceContrast,
                  })
                }
              />
            ) : null
          }
          control={
            <div className="flex w-full items-center gap-3 sm:w-52">
              <output
                className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                htmlFor="appearance-contrast"
              >
                {settings.appearanceContrast}%
              </output>
              <input
                aria-label={translateWebSource(locale, "Contrast")}
                className="settings-slider min-w-0 flex-1"
                id="appearance-contrast"
                max={MAX_APPEARANCE_CONTRAST}
                min={MIN_APPEARANCE_CONTRAST}
                onChange={(event) => {
                  const appearanceContrast = Number(event.currentTarget.value);
                  if (
                    Number.isInteger(appearanceContrast) &&
                    appearanceContrast >= MIN_APPEARANCE_CONTRAST &&
                    appearanceContrast <= MAX_APPEARANCE_CONTRAST
                  ) {
                    updateSettings({ appearanceContrast });
                  }
                }}
                step={5}
                style={appearanceContrastSliderStyle}
                type="range"
                value={settings.appearanceContrast}
              />
            </div>
          }
        />

        <SettingsRow
          {...searchableSetting("user-message-background", locale)}
          description={t("appearance.userMessageBackground.description")}
          control={
            <Select
              items={bubbleOptions}
              value={settings.userMessageBackground}
              onValueChange={(userMessageBackground) => {
                if (userMessageBackground) updateSettings({ userMessageBackground });
              }}
            >
              <SelectTrigger aria-label={t("appearance.userMessageBackground.label")}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {bubbleOptions.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />

        <SettingsRow
          {...searchableSetting("setting-glass-opacity")}
          description={translateWebSource(
            locale,
            "Higher values make menus, dialogs, and the composer more solid.",
          )}
          resetAction={
            settings.glassOpacity !== DEFAULT_UNIFIED_SETTINGS.glassOpacity ? (
              <SettingResetButton
                label={translateWebSource(locale, "glass opacity")}
                onClick={() =>
                  updateSettings({ glassOpacity: DEFAULT_UNIFIED_SETTINGS.glassOpacity })
                }
              />
            ) : null
          }
          control={
            <div className="flex w-full items-center gap-3 sm:w-52">
              <output
                className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                htmlFor="glass-opacity"
              >
                {settings.glassOpacity}%
              </output>
              <input
                aria-label={translateWebSource(locale, "Glass opacity")}
                className="settings-slider min-w-0 flex-1"
                id="glass-opacity"
                max={MAX_GLASS_OPACITY}
                min={MIN_GLASS_OPACITY}
                onChange={(event) => {
                  const glassOpacity = Number(event.currentTarget.value);
                  if (
                    Number.isInteger(glassOpacity) &&
                    glassOpacity >= MIN_GLASS_OPACITY &&
                    glassOpacity <= MAX_GLASS_OPACITY
                  ) {
                    updateSettings({ glassOpacity });
                  }
                }}
                step={5}
                style={glassOpacitySliderStyle}
                type="range"
                value={settings.glassOpacity}
              />
            </div>
          }
        />

        <SettingsRow
          {...searchableSetting("chat-width")}
          description={translateWebSource(
            locale,
            "Set how wide messages and the composer can grow on large screens.",
          )}
          resetAction={
            settings.chatWidth !== DEFAULT_UNIFIED_SETTINGS.chatWidth ? (
              <SettingResetButton
                label={translateWebSource(locale, "chat width")}
                onClick={() => updateSettings({ chatWidth: DEFAULT_UNIFIED_SETTINGS.chatWidth })}
              />
            ) : null
          }
          control={
            <div className="w-full sm:w-40">
              <Select
                value={settings.chatWidth}
                onValueChange={(value) => {
                  if (value === "comfortable" || value === "wide" || value === "full")
                    updateSettings({ chatWidth: value });
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full min-w-0"
                  aria-label={translateWebSource(locale, "Chat width")}
                >
                  <SelectValue>{chatWidthLabel(locale, settings.chatWidth)}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="comfortable">
                    {translateWebSource(locale, "Comfortable (default)")}
                  </SelectItem>
                  <SelectItem value="wide">{chatWidthLabel(locale, "wide")}</SelectItem>
                  <SelectItem value="full">{chatWidthLabel(locale, "full")}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          }
        />
        <ThreadDetailsItemsRow />

        <SettingsRow
          {...searchableSetting("math-rendering")}
          description={translateWebSource(
            locale,
            "Typeset LaTeX math, such as $x^2$ or \\[x^2\\], in messages and Markdown previews. The composer keeps TeX source editable.",
          )}
          resetAction={
            settings.mathRenderingEnabled !== DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled ? (
              <SettingResetButton
                label={translateWebSource(locale, "math rendering")}
                onClick={() =>
                  updateSettings({
                    mathRenderingEnabled: DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.mathRenderingEnabled}
              onCheckedChange={(checked) =>
                updateSettings({ mathRenderingEnabled: Boolean(checked) })
              }
              aria-label={translateWebSource(locale, "Render math")}
            />
          }
        />
        <AdvancedSettings
          targetIds={[
            searchableSetting("panel-animations").id,
            searchableSetting("environment-identification").id,
            // Environment identification's search result lands on this section.
            "appearance-interface",
            searchableSetting("composer-context").id,
          ]}
        >
          <SettingsRow
            {...searchableSetting("panel-animations")}
            description={translateWebSource(locale, "Set how fast panels open and close.")}
            control={
              <div className="grid w-full grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 sm:w-auto sm:grid-cols-[7rem_13rem] sm:gap-4">
                <PanelAnimationsPreview durationMs={settings.panelAnimationDurationMs} />
                <div className="flex w-full items-center gap-3">
                  <output
                    className="min-w-16 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                    htmlFor="panel-animation-duration"
                  >
                    {settings.panelAnimationDurationMs} ms
                  </output>
                  <input
                    aria-label={translateWebSource(locale, "Panel animation duration")}
                    className="settings-slider min-w-0 flex-1"
                    id="panel-animation-duration"
                    max={MAX_PANEL_ANIMATION_DURATION_MS}
                    min={MIN_PANEL_ANIMATION_DURATION_MS}
                    onChange={(event) => {
                      const panelAnimationDurationMs = Number(event.currentTarget.value);
                      if (
                        Number.isInteger(panelAnimationDurationMs) &&
                        panelAnimationDurationMs >= MIN_PANEL_ANIMATION_DURATION_MS &&
                        panelAnimationDurationMs <= MAX_PANEL_ANIMATION_DURATION_MS
                      ) {
                        updateSettings({ panelAnimationDurationMs });
                      }
                    }}
                    step={25}
                    style={panelAnimationDurationSliderStyle}
                    type="range"
                    value={settings.panelAnimationDurationMs}
                  />
                </div>
              </div>
            }
            resetAction={
              settings.panelAnimationDurationMs !==
              DEFAULT_UNIFIED_SETTINGS.panelAnimationDurationMs ? (
                <SettingResetButton
                  label={translateWebSource(locale, "panel animations")}
                  onClick={() =>
                    updateSettings({
                      panelAnimationDurationMs: DEFAULT_UNIFIED_SETTINGS.panelAnimationDurationMs,
                    })
                  }
                />
              ) : null
            }
          />
          <SettingsRow
            {...searchableSetting("environment-identification")}
            description={translateWebSource(locale, environmentIdentificationDescription)}
            resetAction={
              settings.environmentIdentificationMode !== DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE ? (
                <SettingResetButton
                  label={translateWebSource(locale, "environment identification")}
                  onClick={() =>
                    updateSettings({
                      environmentIdentificationMode: DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.environmentIdentificationMode}
                onValueChange={(value) => {
                  const option = environmentIdentificationOptionList.find(
                    ([optionValue]) => optionValue === value,
                  );
                  if (option) updateSettings({ environmentIdentificationMode: option[0] });
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-40"
                  aria-label={translateWebSource(locale, "Environment identification")}
                >
                  <SelectValue>
                    {translateWebSource(locale, environmentIdentificationLabel)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {environmentIdentificationOptionList.map(([value, label]) => (
                    <SelectItem hideIndicator key={value} value={value}>
                      {translateWebSource(locale, label)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            {...searchableSetting("composer-context", locale)}
            description={translateWebSource(
              locale,
              "Keep branch and worktree controls below the composer after a thread starts.",
            )}
            resetAction={
              settings.persistComposerContextStrip !==
              DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip ? (
                <SettingResetButton
                  label={translateWebSource(locale, "composer context")}
                  onClick={() =>
                    updateSettings({
                      persistComposerContextStrip:
                        DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.persistComposerContextStrip}
                onCheckedChange={(checked) =>
                  updateSettings({ persistComposerContextStrip: Boolean(checked) })
                }
                aria-label={translateWebSource(
                  locale,
                  "Keep composer context visible in active threads",
                )}
              />
            }
          />
        </AdvancedSettings>
      </SettingsSection>

      <ChatDisplayPreferences />
      <SidebarPreferences />
      <TypographySection />
    </SettingsPageContainer>
  );
}
