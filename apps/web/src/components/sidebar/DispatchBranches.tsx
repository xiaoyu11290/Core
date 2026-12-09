import type { CoreTaskActivity } from "@t3tools/contracts";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { observeResize } from "~/lib/observeResize";

type Round = NonNullable<CoreTaskActivity["dispatches"]>[number];
type Branch = { from: string; to: string; lane: number; slot: number; reportOnly: boolean };

function layoutBranches(
  rounds: readonly {
    memberId: string;
    sources?: readonly { memberId: string; files: readonly unknown[] }[];
  }[],
) {
  const positions = new Map(rounds.map((round, i) => [round.memberId, i]));
  const spans = new Map<string, { start: number; end: number }>();
  for (const [i, round] of rounds.entries()) {
    for (const { memberId } of round.sources ?? []) {
      const start = positions.get(memberId) ?? i;
      const span = spans.get(memberId);
      if (span) span.end = Math.max(span.end, i);
      else spans.set(memberId, { start, end: Math.max(start, i) });
    }
  }
  const ends: number[] = [];
  const lanes = new Map<string, number>();
  for (const [id, span] of [...spans].sort((a, b) => a[1].start - b[1].start)) {
    const available = ends.findIndex((end) => end < span.start);
    const lane = available < 0 ? ends.length : available;
    ends[lane] = span.end;
    lanes.set(id, lane);
  }
  const branches: Branch[] = rounds.flatMap((round) =>
    (round.sources ?? []).map((source, i, all) => ({
      from: source.memberId,
      to: round.memberId,
      lane: lanes.get(source.memberId)!,
      slot: (i - (all.length - 1) / 2) * Math.min(6, 12 / all.length),
      reportOnly: !source.files.length,
    })),
  );
  return {
    branches,
    gutter: ends.length ? Math.min(70, 22 + ends.length * 8) : 0,
    lanes: ends.length,
  };
}

const colors = [
  "var(--info)",
  "var(--color-violet-500)",
  "var(--success)",
  "var(--color-amber-600)",
];

export function DispatchBranches({
  rounds,
  children,
}: {
  rounds: readonly Round[];
  children: ReactNode;
}) {
  const layout = layoutBranches(rounds);
  const { branches, gutter } = layout;
  const root = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<
    {
      branch: Branch;
      d: string;
      x: number;
      y: number;
      origin: { x: number; y: number } | null;
    }[]
  >([]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Branch endpoints track the rendered positions of independently expanding timeline rows.
  useLayoutEffect(() => {
    const container = root.current;
    if (!container || !layout.branches.length) {
      setPaths((current) => (current.length === 0 ? current : []));
      return;
    }
    let frameId: number | null = null;
    const measure = () => {
      const bounds = container.getBoundingClientRect();
      const cards = new Map(
        Array.from(container.querySelectorAll<HTMLElement>("[data-round]"), (el) => [
          el.dataset.round!,
          el,
        ]),
      );
      const markerBounds = (card: HTMLElement | undefined) =>
        card?.parentElement
          ?.querySelector(":scope > [data-task-timeline-marker]")
          ?.getBoundingClientRect();
      const points = layout.branches.flatMap((branch) => {
        const target = cards.get(branch.to);
        if (!target || target.parentElement?.closest("details:not([open])")) return [];
        const source = cards.get(branch.from);
        const head = markerBounds(target);
        if (!head) return [];
        const x = head.left - bounds.left - 3;
        const y = head.top - bounds.top + head.height / 2 + branch.slot;
        const event = source?.matches("details[open]")
          ? (source.querySelector(
              ':scope > ol > [data-task-event="received"] > [data-task-timeline-marker]',
            ) ??
            source.querySelector(
              ':scope > ol > :is([data-task-event="delivery"], [data-task-event="failed"], [data-task-event="interrupted"], [data-task-event="cancelled"]) > [data-task-timeline-marker]',
            ))
          : null;
        const startMarker = markerBounds(source);
        const anchor = event?.getBoundingClientRect() ?? startMarker;
        const origin =
          anchor && startMarker
            ? {
                x: startMarker.left - bounds.left - 5,
                y: anchor.top - bounds.top + anchor.height / 2,
              }
            : null;
        const rail = layout.gutter - 16 - branch.lane * ((layout.gutter - 22) / layout.lanes);
        const startY = origin?.y ?? y - 15;
        const direction = y >= startY ? 1 : -1;
        const bend = Math.min(5, Math.abs(y - startY) / 2);
        const start = origin
          ? `M ${origin.x} ${startY} H ${rail + bend} Q ${rail} ${startY} ${rail} ${startY + direction * bend}`
          : `M ${rail} ${startY}`;
        const d = `${start} V ${y - direction * bend} Q ${rail} ${y} ${rail + bend} ${y} H ${x - 1}`;
        return [{ branch, d, x: x - 1, y, origin }];
      });
      setPaths((current) =>
        current.length === points.length &&
        current.every((item, index) => {
          const next = points[index]!;
          return (
            item.branch.from === next.branch.from &&
            item.branch.to === next.branch.to &&
            item.branch.reportOnly === next.branch.reportOnly &&
            item.branch.lane === next.branch.lane &&
            item.d === next.d &&
            item.x === next.x &&
            item.y === next.y &&
            item.origin?.x === next.origin?.x &&
            item.origin?.y === next.origin?.y
          );
        })
          ? current
          : points,
      );
    };
    const scheduleMeasure = () => {
      if (frameId !== null) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        measure();
      });
    };
    measure();
    const unobserve = observeResize(
      [
        container,
        ...container.querySelectorAll(":scope > ol > li, details > summary, [data-task-event]"),
      ],
      scheduleMeasure,
    );
    container.addEventListener("toggle", scheduleMeasure, true);
    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      unobserve();
      container.removeEventListener("toggle", scheduleMeasure, true);
    };
  }, [layout]);

  return (
    <div
      ref={root}
      data-dispatch-branches
      className="relative flow-root"
      style={{ paddingLeft: gutter }}
    >
      {children}
      {branches.length > 0 && (
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          fill="none"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {paths.map(({ branch, d, x, y, origin }) => (
            <g
              key={JSON.stringify([branch.from, branch.to])}
              stroke={colors[branch.lane % colors.length]}
              data-branch-from={branch.from}
              data-branch-to={branch.to}
            >
              <path d={d} strokeDasharray={branch.reportOnly || !origin ? "3 3" : undefined} />
              {origin && <circle cx={origin.x} cy={origin.y} r="2.4" fill="var(--background)" />}
              <path d={`M ${x - 3} ${y - 3} L ${x} ${y} l -3 3`} />
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}
