import { View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { sakuga } from "./coreAppearance";

export function CoreStar({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 26 26">
      <Path d="M13 1L16 10L25 13L16 16L13 25L10 16L1 13L10 10Z" fill={color} />
    </Svg>
  );
}

export function CoreMark({ color, size = 24 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill={color}
        d="M16 1H7a6 6 0 0 0-6 6v8h6V8a1 1 0 0 1 1-1h8zM8 23h9a6 6 0 0 0 6-6V9h-6v7a1 1 0 0 1-1 1H8z"
      />
    </Svg>
  );
}
export function CoreChatMark() {
  const { styled, colors, colorScheme } = useControlTheme();
  const ink = sakuga(colorScheme === "dark");
  if (!styled) return <CoreMark color={colors["--color-primary-text"]} size={35} />;
  return (
    <View style={{ padding: 7 }}>
      <View
        style={[
          { alignItems: "center", justifyContent: "center" },
          {
            width: 62,
            height: 62,
            backgroundColor: ink.soft,
            borderRadius: 20,
            transform: [{ rotate: "-7deg" }],
          },
        ]}
      >
        <CoreMark color={ink.ink} size={35} />
      </View>
      <View style={{ position: "absolute", right: -5, top: 0, transform: [{ rotate: "14deg" }] }}>
        <CoreStar color={ink.star} size={26} />
      </View>
    </View>
  );
}
