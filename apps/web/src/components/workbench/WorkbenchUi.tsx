import { RefreshCwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

export const fieldClass =
  "min-w-0 max-w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60";
export const sectionTitle = "text-sm font-semibold tracking-tight";
export function CenterHeader({
  title,
  detail,
  pending,
  refresh,
  children,
}: {
  title: string;
  detail: string;
  pending: boolean;
  refresh: () => void;
  children?: ReactNode;
}) {
  const zh = useI18n().locale === "zh-CN";
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{detail}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <Button size="sm" variant="outline" onClick={refresh} disabled={pending}>
          <RefreshCwIcon />
          {zh ? "刷新" : "Refresh"}
        </Button>
      </div>
    </div>
  );
}
export function QueryNotice({ error, pending }: { error: string | null; pending: boolean }) {
  const zh = useI18n().locale === "zh-CN";
  if (error)
    return (
      <p
        role="alert"
        className="rounded-lg bg-error-surface p-3 text-sm break-words text-error-foreground"
      >
        {error}
      </p>
    );
  if (!pending) return null;
  return (
    <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner size="sm" tone="muted" />
      {zh ? "正在读取…" : "Loading…"}
    </div>
  );
}
export function EmptyNotice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center">
      <h3 className={sectionTitle}>{title}</h3>
      <div className="mx-auto mt-1 max-w-lg text-sm leading-relaxed text-muted-foreground">
        {children}
      </div>
    </div>
  );
}
export function sizeText(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const i = bytes >= 1024 ** 3 ? 3 : bytes >= 1024 ** 2 ? 2 : 1;
  return `${(bytes / 1024 ** i).toFixed(1)} ${["B", "KiB", "MiB", "GiB"][i]}`;
}
export function when(value: string | number, lang: string) {
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? "–"
    : d.toLocaleString(lang, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
}
