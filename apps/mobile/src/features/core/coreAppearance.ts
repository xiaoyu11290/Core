import { themeColorWithAlpha, type MobileThemeVariables } from "../../lib/mobileTheme";

export const sakuga = (dark: boolean) => ({
  ink: dark ? "#edeaff" : "#201b50",
  paper: dark ? "#252043" : "#ffffff",
  soft: dark ? "#36305a" : "#eeecff",
  violet: dark ? "#7462c3" : "#b4acf9",
  star: "#ffd86b",
});

export function coreMobileTheme(
  base: MobileThemeVariables,
  dark: boolean,
  defaultTheme: boolean,
  styled: boolean,
): MobileThemeVariables {
  const action = dark ? "#f7f7f7" : "#161616";
  const inverse = dark ? "#151515" : "#ffffff";
  const surface = dark ? "#202020" : "#ffffff";
  const muted = dark ? "#b5b5b5" : "#696969";
  const soft = dark ? "#303030" : "#f3f3f3";
  const line = themeColorWithAlpha(action, dark ? 0.17 : 0.1);
  const controls = {
    ...base,
    "--color-primary": action,
    "--color-primary-foreground": inverse,
    "--color-primary-text": action,
    "--color-primary-shadow": "#000000",
    "--color-prominent-action": action,
    "--color-prominent-action-foreground": inverse,
    "--color-focus": action,
    "--color-switch-active-track": action,
    "--color-switch-active-thumb": inverse,
    "--color-secondary": soft,
    "--color-secondary-foreground": action,
    "--color-secondary-border": line,
    "--color-composer-border": line,
  };
  if (!defaultTheme) return controls;
  return {
    ...controls,
    "--color-screen": dark ? "#171717" : surface,
    "--color-foreground": action,
    "--color-foreground-secondary": muted,
    "--color-foreground-muted": muted,
    "--color-icon": action,
    "--color-icon-muted": muted,
    "--color-icon-subtle": muted,
    "--color-header-foreground": action,
    "--color-card": surface,
    "--color-grouped-card": surface,
    "--color-card-alt": soft,
    "--color-sheet-solid": dark ? "#151515" : "#f7f7f7",
    "--color-sheet": dark ? "#151515" : "#f7f7f7",
    "--color-thread-selected": soft,
    "--color-thread-selected-foreground": action,
    "--color-user-bubble": soft,
    "--color-user-bubble-foreground": action,
    "--color-user-bubble-foreground-muted": themeColorWithAlpha(action, 0.8),
    "--color-user-bubble-skill-foreground": action,
    "--color-md-link": styled ? (dark ? "#d1caff" : "#564997") : base["--color-md-link"],
    "--color-md-user-code-text": action,
    "--color-md-user-fence-text": action,
    "--color-composer-surface": dark ? "#282828" : surface,
    "--color-border": line,
  };
}
