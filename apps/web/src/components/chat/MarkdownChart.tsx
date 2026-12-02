import type { ChatChart } from "@t3tools/shared/chatChart";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { MarkdownTable } from "./MarkdownTable";

export function MarkdownChart({ chart }: { chart: ChatChart }) {
  const { locale } = useI18n();
  const [view, setView] = useState("chart");
  const [selected, setSelected] = useState<number | null>(null);
  const maximum = Math.max(...chart.rows.map((row) => row.value)) || 1;
  const format = new Intl.NumberFormat(locale, { maximumSignificantDigits: 21 });
  const hasDetails = chart.rows.some((row) => row.detail);
  return (
    <figure className="my-3 rounded-xl border bg-card px-4 py-3 text-card-foreground">
      <figcaption className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 font-medium">
          {chart.title}
          {chart.unit && (
            <span className="ms-2 text-xs font-normal text-muted-foreground">{chart.unit}</span>
          )}
        </span>
        <ToggleGroup
          aria-label={chart.title}
          value={[view]}
          onValueChange={([next]) => {
            if (next) setView(next);
          }}
        >
          <Toggle value="chart">{translateWebSource(locale, "Chart")}</Toggle>
          <Toggle value="table">{translateWebSource(locale, "Table")}</Toggle>
        </ToggleGroup>
      </figcaption>
      {view === "table" ? (
        <MarkdownTable aria-label={chart.title}>
          <thead>
            <tr>
              <th scope="col">{translateWebSource(locale, "Label")}</th>
              <th scope="col" style={{ textAlign: "right" }}>
                {chart.unit || translateWebSource(locale, "Value")}
              </th>
              {hasDetails && <th scope="col">{translateWebSource(locale, "Details")}</th>}
            </tr>
          </thead>
          <tbody>
            {chart.rows.map((row) => (
              <tr key={row.label}>
                <td>{row.label}</td>
                <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                  {format.format(row.value)}
                </td>
                {hasDetails && <td>{row.detail}</td>}
              </tr>
            ))}
          </tbody>
        </MarkdownTable>
      ) : (
        <ul className="chat-markdown-chart-list grid gap-2">
          {chart.rows.map((row, i) => {
            const content = (
              <>
                <span className="flex justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 break-words">{row.label}</span>
                    {row.detail && (
                      <ChevronDownIcon
                        aria-hidden
                        className="size-3 shrink-0 text-muted-foreground group-aria-expanded:rotate-180"
                      />
                    )}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">
                    {format.format(row.value)}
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
              <li key={row.label}>
                {row.detail ? (
                  <>
                    <button
                      type="button"
                      aria-expanded={selected === i}
                      onClick={() => setSelected(selected === i ? null : i)}
                      className="group block w-full rounded-md px-1 py-1 text-start text-sm hover:bg-muted/45 focus-visible:outline-ring"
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
      )}
      {chart.note && <div className="mt-3 text-xs text-muted-foreground">{chart.note}</div>}
    </figure>
  );
}
