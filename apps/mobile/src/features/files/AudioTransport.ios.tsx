import { Slider } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  accessibilityValue,
  disabled,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { SymbolView, type SFSymbol } from "expo-symbols";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { NativeThemeHost } from "../../components/ui/NativeThemeHost";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { localizeMobileString } from "../../i18n/mobileStrings";
import { timestamp, type AudioTransportProps } from "./AudioTransport.types";

function TransportButton(props: {
  icon: SFSymbol;
  label: string;
  main?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useControlTheme();
  const ink = colors["--color-foreground"];
  const tintColor = props.main ? colors["--color-screen"] : ink;
  const side = props.main ? 64 : 48;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={localizeMobileString(props.label)}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => ({
        width: side,
        height: side,
        borderRadius: side / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.main ? ink : "transparent",
        opacity: props.disabled ? 0.45 : pressed ? 0.65 : 1,
      })}
    >
      {props.main && props.disabled ? (
        <ActivityIndicator color={tintColor} />
      ) : (
        <SymbolView name={props.icon} tintColor={tintColor} size={props.main ? 27 : 24} />
      )}
    </Pressable>
  );
}

export function AudioTransport(props: AudioTransportProps) {
  const { colors } = useControlTheme();
  const editing = useRef(false);
  const draft = useRef<number | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const time = position ?? Math.min(props.currentTime, props.duration);
  const ink = colors["--color-foreground"];
  return (
    <View className="w-full max-w-md items-center gap-5">
      <View className="size-24 items-center justify-center rounded-[28px] bg-secondary">
        <SymbolView name="waveform" size={45} tintColor={ink} />
      </View>
      {props.name ? (
        <Text
          localize={false}
          className="text-center font-t3-medium text-lg text-foreground"
          numberOfLines={2}
        >
          {props.name}
        </Text>
      ) : null}
      <View className="w-full">
        <NativeThemeHost style={{ height: 40, width: "100%" }}>
          <Slider
            min={0}
            max={props.duration || 1}
            value={time}
            modifiers={[
              tint(ink),
              disabled(!props.canSeek),
              accessibilityLabel(localizeMobileString("Playback position")),
              accessibilityValue(timestamp(time) + " / " + timestamp(props.duration)),
            ]}
            onEditingChanged={(active) => {
              editing.current = active;
              const next = draft.current;
              draft.current = null;
              if (!active) {
                setPosition(null);
                if (next !== null) props.seek(next);
              }
            }}
            onValueChange={(value) => {
              if (!props.canSeek) return;
              if (!editing.current) {
                props.seek(value);
                return;
              }
              draft.current = value;
              setPosition(value);
            }}
          />
        </NativeThemeHost>
        <View className="flex-row justify-between">
          <Text className="text-sm tabular-nums text-foreground-muted">{timestamp(time)}</Text>
          <Text className="text-sm tabular-nums text-foreground-muted">
            {timestamp(props.duration)}
          </Text>
        </View>
      </View>
      <View className="flex-row items-center gap-6">
        <TransportButton
          icon="gobackward.15"
          label="Back 15 seconds"
          disabled={!props.canSeek}
          onPress={() => props.seek(props.currentTime - 15)}
        />
        <TransportButton
          main
          icon={props.playing ? "pause.fill" : "play.fill"}
          label={props.playing ? "Pause" : props.loading ? "Loading…" : "Play"}
          disabled={props.loading}
          onPress={props.toggle}
        />
        <TransportButton
          icon="goforward.15"
          label="Forward 15 seconds"
          disabled={!props.canSeek}
          onPress={() => props.seek(props.currentTime + 15)}
        />
      </View>
    </View>
  );
}
