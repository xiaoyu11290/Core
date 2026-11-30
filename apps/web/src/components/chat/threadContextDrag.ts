import { useRouter } from "@tanstack/react-router";
import {
  useSidebarPendingFileDropStore,
  isSameSidebarThreadRef,
} from "../../sidebarPendingFileDropStore";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import {
  type DragEvent as ReactDragEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useSyncExternalStore,
} from "react";

import type { ThreadContextDropRef } from "./threadContextDrop.logic";

export const THREAD_CONTEXT_DROP_EVENT = "t3-thread-context-drop";

const THREAD_DRAG_TYPE = "application/x-core-thread";

export function setThreadContextDragData(
  transfer: DataTransfer,
  thread: { environmentId: EnvironmentId; id: ThreadId; title: string },
) {
  transfer.effectAllowed = "copyMove";
  transfer.setData(
    THREAD_DRAG_TYPE,
    JSON.stringify({
      environmentId: thread.environmentId,
      threadId: thread.id,
      title: thread.title,
    }),
  );
}

function readDraggedThread(transfer: DataTransfer): ThreadContextDropRef | null {
  try {
    const value = JSON.parse(transfer.getData(THREAD_DRAG_TYPE));
    if (
      typeof value?.threadId !== "string" ||
      !value.threadId ||
      typeof value.environmentId !== "string" ||
      !value.environmentId ||
      typeof value.title !== "string"
    )
      return null;
    return {
      environmentId: EnvironmentId.make(value.environmentId),
      threadId: ThreadId.make(value.threadId),
      title: value.title,
    };
  } catch {
    return null;
  }
}

export function useThreadReferenceRowDrop(destination: ScopedThreadRef | null) {
  const router = useRouter();
  if (!destination) return {};
  return {
    onDragOverCapture(event: ReactDragEvent) {
      if (
        !event.dataTransfer.types.includes(THREAD_DRAG_TYPE) ||
        event.dataTransfer.types.includes("application/x-core-project")
      )
        return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDropCapture(event: ReactDragEvent) {
      if (event.dataTransfer.types.includes("application/x-core-project")) return;
      const source = readDraggedThread(event.dataTransfer);
      if (!source || isSameSidebarThreadRef(source, destination)) return;
      event.preventDefault();
      event.stopPropagation();
      const store = useSidebarPendingFileDropStore.getState();
      const id = store.queuePendingFileDrop({
        threadRef: destination,
        files: [],
        references: [source],
      });
      const location = { to: "/$environmentId/$threadId" as const, params: destination };
      const target = router.buildLocation(location).pathname;
      if (router.state.location.pathname !== target) {
        void router.navigate(location).then(
          () => {
            if (router.state.location.pathname !== target) store.clearPendingFileDrop(id);
          },
          () => store.clearPendingFileDrop(id),
        );
      }
    },
  };
}

export function useThreadContextDrop(
  targetRef: RefObject<EventTarget | null>,
  environmentId: EnvironmentId,
  targetKey: string,
  onDrop: (refs: ReadonlyArray<ThreadContextDropRef>, isActive: () => boolean) => void,
) {
  const handleDrop = useEffectEvent(onDrop);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the target element to thread-context drop events and marks old drops inactive
  useEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    let active = true;
    const listener = (event: Event) =>
      handleDrop((event as CustomEvent<ReadonlyArray<ThreadContextDropRef>>).detail, () => active);
    const onDragOver = (event: Event) => {
      const transfer = (event as DragEvent).dataTransfer;
      if (!transfer?.types.includes(THREAD_DRAG_TYPE)) return;
      event.preventDefault();
      transfer.dropEffect = "copy";
    };
    const onNativeDrop = (event: Event) => {
      const transfer = (event as DragEvent).dataTransfer;
      if (!transfer?.types.includes(THREAD_DRAG_TYPE)) return;
      event.preventDefault();
      event.stopPropagation();
      const source = readDraggedThread(transfer);
      if (source) handleDrop([source], () => active);
    };
    target.addEventListener("dragover", onDragOver, true);
    target.addEventListener("drop", onNativeDrop, true);
    target.addEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    return () => {
      active = false;
      target.removeEventListener("dragover", onDragOver, true);
      target.removeEventListener("drop", onNativeDrop, true);
      target.removeEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new environment or target ends the previous listener, so isActive reports false to drops still in flight for it.
    environmentId,
    targetKey,
    targetRef,
  ]);
}

const DROP_TARGET_ATTRIBUTE = "data-thread-context-drop";
const DROP_OVER_ATTRIBUTE = "data-thread-context-over";

export interface ThreadContextDragGhost {
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly count: number;
}

let ghost: ThreadContextDragGhost | null = null;
const listeners = new Set<() => void>();

function setGhost(next: ThreadContextDragGhost | null) {
  if (ghost === next) return;
  ghost = next;
  for (const listener of listeners) listener();
}

export function useThreadContextDragGhost(): ThreadContextDragGhost | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => ghost,
    () => null,
  );
}

let overTarget: HTMLElement | null = null;

function findDropTarget(point: { x: number; y: number }): HTMLElement | null {
  return (
    document
      .elementFromPoint(point.x, point.y)
      ?.closest<HTMLElement>(`[${DROP_TARGET_ATTRIBUTE}]`) ?? null
  );
}

export function moveThreadContextDrag(
  point: { x: number; y: number },
  label: { title: string; count: number },
) {
  const target = findDropTarget(point);
  if (target !== overTarget) {
    overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
    target?.setAttribute(DROP_OVER_ATTRIBUTE, "true");
    overTarget = target;
  }
  setGhost({ x: point.x, y: point.y, ...label });
}

export function endThreadContextDrag() {
  overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
  overTarget = null;
  setGhost(null);
}

export function dropThreadContext(
  point: { x: number; y: number },
  threads: ReadonlyArray<ThreadContextDropRef>,
): boolean {
  const target = findDropTarget(point);
  if (!target || threads.length === 0) return false;
  target.dispatchEvent(new CustomEvent(THREAD_CONTEXT_DROP_EVENT, { detail: threads }));
  return true;
}

export function threadContextDropTargetProps() {
  return { [DROP_TARGET_ATTRIBUTE]: "true" } as const;
}
