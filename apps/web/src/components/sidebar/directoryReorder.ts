import {
  useRef,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

type Edge = "before" | "after";
type Row = { node: HTMLElement; key: string; y: number; height: number; split: number };
const settleId = "directory-settle";

function cancelSettle(node: HTMLElement, subtree = false) {
  for (const effect of node.getAnimations({ subtree })) if (effect.id === settleId) effect.cancel();
}

// Keep a moving row at its visual position while React commits the new order.
function settle(container: HTMLElement, nodes: Iterable<HTMLElement>, reveal?: HTMLElement) {
  if (
    !container.closest('[data-panel-animations="true"]') ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const style = getComputedStyle(container);
  const duration = Math.min(210, parseFloat(style.getPropertyValue("--panel-animation-duration")));
  if (!(duration > 0)) return;
  const easing = style.getPropertyValue("--sidebar-ease").trim() || "ease-out";
  const top = container.getBoundingClientRect().top;
  const start = Array.from(nodes, (node) => ({ node, y: node.getBoundingClientRect().top - top }));
  for (const { node } of start) cancelSettle(node);
  requestAnimationFrame(() => {
    if (!container.isConnected || container.hasAttribute("data-reorder-list")) return;
    reveal?.querySelector(':scope > [data-slot="collapsible-panel"]')?.animate(
      [
        { clipPath: "inset(0 0 100%)", opacity: 0 },
        { clipPath: "inset(0)", opacity: 1 },
      ],
      { id: settleId, duration, easing },
    );
    const origin = container.getBoundingClientRect().top;
    const offsets = start.map(({ node, y }) => y + origin - node.getBoundingClientRect().top);
    start.forEach(({ node }, i) => {
      const dy = offsets[i]!;
      if (node.parentElement !== container || Math.abs(dy) < 0.5) return;
      node.animate(
        [
          { transform: `translateY(${dy}px)`, backgroundColor: "var(--sidebar)" },
          { transform: "none", backgroundColor: "var(--sidebar)" },
        ],
        {
          id: settleId,
          duration,
          easing,
        },
      );
    });
  });
}

function rowsFor(container: HTMLElement, target: EventTarget, project: boolean) {
  if (!(target instanceof Element)) return;
  const selector = project ? "[data-reorder-project]" : "[data-thread-item]";
  if (project && !target.closest("[data-project-heading]")) return;
  const source = target.closest<HTMLElement>(selector);
  if (!source || source.parentElement !== container) return;
  const top = container.getBoundingClientRect().top;
  const rows: Row[] = [];
  for (const node of container.querySelectorAll<HTMLElement>(":scope > " + selector)) {
    if (node.dataset.orderGroup !== source.dataset.orderGroup) continue;
    const key = project ? node.dataset.reorderProject : node.dataset.threadItem;
    if (!key) continue;
    const rect = node.getBoundingClientRect();
    const heading = project
      ? node.querySelector(":scope > [data-project-heading]")?.getBoundingClientRect()
      : undefined;
    const handle = heading ?? rect;
    rows.push({
      node,
      key,
      y: rect.top - top,
      height: rect.height,
      split: handle.top - top + handle.height / 2,
    });
  }
  const index = rows.findIndex((row) => row.node === source);
  if (index >= 0 && rows.length > 1) return { index, rows, selector };
}

// Read the resting layout once. Crossing a moving row must not change the drop target.
function begin(
  container: HTMLElement,
  { rows, index, selector }: NonNullable<ReturnType<typeof rowsFor>>,
) {
  const from = rows[index]!;
  let landing = index;
  const shifted = new Set<HTMLElement>();
  const preview = (slot = index) => {
    if (landing === slot) return;
    landing = slot;
    const offsets = new Map<HTMLElement, number>();
    if (slot < index) {
      for (const row of rows.slice(slot, index)) offsets.set(row.node, from.height);
      offsets.set(from.node, rows[slot]!.y - from.y);
    } else if (slot > index + 1) {
      for (const row of rows.slice(index + 1, slot)) offsets.set(row.node, -from.height);
      const last = rows[slot - 1]!;
      offsets.set(from.node, last.y + last.height - from.y - from.height);
    }
    for (const node of shifted) if (!offsets.has(node)) node.style.removeProperty("--reorder-y");
    shifted.clear();
    for (const [node, offset] of offsets) {
      node.style.setProperty("--reorder-y", String(offset) + "px");
      shifted.add(node);
    }
  };
  from.node.setAttribute("data-reordering", "");
  container.setAttribute("data-reorder-list", "");
  const group = from.node.dataset.orderGroup;
  const threads = () => from.node.querySelectorAll("[data-thread-item]").length;
  const count = threads();
  // The expanded children fold away; keep the scroll range and hit-test the compact list.
  const folded = from.height - from.node.getBoundingClientRect().height;
  const trailingGroup = rows
    .at(-1)!
    .node.nextElementSibling?.hasAttribute("data-project-chat-directory");
  if (folded > 0) {
    const animate =
      container.closest('[data-panel-animations="true"]') &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches;
    from.height -= folded;
    for (const row of rows.slice(index + 1)) {
      row.y -= folded;
      row.split -= folded;
      if (animate)
        row.node.animate([{ transform: `translateY(${folded}px)` }, { transform: "none" }], {
          id: settleId,
          duration: 170,
          easing: "cubic-bezier(.2,.8,.2,1)",
        });
    }
    container.style.setProperty("--reorder-space", folded + "px");
  }
  const move = (clientY: number, dropping: boolean, event?: DragEvent<HTMLElement>) => {
    const y = clientY - container.getBoundingClientRect().top;
    // Folding a folder leaves a gap below the last row. Keep both ends reachable
    // without treating the next group or the scratch directory as a drop target.
    const last = rows.at(-1)!;
    const end = last.y + last.height;
    if (
      y < rows[0]!.y - (group === "regular" ? 0 : 12) ||
      y > end + (trailingGroup ? 0 : folded + 12)
    ) {
      preview();
      return;
    }
    const to = y >= end ? rows.length - 1 : rows.findIndex((item) => y < item.y + item.height);
    const row = rows[to];
    if (!row || row === from) {
      preview();
      return;
    }
    if (event) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }
    // At the centre of a neighbouring heading, push it out of the way in either direction.
    const edge = y < row.split + (to < index ? 2 : -2) ? "before" : "after";
    const slot = to + Number(edge === "after");
    if (slot === index || slot === index + 1) {
      preview();
      return;
    }
    if (dropping) {
      const current = [...container.querySelectorAll<HTMLElement>(":scope > " + selector)].filter(
        (node) => node.dataset.orderGroup === group,
      );
      if (
        current.length !== rows.length ||
        threads() !== count ||
        rows.some(({ node }, i) => current[i] !== node)
      )
        return;
    }
    preview(slot);
    return { source: from.key, target: row.key, edge } as const;
  };
  const events = new AbortController();
  const finish = () => {
    events.abort();
    if (folded > 0) {
      for (const row of rows.slice(index)) shifted.add(row.node);
      container.style.removeProperty("--reorder-space");
    }
    if (shifted.size) settle(container, shifted, folded > 0 ? from.node : undefined);
    preview();
    container.removeAttribute("data-reorder-list");
    from.node.removeAttribute("data-reordering");
  };
  return { move, finish, leave: () => preview(), signal: events.signal };
}

export function useDirectoryReorder(
  kind: "project" | "conversation",
  commit: (from: string, to: string, edge: Edge) => void,
) {
  const drag = useRef<ReturnType<typeof begin> | undefined>(undefined);
  const end = () => {
    drag.current?.finish();
    drag.current = undefined;
  };
  function startPointer(event: ReactPointerEvent<HTMLElement>) {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      !(event.target instanceof Element)
    )
      return;
    const project = kind === "project";
    const row = event.target.closest<HTMLElement>("[data-sidebar-row]");
    if (
      !row ||
      (project
        ? !row.closest("[data-reorder-project] > [data-project-heading]")
        : !row.draggable || event.target.closest("button, a, input, textarea"))
    )
      return;
    const grip = project && event.target.closest('[data-slot="project-monogram"]');
    if (!grip && event.pointerType !== "mouse") return;
    const container = event.currentTarget;
    const { pointerId, clientY } = event;
    if (grip) event.preventDefault();
    end();
    const listeners = new AbortController();
    const { signal } = listeners;
    let session: ReturnType<typeof begin> | undefined;
    const cancel = () => {
      listeners.abort();
      session?.finish();
    };
    window.addEventListener("blur", cancel, { signal });
    // A native drop owns the gesture. A new press invalidates an unreleased pointer.
    window.addEventListener("drop", cancel, { capture: true, signal });
    window.addEventListener("pointerdown", cancel, { capture: true, signal });
    window.addEventListener(
      "pointercancel",
      (e) => {
        if (e.pointerId === pointerId) cancel();
      },
      { signal },
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") cancel();
      },
      { signal },
    );
    const position = (e: PointerEvent, dropping: boolean) => {
      if (!container.isConnected) return;
      const rect = container.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right) {
        session?.leave();
        return;
      }
      // A fast drag may have no pointermove between press and release.
      if (!session) {
        if (Math.abs(e.clientY - clientY) < 4) return;
        cancelSettle(container, true);
        const list = rowsFor(container, row, project);
        if (!list) return;
        session = begin(container, list);
      }
      return session.move(e.clientY, dropping);
    };
    if (grip) {
      window.addEventListener(
        "pointermove",
        (e) => {
          if (e.pointerId !== pointerId) return;
          if (e.buttons & 1) position(e, false);
        },
        { signal },
      );
    }
    window.addEventListener(
      "pointerup",
      (e) => {
        if (e.pointerId !== pointerId) return;
        const placement = drag.current ? undefined : position(e, true);
        cancel();
        if (placement) commit(placement.source, placement.target, placement.edge);
      },
      { signal },
    );
  }
  return {
    onPointerDownCapture: startPointer,
    onDragStart(event: DragEvent<HTMLElement>) {
      end();
      cancelSettle(event.currentTarget, true);
      const list = rowsFor(event.currentTarget, event.target, kind === "project");
      if (!list) return;
      const session = begin(event.currentTarget, list);
      drag.current = session;
      const { signal } = session;
      window.addEventListener("blur", end, { signal });
      window.addEventListener("dragstart", end, { capture: true, signal });
      window.addEventListener("dragend", end, { capture: true, signal });
      window.addEventListener("drop", end, { signal });
      window.addEventListener(
        "keydown",
        (e) => {
          if (e.key === "Escape") end();
        },
        { signal },
      );
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      drag.current?.move(event.clientY, false, event);
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      const target = event.relatedTarget ?? document.elementFromPoint(event.clientX, event.clientY);
      if (!(target instanceof Node) || !event.currentTarget.contains(target)) drag.current?.leave();
    },
    onDrop(event: DragEvent<HTMLElement>) {
      const placement = drag.current?.move(event.clientY, true, event);
      end();
      if (placement) commit(placement.source, placement.target, placement.edge);
    },
    onKeyDownCapture(event: KeyboardEvent<HTMLElement>) {
      if (
        !event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        (event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
        !(event.target instanceof HTMLElement && event.target.matches("[data-sidebar-row]"))
      )
        return;
      const list = rowsFor(event.currentTarget, event.target, kind === "project");
      if (!list) return;
      event.preventDefault();
      event.stopPropagation();
      const up = event.key === "ArrowUp";
      const next = list.rows[list.index + (up ? -1 : 1)];
      if (!next) return;
      const focused = event.target;
      const source = list.rows[list.index]!;
      settle(event.currentTarget, [source.node, next.node]);
      commit(source.key, next.key, up ? "before" : "after");
      requestAnimationFrame(() => {
        if (
          !focused.isConnected ||
          (document.activeElement !== document.body && document.activeElement !== focused)
        )
          return;
        focused.focus({ preventScroll: true });
        focused.scrollIntoView({ block: "nearest" });
      });
    },
  };
}
