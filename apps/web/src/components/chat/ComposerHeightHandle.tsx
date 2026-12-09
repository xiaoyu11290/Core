import { useRef } from "react";
import { translateWebSource } from "~/i18n/messages";
import { useI18n } from "~/i18n/WebI18nContext";
import { observeResize } from "~/lib/observeResize";

function editorHeight(handle: HTMLElement) {
  return handle.parentElement
    ?.querySelector<HTMLElement>('[data-testid="composer-editor"]')
    ?.getBoundingClientRect().height;
}

function heightBounds(handle: HTMLElement) {
  const maximum = Math.max(
    1,
    Math.floor((handle.ownerDocument.defaultView?.innerHeight ?? 800) * 0.42),
  );
  return { minimum: Math.min(40, maximum), maximum };
}

function setHeight(handle: HTMLElement, target: number) {
  const { minimum, maximum } = heightBounds(handle);
  const value = Math.round(Math.max(minimum, Math.min(maximum, target)));
  handle.parentElement?.style.setProperty("--composer-editor-height", value + "px");
}

function observeHeight(handle: HTMLDivElement | null) {
  const body = handle?.parentElement?.querySelector<HTMLElement>("[data-chat-composer-body]");
  const view = handle?.ownerDocument.defaultView;
  if (!handle || !body || !view) return;
  const reflectHeight = () => {
    const { minimum, maximum } = heightBounds(handle);
    handle.setAttribute("aria-valuemin", String(minimum));
    handle.setAttribute("aria-valuemax", String(maximum));
    handle.setAttribute("aria-valuenow", String(Math.round(editorHeight(handle) ?? minimum)));
  };
  reflectHeight();
  const stop = observeResize(body, reflectHeight);
  view.addEventListener("resize", reflectHeight);
  return () => {
    view.removeEventListener("resize", reflectHeight);
    stop();
  };
}

export function ComposerHeightHandle() {
  const { locale } = useI18n();
  const drag = useRef<{ id: number; y: number; height: number } | null>(null);
  return (
    <div
      ref={observeHeight}
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-keyshortcuts="ArrowUp ArrowDown Home End Enter"
      aria-label={translateWebSource(locale, "Adjust input height")}
      data-composer-height-handle
      className="group/resize absolute top-0 left-1/2 z-20 flex h-4 w-20 -translate-x-1/2 -translate-y-1/2 cursor-row-resize touch-none items-center justify-center rounded-full outline-none select-none"
      onPointerDown={(event) => {
        const handle = event.currentTarget;
        const height = editorHeight(handle);
        if (event.button !== 0 || drag.current || height === undefined) return;
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, y: event.clientY, height };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start?.id === event.pointerId) {
          setHeight(event.currentTarget, start.height + start.y - event.clientY);
        }
      }}
      onPointerUp={(event) => {
        const start = drag.current;
        if (start?.id !== event.pointerId) return;
        if (start.y !== event.clientY)
          setHeight(event.currentTarget, start.height + start.y - event.clientY);
        drag.current = null;
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onDoubleClick={(event) =>
        event.currentTarget.parentElement?.style.removeProperty("--composer-editor-height")
      }
      onKeyDown={(event) => {
        const handle = event.currentTarget;
        const height = editorHeight(handle);
        if (height === undefined) return;
        const { minimum, maximum } = heightBounds(handle);
        const step = event.shiftKey ? 48 : 16;
        switch (event.key) {
          case "ArrowUp":
            setHeight(handle, height + step);
            break;
          case "ArrowDown":
            setHeight(handle, height - step);
            break;
          case "Enter":
            handle.parentElement?.style.removeProperty("--composer-editor-height");
            break;
          case "Home":
            setHeight(handle, minimum);
            break;
          case "End":
            setHeight(handle, maximum);
            break;
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-16 rounded-full border border-(--chat-composer-outline) bg-(--chat-composer-glass-surface) transition-colors group-hover/resize:border-muted-foreground/60 group-focus-visible/resize:ring-2 group-focus-visible/resize:ring-inset group-focus-visible/resize:ring-ring group-active/resize:bg-muted"
      />
    </div>
  );
}
