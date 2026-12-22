import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import {
  companionAccessoryLayout,
  companionCharacters,
  companionCharacterRows,
  companionEfforts,
  companionEmblems,
  companionFrames,
  companionPoseCount,
  type resolveCompanionIdentity,
  type CompanionEffort,
  type CompanionAtlas,
  type CompanionFrame,
} from "@t3tools/client-runtime/composer-companions";

const atlases: Record<CompanionAtlas, number> = {
  mimo: require("../../../../../packages/client-runtime/assets/companions/mimo.png"),
  "mimo-pro": require("../../../../../packages/client-runtime/assets/companions/mimo-pro.png"),
  "mimo-flash": require("../../../../../packages/client-runtime/assets/companions/mimo-flash.png"),
  "mimo-ultraspeed": require("../../../../../packages/client-runtime/assets/companions/mimo-ultraspeed.png"),
  claude: require("../../../../../packages/client-runtime/assets/companions/claude.png"),
  deepseek: require("../../../../../packages/client-runtime/assets/companions/deepseek.png"),
  kimi: require("../../../../../packages/client-runtime/assets/companions/kimi.png"),
  qwen: require("../../../../../packages/client-runtime/assets/companions/qwen.png"),
  glm: require("../../../../../packages/client-runtime/assets/companions/glm.png"),
  gemini: require("../../../../../packages/client-runtime/assets/companions/gemini.png"),
  grok: require("../../../../../packages/client-runtime/assets/companions/grok.png"),
  meta: require("../../../../../packages/client-runtime/assets/companions/meta.png"),
  seed: require("../../../../../packages/client-runtime/assets/companions/seed.png"),
  github: require("../../../../../packages/client-runtime/assets/companions/github.png"),
  hunyuan: require("../../../../../packages/client-runtime/assets/companions/hunyuan.png"),
  opencode: require("../../../../../packages/client-runtime/assets/companions/opencode.png"),
  gpt: require("../../../../../packages/client-runtime/assets/companions/gpt.png"),
  "gpt-sol": require("../../../../../packages/client-runtime/assets/companions/gpt-sol.png"),
  "gpt-luna": require("../../../../../packages/client-runtime/assets/companions/gpt-luna.png"),
  "gpt-astra": require("../../../../../packages/client-runtime/assets/companions/gpt-astra.png"),
  "gpt-terra": require("../../../../../packages/client-runtime/assets/companions/gpt-terra.png"),
  "gemini-neon": require("../../../../../packages/client-runtime/assets/companions/gemini-neon.png"),
  "gemini-argon": require("../../../../../packages/client-runtime/assets/companions/gemini-argon.png"),
  "gemini-hydrogen": require("../../../../../packages/client-runtime/assets/companions/gemini-hydrogen.png"),
  "gemini-flash": require("../../../../../packages/client-runtime/assets/companions/gemini-flash.png"),
  "gemini-g1": require("../../../../../packages/client-runtime/assets/companions/gemini-g1.png"),
  "gemini-pro": require("../../../../../packages/client-runtime/assets/companions/gemini-pro.png"),
  "gemini-ultra": require("../../../../../packages/client-runtime/assets/companions/gemini-ultra.png"),
  "claude-haiku": require("../../../../../packages/client-runtime/assets/companions/claude-haiku.png"),
  "claude-sonnet": require("../../../../../packages/client-runtime/assets/companions/claude-sonnet.png"),
  "claude-opus": require("../../../../../packages/client-runtime/assets/companions/claude-opus.png"),
  "claude-fable": require("../../../../../packages/client-runtime/assets/companions/claude-fable.png"),
  "claude-mythos": require("../../../../../packages/client-runtime/assets/companions/claude-mythos.png"),
  "deepseek-flash": require("../../../../../packages/client-runtime/assets/companions/deepseek-flash.png"),
  "deepseek-pro": require("../../../../../packages/client-runtime/assets/companions/deepseek-pro.png"),
  "qwen-max": require("../../../../../packages/client-runtime/assets/companions/qwen-max.png"),
  "kimi-code": require("../../../../../packages/client-runtime/assets/companions/kimi-code.png"),
  "kimi-thinking": require("../../../../../packages/client-runtime/assets/companions/kimi-thinking.png"),
  "glm-turbo": require("../../../../../packages/client-runtime/assets/companions/glm-turbo.png"),
  "glm-flash": require("../../../../../packages/client-runtime/assets/companions/glm-flash.png"),
  "grok-build": require("../../../../../packages/client-runtime/assets/companions/grok-build.png"),
  "grok-multi": require("../../../../../packages/client-runtime/assets/companions/grok-multi.png"),
  "meta-spark": require("../../../../../packages/client-runtime/assets/companions/meta-spark.png"),
  "meta-scout": require("../../../../../packages/client-runtime/assets/companions/meta-scout.png"),
  "hunyuan-hy": require("../../../../../packages/client-runtime/assets/companions/hunyuan-hy.png"),
  "seed-character": require("../../../../../packages/client-runtime/assets/companions/seed-character.png"),
  "github-copilot": require("../../../../../packages/client-runtime/assets/companions/github-copilot.png"),
  "opencode-pickle": require("../../../../../packages/client-runtime/assets/companions/opencode-pickle.png"),
};
const emblems: number = require("../../../../../packages/client-runtime/assets/companions/emblems.png");
const characters: number = require("../../../../../packages/client-runtime/assets/companions/characters.png");
const emblemKeys = Object.keys(companionEmblems);
type Identity = NonNullable<ReturnType<typeof resolveCompanionIdentity>>;

export function NativeCompanionArt({
  identity,
  effort,
  frame,
  size,
}: {
  identity: Identity;
  effort: CompanionEffort;
  frame: CompanionFrame;
  size: number;
}) {
  const layout = companionAccessoryLayout(size, effort, identity.emblem);
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(1);
  const [current, setCurrent] = useState(effort);
  const [change, setChange] = useState<{ from: CompanionEffort; rising: boolean } | null>(null);
  if (current !== effort) {
    setCurrent(effort);
    setChange(
      reducedMotion
        ? null
        : {
            from: current,
            rising: companionEfforts.indexOf(effort) > companionEfforts.indexOf(current),
          },
    );
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the two accessory layers with a finite native animation.
  useEffect(() => {
    if (!change) return;
    const duration = change.rising ? 560 : 220;
    progress.set(0);
    progress.set(withTiming(1, { duration, reduceMotion: ReduceMotion.System }));
    const timer = setTimeout(() => setChange(null), duration);
    return () => clearTimeout(timer);
  }, [change, progress]);
  const incoming = useAnimatedStyle(() => {
    if (!change) return { opacity: 1, transform: [{ scale: 1 }] };
    const t = progress.value;
    return {
      opacity: change.rising ? Math.min(1, Math.max(0, (t - 0.3) * 5)) : t,
      transform: [{ scale: change.rising ? 1 + 0.18 * Math.sin(t * Math.PI) : 0.9 + 0.1 * t }],
    };
  });
  const outgoing = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - progress.value * 2.6),
    transform: [{ scale: 1 - progress.value * 0.3 }],
  }));
  const flash = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - Math.abs(progress.value - 0.38) * 4),
    transform: [{ translateY: 3 - progress.value * 13 }, { scale: 0.42 + progress.value * 0.85 }],
  }));
  const accessory = (tier: CompanionEffort) => (
    <View
      className="overflow-hidden"
      style={{ width: layout.width, height: size, left: layout.left }}
    >
      <Image
        source={atlases[identity.atlas]}
        contentFit="fill"
        style={{
          position: "absolute",
          width: layout.width * companionEfforts.length,
          height: size,
          left: -companionEfforts.indexOf(tier) * layout.width,
        }}
        accessible={false}
      />
    </View>
  );
  return (
    <View pointerEvents="none" style={{ width: size, height: size }}>
      {change ? (
        <Animated.View className="absolute inset-0" style={outgoing}>
          {accessory(change.from)}
        </Animated.View>
      ) : null}
      <Animated.View style={incoming}>{accessory(effort)}</Animated.View>
      {change?.rising ? (
        <Animated.View className="absolute inset-0" style={flash}>
          {accessory(effort)}
        </Animated.View>
      ) : null}
      {layout.pin && identity.emblem ? (
        <View
          className="absolute overflow-hidden"
          style={{
            width: layout.pin.size,
            height: layout.pin.size,
            left: layout.pin.left,
            top: layout.pin.top,
          }}
        >
          <Image
            source={emblems}
            contentFit="fill"
            accessible={false}
            style={{
              width: emblemKeys.length * layout.pin.size,
              height: layout.pin.size,
              position: "absolute",
              left: -emblemKeys.indexOf(identity.emblem) * layout.pin.size,
            }}
          />
        </View>
      ) : null}
      <View className="absolute inset-0 overflow-hidden">
        <Image
          source={characters}
          contentFit="fill"
          accessible={false}
          style={{
            position: "absolute",
            width: size * companionPoseCount,
            height: size * companionCharacterRows,
            left: -companionFrames[frame] * size,
            top: -companionCharacters[identity.family].row * size,
          }}
        />
      </View>
    </View>
  );
}
