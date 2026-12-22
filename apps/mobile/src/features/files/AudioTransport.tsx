import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { localizeMobileString } from "../../i18n/mobileStrings";
import { timestamp, type AudioTransportProps } from "./AudioTransport.types";

export function AudioTransport(props: AudioTransportProps) {
  return (
    <>
      <Text className="text-foreground-muted">
        {timestamp(props.currentTime)} / {timestamp(props.duration)}
      </Text>
      <View className="flex-row items-center gap-4">
        <Button
          label="−15s"
          tone="text"
          accessibilityLabel={localizeMobileString("Back 15 seconds")}
          disabled={!props.canSeek}
          onPress={() => props.seek(props.currentTime - 15)}
        />
        <Button
          label={props.playing ? "Pause" : props.loading ? "Loading…" : "Play"}
          tone="secondary"
          disabled={props.loading}
          onPress={props.toggle}
        />
        <Button
          label="+15s"
          tone="text"
          accessibilityLabel={localizeMobileString("Forward 15 seconds")}
          disabled={!props.canSeek}
          onPress={() => props.seek(props.currentTime + 15)}
        />
      </View>
    </>
  );
}
