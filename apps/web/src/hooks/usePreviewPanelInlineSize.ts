import { useState } from "react";

import { type ResizableWidthHandlers, useResizableWidth } from "./useResizableWidth";
import { observeResize } from "../lib/observeResize";

interface PreviewPanelInlineSize {
  readonly width: number;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly setWidth: (width: number) => void;
  readonly handlers: ResizableWidthHandlers;
  /** Ref-callback body for the panel host: measures the row the panel shares. */
  readonly observeRow: (host: HTMLElement) => () => void;
}

const PREVIEW_PANEL_WIDTH_STORAGE_KEY = "t3code:preview-panel-width";
const PREVIEW_PANEL_MIN_WIDTH = 360;
const PREVIEW_PANEL_MAX_WIDTH_FRACTION = 0.7;
/** Below this, the sibling chat column's composer overflows. */
const SIBLING_COLUMN_MIN_WIDTH = 360;
const PREVIEW_PANEL_DEFAULT_WIDTH = 540;

export interface PreviewPanelWidthOptions {
  readonly minWidth?: number | undefined;
  readonly widthStorageKey?: string | undefined;
  readonly defaultWidth?: number | "half" | undefined;
  readonly container?: HTMLElement | null | undefined;
}

export function usePreviewPanelInlineSize(
  options: PreviewPanelWidthOptions = {},
): PreviewPanelInlineSize {
  const container = options.container;
  const balanced = options.defaultWidth === "half";
  const [halfWidth, setHalfWidth] = useState(PREVIEW_PANEL_DEFAULT_WIDTH);
  const [maxWidth, setMaxWidth] = useState(() =>
    getPreviewPanelMaxWidth(typeof window === "undefined" ? 1280 : window.innerWidth),
  );
  const { width, setWidth, handlers } = useResizableWidth({
    storageKey: options.widthStorageKey ?? PREVIEW_PANEL_WIDTH_STORAGE_KEY,
    defaultWidth:
      options.defaultWidth === "half"
        ? halfWidth
        : (options.defaultWidth ?? PREVIEW_PANEL_DEFAULT_WIDTH),
    minWidth: options.minWidth ?? PREVIEW_PANEL_MIN_WIDTH,
    maxWidth: Math.max(maxWidth, options.minWidth ?? PREVIEW_PANEL_MIN_WIDTH),
    edge: "left",
    previewWithGuide: true,
  });
  const observeRow = (host: HTMLElement) => {
    const row = container ?? host.parentElement;
    // Ref callbacks run before paint, so the width is clamped without an over-wide
    // flash on mount. A saved drag width still takes precedence over the default.
    const measure = () => {
      const available = row?.clientWidth;
      setMaxWidth(getPreviewPanelMaxWidth(window.innerWidth, available));
      if (balanced && available) setHalfWidth(Math.round(available / 2));
    };
    measure();
    let frame = 0;
    const onResize = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    window.addEventListener("resize", onResize);
    const stopObserving = row ? observeResize(row, measure) : undefined;
    return () => {
      window.removeEventListener("resize", onResize);
      if (frame !== 0) window.cancelAnimationFrame(frame);
      stopObserving?.();
    };
  };
  return {
    width,
    minWidth: options.minWidth ?? PREVIEW_PANEL_MIN_WIDTH,
    maxWidth: Math.max(maxWidth, options.minWidth ?? PREVIEW_PANEL_MIN_WIDTH),
    setWidth,
    handlers,
    observeRow,
  };
}

function getPreviewPanelMaxWidth(viewportWidth: number, containerWidth?: number): number {
  const fractionCap = Math.floor(viewportWidth * PREVIEW_PANEL_MAX_WIDTH_FRACTION);
  const containerCap =
    containerWidth === undefined ? Infinity : Math.floor(containerWidth) - SIBLING_COLUMN_MIN_WIDTH;
  // Keep max >= min; an inverted clamp would overwrite the saved width on drag end.
  return Math.max(PREVIEW_PANEL_MIN_WIDTH, Math.min(fractionCap, containerCap));
}
