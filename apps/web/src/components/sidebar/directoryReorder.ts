import { useRef, type DragEvent, type KeyboardEvent } from "react";

type Edge = "before" | "after";
type Row = { node: HTMLElement; key: string; y: number; height: number };
type Placement = { row: Row; edge: Edge };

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
    rows.push({ node, key, y: rect.top - top, height: rect.height });
  }
  const index = rows.findIndex((row) => row.node === source);
  if (index >= 0 && rows.length > 1) return { index, rows };
}

// Read the resting layout once. Crossing a moving row must not change the drop target.
function begin(container: HTMLElement, rows: Row[], index: number) {
  const from = rows[index]!;
  let placement: Placement | undefined;
  const shifted = new Set<HTMLElement>();
  const preview = (next?: Placement) => {
    if (next?.row === placement?.row && next?.edge === placement?.edge) return;
    placement = next;
    const offsets = new Map<HTMLElement, number>();
    if (next && next.row !== from) {
      const to = rows.indexOf(next.row);
      const slot = to + Number(next.edge === "after");
      if (slot < index) {
        for (const row of rows.slice(slot, index)) offsets.set(row.node, from.height);
        offsets.set(from.node, rows[slot]!.y - from.y);
      } else if (slot > index + 1) {
        for (const row of rows.slice(index + 1, slot)) offsets.set(row.node, -from.height);
        const last = rows[slot - 1]!;
        offsets.set(from.node, last.y + last.height - from.y - from.height);
      }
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
  const move = (event: DragEvent<HTMLElement>) => {
    const y = event.clientY - container.getBoundingClientRect().top;
    const row = rows.find((item) => y >= item.y && y < item.y + item.height);
    if (!row || row === from) {
      preview();
      return;
    }
    const edge = y < row.y + row.height / 2 ? "before" : "after";
    preview({ row, edge });
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    return { source: from.key, target: row.key, edge } as const;
  };
  const finish = () => {
    preview();
    container.removeAttribute("data-reorder-list");
    from.node.removeAttribute("data-reordering");
  };
  return { move, finish, leave: () => preview() };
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
  return {
    onDragStart(event: DragEvent<HTMLElement>) {
      end();
      const list = rowsFor(event.currentTarget, event.target, kind === "project");
      if (list) drag.current = begin(event.currentTarget, list.rows, list.index);
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      drag.current?.move(event);
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      const target = event.relatedTarget ?? document.elementFromPoint(event.clientX, event.clientY);
      if (!(target instanceof Node) || !event.currentTarget.contains(target)) drag.current?.leave();
    },
    onDragEnd: end,
    onDrop(event: DragEvent<HTMLElement>) {
      const placement = drag.current?.move(event);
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
      commit(list.rows[list.index]!.key, next.key, up ? "before" : "after");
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
