import { Platform, Text, View } from "react-native";
import { useAtomSet } from "@effect/atom-react";
import { updateMobilePreferencesAtom } from "../../state/preferences";
import { corePhone } from "../core/corePhone";
import { Group, Glyph, Touch, ui, useCoreTheme } from "../core/CoreUI";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { AndroidNavigationAppearanceSection } from "./appearance/sections/AndroidNavigationAppearanceSection";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SettingsScreen } from "./components/SettingsScreen";
import { CodeAppearanceSection } from "./appearance/sections/CodeAppearanceSection";
import { TerminalAppearanceSection } from "./appearance/sections/TerminalAppearanceSection";
import { TextAppearanceSection } from "./appearance/sections/TextAppearanceSection";
import { ThemeAppearanceSection } from "./appearance/sections/ThemeAppearanceSection";
import { ToolCallsAppearanceSection } from "./appearance/sections/ToolCallsAppearanceSection";

function InteractionStyle() {
  const c = useCoreTheme();
  const save = useAtomSet(updateMobilePreferencesAtom);
  const { useSakugaStyle } = useAppearancePreferences();
  return (
    <View style={{ gap: 10 }}>
      <Text style={[ui.name, { color: c.text }]}>交互风格</Text>
      <Group style={{ ...ui.row, padding: 12 }}>
        {(["sakuga", "classic"] as const).map((style) => {
          const art = style === "sakuga";
          const selected = useSakugaStyle === art;
          const label = art ? "作画风" : "经典";
          return (
            <Touch
              key={style}
              label={label}
              selected={selected}
              onPress={() => save({ interactionStyle: style })}
              style={{ ...ui.grow, gap: 10 }}
            >
              <View
                style={{
                  ...ui.center,
                  borderRadius: 12,
                  height: 78,
                  backgroundColor: art ? c.ink.soft : c.fill,
                }}
              >
                <View
                  style={{
                    ...ui.row,
                    borderRadius: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderWidth: art ? 1.4 : 0.5,
                    backgroundColor: c.card,
                    borderColor: art ? c.ink.ink : c.line,
                    ...(art ? { boxShadow: "2px 3px 0px " + c.ink.violet } : {}),
                  }}
                >
                  <Glyph
                    name={art ? "paintbrush" : "bubble.left"}
                    color={art ? c.ink.violet : c.muted}
                    size={16}
                  />
                  <Text
                    style={{
                      color: art ? c.ink.ink : c.text,
                      fontWeight: "700",
                      fontStyle: art ? "italic" : "normal",
                    }}
                  >
                    Core
                  </Text>
                </View>
              </View>
              <View style={{ ...ui.row, justifyContent: "center", gap: 5 }}>
                <Glyph
                  name={selected ? "checkmark.circle.fill" : "circle"}
                  size={17}
                  color={selected ? c.action : c.subtle}
                />
                <Text style={[ui.body, { color: c.text }]}>{label}</Text>
              </View>
            </Touch>
          );
        })}
      </Group>
      <Text style={[ui.meta, { color: c.muted }]}>
        作画风沿用电脑版的标志与点缀色。外观设置只影响这台手机。
      </Text>
    </View>
  );
}

export function SettingsAppearanceRouteScreen() {
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title="Appearance">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        {corePhone ? <InteractionStyle /> : null}
        <ThemeAppearanceSection />
        {Platform.OS === "android" ? <AndroidNavigationAppearanceSection /> : null}
        <TextAppearanceSection />
        <TerminalAppearanceSection />
        <CodeAppearanceSection />
        <ToolCallsAppearanceSection />
      </ScrollView>
    </SettingsScreen>
  );
}
