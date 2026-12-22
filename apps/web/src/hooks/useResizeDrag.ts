import { type PointerEvent as ReactPointerEvent, useState } from "react";

export interface ResizeBounds {
  readonly min: number;
  readonly max: number;
}

interface ResizeSession {
  width: number;
  edge: "left" | "right";
  axis?: "x" | "y";
  /** Pointer widths are clamped to these before `resize` sees them. */
  bounds: ResizeBounds;
  resize: (width: number) => number;
  finish: (width: number, moved: boolean) => void;
  cleanup?: (committed: boolean) => void;
}

function clampToBounds(width: number, bounds: ResizeBounds): number {
  return Math.max(bounds.min, Math.min(bounds.max, width));
}

interface ActiveDrag<T extends HTMLElement> {
  session: ResizeSession;
  target: T;
  pointerId: number;
  startPosition: number;
  pendingPosition: number;
  width: number;
  moved: boolean;
  frame: number | null;
  listeners: AbortController;
}

function createResizeDrag<T extends HTMLElement>() {
  let drag: ActiveDrag<T> | null = null;

  const flush = () => {
    const active = drag;
    if (!active) return;
    const delta =
      (active.pendingPosition - active.startPosition) * (active.session.edge === "left" ? -1 : 1);
    if (Math.abs(delta) > 2) active.moved = true;
    active.width = active.session.resize(
      clampToBounds(active.session.width + delta, active.session.bounds),
    );
  };

  const finish = (commit: boolean) => {
    const active = drag;
    if (!active) return;
    if (active.frame !== null) cancelAnimationFrame(active.frame);
    active.listeners.abort();
    if (commit) flush();
    // Release can synchronously dispatch lostpointercapture.
    drag = null;
    try {
      if (active.target.hasPointerCapture(active.pointerId)) {
        active.target.releasePointerCapture(active.pointerId);
      }
    } catch {}
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
    active.session.cleanup?.(commit);
    if (commit) active.session.finish(active.width, active.moved);
  };

  const onPointer = (event: PointerEvent) => {
    const active = drag;
    if (!active || active.pointerId !== event.pointerId) return;
    if (event.cancelable) event.preventDefault();
    if (
      event.type === "pointercancel" ||
      (event.type === "pointermove" && event.pointerType === "mouse" && event.buttons === 0)
    ) {
      finish(true);
      return;
    }
    active.pendingPosition = active.session.axis === "y" ? event.clientY : event.clientX;
    if (event.type === "pointerup") {
      finish(true);
      return;
    }
    if (Math.abs(active.pendingPosition - active.startPosition) > 2) active.moved = true;
    if (active.frame !== null) return;
    active.frame = requestAnimationFrame(() => {
      active.frame = null;
      flush();
    });
  };

  return {
    ref: (node: T | null) => (node === null ? undefined : () => finish(false)),
    cancel: () => finish(false),
    refresh(bounds?: ResizeBounds) {
      if (!drag) return;
      if (bounds) drag.session.bounds = bounds;
      flush();
    },
    begin(
      event: ReactPointerEvent<T>,
      start: (event: ReactPointerEvent<T>) => ResizeSession | null,
    ) {
      if (event.button !== 0 || drag) return;
      const session = start(event);
      if (!session) return;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {}
      event.preventDefault();
      event.stopPropagation();
      // Capture can fail or be lost while the button is still down over another pane.
      const listeners = new AbortController();
      const options = { capture: true, signal: listeners.signal };
      window.addEventListener("pointermove", onPointer, options);
      window.addEventListener("pointerup", onPointer, options);
      window.addEventListener("pointercancel", onPointer, options);
      window.addEventListener("blur", () => finish(true), { signal: listeners.signal });
      drag = {
        session,
        target: event.currentTarget,
        pointerId: event.pointerId,
        startPosition: session.axis === "y" ? event.clientY : event.clientX,
        pendingPosition: session.axis === "y" ? event.clientY : event.clientX,
        width: session.width,
        moved: false,
        frame: null,
        listeners,
      };
      document.body.style.cursor = session.axis === "y" ? "row-resize" : "col-resize";
      document.body.style.userSelect = "none";
    },
  };
}

/**
 * A pointer drag that resizes along one edge. The session `start` returns owns
 * everything the drag needs, so options read at pointer-down hold for the whole
 * drag. Attach `ref` to the handle so unmounting it abandons the drag.
 */
export function useResizeDrag<T extends HTMLElement>(
  start: (event: ReactPointerEvent<T>) => ResizeSession | null,
) {
  // Created once: `ref` must keep its identity, or a re-render mid-drag would run its cleanup.
  const [drag] = useState(createResizeDrag<T>);
  const { begin, ...rest } = drag;
  return { ...rest, onPointerDown: (event: ReactPointerEvent<T>) => begin(event, start) };
}
