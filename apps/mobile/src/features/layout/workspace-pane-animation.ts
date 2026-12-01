import { cubicBezier, Easing, ReduceMotion } from "react-native-reanimated";
import { MOBILE_MOTION } from "../../lib/designTokens";

const curve = [0.22, 0.8, 0.25, 1] as const;
export const WORKSPACE_PANE_EASING = cubicBezier(...curve);

/** Panes can open and close together; matching duration and easing prevents the center pane from wobbling. */
export const WORKSPACE_PANE_TIMING = {
  duration: MOBILE_MOTION.enter,
  easing: Easing.bezier(...curve),
  reduceMotion: ReduceMotion.System,
} as const;
