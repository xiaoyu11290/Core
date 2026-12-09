import { CheckIcon } from "lucide-react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { selectedThemeCardId } from "../../themePalette";
import { notifyThemeSaveFailure } from "../CommandPaletteThemeItems";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { selectableThemeCards } from "./ThemePreviewCircles";
import { ThemeWireframe } from "./ThemeWireframe";

export function ThemeLibrary() {
  const { t, locale } = useI18n();
  const { theme, themeHalves, appearanceMode, resolvedTheme, setTheme, setAppearanceMode } =
    useTheme();
  const activeId = selectedThemeCardId(theme, themeHalves, resolvedTheme);
  const coreModes = `${t("appearance.mode.light")} · ${locale === "zh-CN" ? "森林" : "Forest"} / ${t("appearance.mode.dark")} · Core`;

  return (
    <div className="@container/theme-palettes space-y-4 px-3 py-4 sm:px-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{t("appearance.mode.group")}</h3>
        <div className="w-36 max-w-full">
          <Select
            value={appearanceMode}
            onValueChange={(mode) => {
              if (
                (mode === "system" || mode === "light" || mode === "dark") &&
                !setAppearanceMode(mode)
              )
                notifyThemeSaveFailure();
            }}
          >
            <SelectTrigger size="sm" aria-label={t("appearance.mode.group")}>
              <SelectValue>{t(`appearance.mode.${appearanceMode}`)}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end">
              {(["system", "light", "dark"] as const).map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {t(`appearance.mode.${mode}`)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      </div>
      <div
        role="group"
        aria-label={t("appearance.themes")}
        className="grid grid-cols-2 @min-[24rem]/theme-palettes:grid-cols-3 gap-x-3 gap-y-2"
      >
        {selectableThemeCards(locale).map((card) => {
          const colors = card.previews.find((preview) => preview.mode === resolvedTheme)!.colors;
          const active = activeId === card.id;
          return (
            <button
              key={card.id ?? "default"}
              type="button"
              className="hover-feedback grid min-w-0 cursor-pointer content-start gap-1.5 rounded-lg p-1 text-center text-xs outline-none hover:bg-muted/65 focus-visible:bg-muted/65 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-label={t("appearance.theme.use", { theme: card.label })}
              aria-pressed={active}
              aria-description={card.id === null ? coreModes : undefined}
              onClick={() => {
                if (!setTheme(card.id ?? appearanceMode)) notifyThemeSaveFailure();
              }}
            >
              <span
                style={active ? { color: colors.messageAction } : undefined}
                className={cn("relative block rounded-lg", active && "ring-2 ring-current")}
              >
                <ThemeWireframe colors={colors} />
                {active && (
                  <span
                    className="absolute end-1.5 top-1.5 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground"
                    aria-hidden
                  >
                    <CheckIcon className="size-3" />
                  </span>
                )}
              </span>
              <span
                className={cn(
                  "wrap-anywhere text-balance",
                  active ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {card.label}
                {card.id === null && (
                  <span className="block text-2xs font-normal text-muted-foreground">
                    {coreModes}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
