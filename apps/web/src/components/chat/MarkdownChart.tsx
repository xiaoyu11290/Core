import type { ChatChart } from "@t3tools/shared/chatChart";
import { useState } from "react";

export function MarkdownChart({ chart }: { chart: ChatChart }) {
  const [selected, setSelected] = useState<number | null>(null);
  const maximum = Math.max(...chart.rows.map((row) => row.value)) || 1;
  return (
    <figure className="my-3 rounded-xl border bg-card px-4 py-3 text-card-foreground">
      <figcaption className="mb-3 font-medium">
        {chart.title}
        {chart.unit && (
          <span className="ml-2 text-xs font-normal text-muted-foreground">{chart.unit}</span>
        )}
      </figcaption>
      <ul className="m-0 grid list-none gap-2 p-0">
        {chart.rows.map((row, i) => {
          const content = (
            <>
              <span className="flex justify-between gap-3">
                <span className="break-words">{row.label}</span>
                <span className="shrink-0 font-medium tabular-nums">
                  {row.value.toLocaleString()}
                </span>
              </span>
              <span aria-hidden className="mt-1 block h-2 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{ width: `${100 * (row.value / maximum)}%` }}
                />
              </span>
            </>
          );
          return (
            <li key={row.label} className="m-0 p-0">
              {row.detail ? (
                <>
                  <button
                    type="button"
                    aria-expanded={selected === i}
                    onClick={() => setSelected(selected === i ? null : i)}
                    className="block w-full rounded-md px-1 py-1 text-start text-sm hover:bg-muted/45 focus-visible:outline-ring"
                  >
                    {content}
                  </button>
                  {selected === i && <div className="px-1 pt-1 text-sm">{row.detail}</div>}
                </>
              ) : (
                <div className="px-1 py-1 text-sm">{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      {chart.note && <div className="mt-3 text-xs text-muted-foreground">{chart.note}</div>}
    </figure>
  );
}
