import type { BrowserWindow } from "electron";
import type { captureMacWindowSnapshot } from "./MacSnapShot.ts";
export function bindCoreAppshot(
  window: BrowserWindow,
  capture: typeof captureMacWindowSnapshot,
): void;
