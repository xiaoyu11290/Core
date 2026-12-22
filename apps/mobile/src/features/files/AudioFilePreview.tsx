import { AudioTransport } from "./AudioTransport";
import { Button } from "../../components/ui/Button";
import { useAudioPlayerStatus } from "expo-audio";
import { useEffect, useMemo, useState } from "react";
import { AppState, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { useFullscreenVideoOpen, useMediaAudioSessionHold } from "../../lib/videoAudioSession";
import { createAudioPlaybackSession } from "../../lib/audioSession";
import { usePlaybackAudioPlayer } from "../voice-input/usePlaybackAudioPlayer";

export function AudioFilePreview(props: { name?: string; uri: string; onRetry: () => void }) {
  const player = usePlaybackAudioPlayer(props.uri);
  const status = useAudioPlayerStatus(player);
  const [playbackRequested, setPlaybackRequested] = useState(false);
  const playback = useMemo(
    () => createAudioPlaybackSession(player, false, setPlaybackRequested),
    [player],
  );
  const [seekError, setSeekError] = useState(false);
  // Video teardown deactivates the shared iOS session, which would stop this player.
  useMediaAudioSessionHold(status.playing);
  const fullscreenVideoOpen = useFullscreenVideoOpen();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared audio session in step with the native player status and fullscreen video
  useEffect(() => {
    if (fullscreenVideoOpen || status.didJustFinish || status.error) playback.pause();
    else playback.playingChanged(status.playing);
  }, [fullscreenVideoOpen, status.didJustFinish, status.error, status.playing, playback]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState to pause playback in the background, and pauses on cleanup
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") playback.pause();
    });
    return () => {
      subscription.remove();
      playback.pause();
    };
  }, [playback]);
  const duration = Number.isFinite(status.duration) ? Math.max(0, status.duration) : 0;
  const currentTime = Number.isFinite(status.currentTime) ? Math.max(0, status.currentTime) : 0;
  const seek = (seconds: number) => {
    setSeekError(false);
    void player.seekTo(Math.min(duration, Math.max(0, seconds))).catch(() => setSeekError(true));
  };
  return (
    <View className="flex-1 items-center justify-center gap-5 p-6">
      <AudioTransport
        name={props.name}
        currentTime={currentTime}
        duration={duration}
        playing={playbackRequested || status.playing}
        canSeek={status.isLoaded && duration > 0}
        loading={!status.isLoaded && !playbackRequested}
        seek={seek}
        toggle={() => {
          if (status.playing || playback.requested) {
            playback.pause();
            return;
          }
          setSeekError(false);
          void playback
            .play(
              status.didJustFinish || (duration > 0 && currentTime >= duration)
                ? () => player.seekTo(0)
                : undefined,
            )
            .catch(() => setSeekError(true));
        }}
      />
      {status.error || seekError ? (
        <View className="items-center gap-3">
          <Text className="text-center text-foreground">
            This audio could not be played. Try again or save it to open in another app.
          </Text>
          <View className="items-center">
            <Button label="Try again" tone="secondary" onPress={props.onRetry} />
          </View>
        </View>
      ) : null}
    </View>
  );
}
