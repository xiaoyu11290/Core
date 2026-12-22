import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";

export function useControlTheme() {
  const {
    useSakugaStyle,
    themeId,
    themeAppearance,
    themeVariables,
    systemColorsActive,
    appearance,
  } = useAppearancePreferences();
  return {
    styled: useSakugaStyle,
    themeId,
    colorScheme: themeAppearance,
    colors: themeVariables,
    systemColorsActive,
    fontSize: appearance.baseFontSize,
  };
}
