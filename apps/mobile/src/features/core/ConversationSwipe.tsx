import { type ReactNode } from "react";
import { useNavigation } from "@react-navigation/native";
import { StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { shouldSwitchConversationPage } from "./coreWorkspaceModel";

export function ConversationSwipe({
  destination,
  enabled = true,
  onNavigate,
  children,
}: {
  destination: "chat" | "list";
  enabled?: boolean;
  onNavigate: () => void;
  children: ReactNode;
}) {
  const navigation = useNavigation();
  // oxlint-disable-next-line react/capitalized-calls -- Pan creates a native gesture recognizer.
  const gesture = Gesture.Pan()
    .enabled(enabled)
    .maxPointers(1)
    .activeOffsetX(destination === "list" ? 24 : -24)
    .failOffsetX(destination === "list" ? -14 : 14)
    .failOffsetY([-16, 16])
    .runOnJS(true)
    .onEnd(({ translationX, translationY, velocityX }, completed) => {
      if (
        completed &&
        navigation.isFocused() &&
        shouldSwitchConversationPage(destination, translationX, translationY, velocityX)
      ) {
        onNavigate();
      }
    });
  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.page} collapsable={false}>
        {children}
      </View>
    </GestureDetector>
  );
}
const styles = StyleSheet.create({ page: { flex: 1 } });
