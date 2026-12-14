import type { ThreadPendingApproval } from "@t3tools/client-runtime/state/thread-requests";
import {
  FilePenLineIcon,
  FileSearchIcon,
  KeyRoundIcon,
  PlugIcon,
  ShieldAlertIcon,
  TerminalIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";

const kinds = {
  command: [TerminalIcon, "Command approval", "Command"],
  "file-change": [FilePenLineIcon, "File change approval", "File change"],
  "file-read": [FileSearchIcon, "File read approval", "File to read"],
  permission: [KeyRoundIcon, "App permission approval", "Permission request"],
  "mcp-elicitation": [PlugIcon, "App access approval", "App access request"],
} as const;

export function RuntimeApprovalCard({
  approval,
  source,
  children,
}: {
  approval: ThreadPendingApproval;
  source?: string;
  children: ReactNode;
}) {
  const { locale, t } = useI18n();
  const [Icon, name, detail] = kinds[approval.requestKind];
  const title = translateWebSource(locale, name);
  return (
    <section
      role={source ? "region" : "group"}
      aria-label={source ? t("chat.v017.childApprovalFrom", { title: source }) : title}
      data-v2-item-type={source ? undefined : "approval_request"}
      className="my-1 flex w-full min-w-0 shrink-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-3 text-xs text-foreground shadow-xs wrap-anywhere"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span className="min-w-0 text-sm font-semibold">{source || title}</span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/12 px-2 py-1 text-xs font-medium text-warning-foreground">
          <ShieldAlertIcon aria-hidden className="size-3.5" />
          {source ? t("chat.v017.childApprovalNeeded") : t("chatControls.copy81")}
        </span>
      </header>
      <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-muted/45">
        <div className="flex items-center gap-1.5 border-b border-border/75 px-3 py-1.5 font-medium text-muted-foreground">
          <Icon aria-hidden className="size-3.5 shrink-0" />
          {translateWebSource(locale, detail)}
        </div>
        <div className="py-2.5">
          <code
            aria-label={translateWebSource(locale, detail)}
            className="block max-h-35 min-w-0 overflow-auto overscroll-contain px-3 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground select-text! wrap-anywhere [scrollbar-width:thin] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            data-approval-detail="complete"
            tabIndex={0}
          >
            {approval.detail || title}
          </code>
        </div>
      </div>
      {approval.appName ? <p className="text-muted-foreground">{approval.appName}</p> : null}
      {approval.reason ? (
        <p className="text-muted-foreground select-text">{approval.reason}</p>
      ) : null}
      {children}
    </section>
  );
}
