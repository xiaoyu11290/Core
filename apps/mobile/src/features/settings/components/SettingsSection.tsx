import { createContext, use, type ComponentProps } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListSection } from "../../../components/ui/ListSection";

/**
 * Set while the Settings list is a split view's sidebar, naming the page open beside it. Like the
 * system Settings app, the sidebar lists plain rows and highlights that page instead of cards.
 */
export const SettingsSidebarContext = createContext<{ readonly selected: string | null } | null>(
  null,
);

const coreCard =
  process.env.EXPO_PUBLIC_CORE_MOBILE === "1"
    ? {
        borderWidth: 0.5,
        borderColor: "rgba(127,127,127,0.2)",
        boxShadow: "0px 2px 8px rgba(0,0,0,0.035)",
      }
    : undefined;

export function SettingsSection(props: ComponentProps<typeof ListSection>) {
  if (!use(SettingsSidebarContext))
    return <ListSection {...props} {...(coreCard ? { cardStyle: coreCard } : {})} />;
  return (
    <View className="gap-1">
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3 px-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            {props.titleIcon}
            <Text
              localize={props.localizeTitle}
              textRole="footnote"
              className="shrink font-t3-medium text-foreground-muted"
            >
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View>{props.children}</View>
      {props.footer ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
