import type { ComponentProps, ReactNode } from "react";
import { Platform, Pressable } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";
import { GestureDetector } from "react-native-gesture-handler";

import { cn } from "../../lib/cn";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { useHoverGesture } from "../../lib/useHoverGesture";

export function RowPressable({
  children,
  className,
  interactionClassName = "bg-row-hover",
  interactionOpacity = 1,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "children"> & {
  readonly children: ReactNode;
  readonly interactionClassName?: string;
  readonly interactionOpacity?: number;
}) {
  const reduceMotion = useReducedMotion();
  const { hovered, hoverGesture } = useHoverGesture(props.disabled ?? false);
  return (
    <GestureDetector gesture={hoverGesture}>
      <Pressable {...props} className={cn("relative overflow-hidden", className)}>
        {({ pressed }) => (
          <>
            <Animated.View
              pointerEvents="none"
              className={cn("absolute inset-0", interactionClassName)}
              style={{
                opacity:
                  !props.disabled &&
                  (hovered || (pressed && (Platform.OS !== "android" || !props.android_ripple)))
                    ? interactionOpacity
                    : 0,
                transitionProperty: "opacity",
                transitionDuration: reduceMotion || pressed ? 0 : MOBILE_MOTION.adjust,
              }}
            />
            {children}
          </>
        )}
      </Pressable>
    </GestureDetector>
  );
}
