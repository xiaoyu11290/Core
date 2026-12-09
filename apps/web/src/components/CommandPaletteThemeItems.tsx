import { readWebI18n } from "~/i18n/readWebI18n";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { MonitorIcon, MoonIcon, PaletteIcon, SunIcon } from "lucide-react";

import { useTheme } from "../hooks/useTheme";
import { selectedThemeCardId } from "../themePalette";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";
import { selectableThemeCards, ThemePreviewCircle } from "./settings/ThemePreviewCircles";
import { stackedThreadToast, toastManager } from "./ui/toast";

const APPEARANCE_OPTIONS = [
  { mode: "system", label: "System", icon: MonitorIcon },
  { mode: "light", label: "Light", icon: SunIcon },
  { mode: "dark", label: "Dark", icon: MoonIcon },
] as const;

export function notifyThemeSaveFailure(): void {
  const { locale, t } = readWebI18n();
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: t("appearance.theme.toast.selectionFailed"),
      description: translateWebSource(locale, "Try again."),
    }),
  );
}

export function useCommandPaletteThemeItems() {
  const { locale: uiLocale, t } = useI18n();

  const { theme, themeHalves, resolvedTheme, appearanceMode, setAppearanceMode, setTheme } =
    useTheme();
  const themeCards = selectableThemeCards(uiLocale);

  const changeThemeItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:change-theme",
    searchTerms: ["change theme", "appearance", "colors", "palette"],
    title: translateWebSource(uiLocale, "Change theme"),
    icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <PaletteIcon className={ADDON_ICON_CLASS} />,
    shortcutCommand: "theme.select",
    groups: [
      {
        value: "themes",
        label: translateWebSource(uiLocale, "Change theme"),
        items: themeCards.map(({ id, label, previews }) => ({
          kind: "action",
          value: id === null ? "theme:standard" : `theme:palette:${id}`,
          title: label,
          description:
            previews.length === 1
              ? t(
                  previews[0]!.mode === "light"
                    ? "commandPalette.theme.lightMode"
                    : "commandPalette.theme.darkMode",
                )
              : undefined,
          searchTerms:
            id === null
              ? [label, "Forest", "森林", "theme", "appearance"]
              : [label, "theme", "appearance"],
          icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
          titleTrailingContent: (
            <span className="flex shrink-0 items-center gap-2">
              {selectedThemeCardId(theme, themeHalves, resolvedTheme) === id ? (
                <span className="text-xs text-muted-foreground">
                  {translateWebSource(uiLocale, "Current")}
                </span>
              ) : null}
              <span className="flex items-center gap-1" aria-hidden>
                {previews.map((preview) => (
                  <ThemePreviewCircle
                    key={preview.mode}
                    colors={preview.colors}
                    mode={preview.mode}
                    className="size-3 border-0"
                  />
                ))}
              </span>
            </span>
          ),
          run: async () => {
            const saved = setTheme(id ?? appearanceMode);
            if (!saved) notifyThemeSaveFailure();
          },
        })),
      },
    ],
  };

  const changeAppearanceItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:change-appearance",
    searchTerms: ["change appearance", "light", "dark", "system", "mode", "toggle"],
    title: translateWebSource(uiLocale, "Change appearance"),
    icon: <MonitorIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <MonitorIcon className={ADDON_ICON_CLASS} />,
    shortcutCommand: "appearance.cycle",
    groups: [
      {
        value: "appearance",
        label: translateWebSource(uiLocale, "Change appearance"),
        items: APPEARANCE_OPTIONS.map(({ mode, label, icon: Icon }) => ({
          kind: "action",
          value: `appearance:${mode}`,
          title: t(`appearance.mode.${mode}`),
          searchTerms: [label, "appearance", "mode"],
          icon: <Icon className={ITEM_ICON_CLASS} />,
          titleTrailingContent:
            appearanceMode === mode ? (
              <span className="text-xs text-muted-foreground">
                {translateWebSource(uiLocale, "Current")}
              </span>
            ) : undefined,
          run: async () => {
            if (!setAppearanceMode(mode)) notifyThemeSaveFailure();
          },
        })),
      },
    ],
  };

  return { changeThemeItem, changeAppearanceItem };
}
