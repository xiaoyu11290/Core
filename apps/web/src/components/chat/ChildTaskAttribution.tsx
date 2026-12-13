import { type ProjectId, type ScopedThreadRef } from "@t3tools/contracts";
import { useRef, useEffect, useState, useLayoutEffect } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { ClaimActions, useTaskManage } from "../sidebar/TaskClaimActions";
import { useDocumentVisible } from "../sidebar/useProjectTaskBoard";
export function ChildTaskAttribution({
  root,
  child,
  projectId,
  messageId,
  onChoice,
}: {
  root: ScopedThreadRef;
  child: ScopedThreadRef;
  projectId: ProjectId;
  onChoice: (card: string | null) => void;
  messageId: string | null;
}) {
  const visible = useDocumentVisible(),
    manage = useTaskManage({ root, projectId });
  const { locale } = useI18n(),
    zh = locale === "zh-CN";
  const q = useBindings(root, child, projectId, visible);
  const previous = useRef(messageId);
  const { refresh } = q;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- recheck the child claim queue after a committed native message, coalescing rapid deliveries.
  useEffect(() => {
    if (!visible || previous.current === messageId) return;
    const timer = window.setTimeout(() => {
      previous.current = messageId;
      refresh();
    }, 220);
    return () => window.clearTimeout(timer);
  }, [refresh, visible, messageId]);
  const [selection, setSelection] = useState<string | null>(null);
  const local = selection === "local";
  const [busy, setBusy] = useState(false);
  const cards = q.data?.childCards ?? [],
    choice =
      selection !== null && cards.some((c) => c.cardId === selection)
        ? selection
        : selection === "" && cards.length > 1
          ? ""
          : local
            ? "local"
            : (cards.find((c) => c.cardId === q.data?.childDefaultCard)?.cardId ??
              (cards.length === 1 ? cards[0]!.cardId : ""));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publish the committed choice to the imperative send handler and clear it on unmount.
  useLayoutEffect(() => {
    if (q.data?.childCards) onChoice(choice);
    return () => onChoice(null);
  }, [choice, onChoice, q.data]);
  if (!cards.length && !q.data?.pendingClaimCount) return null;
  return (
    <div className="mb-1 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-muted/30 px-2 py-1 text-xs text-muted-foreground">
      <label className="flex min-w-0 max-w-full items-center gap-1">
        <span>
          {cards.length === 1 && !local
            ? zh
              ? "当前回复将同步至："
              : "Reply will sync to"
            : zh
              ? "归属任务"
              : "Task attribution"}
        </span>
        <select
          aria-label={zh ? "归属任务" : "Task attribution"}
          className="min-w-0 max-w-full truncate rounded-full border bg-background px-2 py-0.5 text-foreground"
          disabled={busy}
          value={choice}
          onChange={async (e) => {
            const id = e.target.value;
            if (id === "local") {
              setSelection("local");
              return;
            }
            const prior = selection;
            setSelection(id);
            setBusy(true);
            try {
              if (
                !(await manage({
                  action: "set_child_default_card",
                  childThreadId: child.threadId,
                  ...(id ? { cardId: id } : {}),
                }))
              )
                setSelection(prior);
            } finally {
              setBusy(false);
            }
          }}
        >
          {cards.length !== 1 && <option value="">{zh ? "自动识别" : "Automatic"}</option>}
          {cards.map((c) => (
            <option key={c.cardId} value={c.cardId}>
              #{c.number} {c.title}
            </option>
          ))}
          <option value="local">{zh ? "仅原聊不入卡" : "Keep in chat"}</option>
        </select>
      </label>
    </div>
  );
}

function useBindings(
  root: ScopedThreadRef,
  child: ScopedThreadRef,
  projectId: ProjectId,
  visible: boolean,
) {
  return useEnvironmentQuery(
    visible
      ? serverEnvironment.coreTaskBoard({
          environmentId: root.environmentId,
          input: {
            projectId,
            rootThreadId: root.threadId,
            childThreadId: child.threadId,
            timeline: true,
            attributionOnly: true,
            closedOffset: 0,
          },
        })
      : null,
  );
}
export function ChildPendingClaims({
  root,
  child,
  projectId,
}: {
  root: ScopedThreadRef;
  child: ScopedThreadRef;
  projectId: ProjectId;
}) {
  const q = useBindings(root, child, projectId, useDocumentVisible()),
    manage = useTaskManage({ root, projectId }),
    { locale, t } = useI18n();
  const cards = q.data?.childCards ?? [],
    zh = locale === "zh-CN";
  return !q.data?.pendingClaimCount ? null : (
    <details className="mx-3 my-1 max-h-48 shrink-0 overflow-y-auto rounded-md border border-warning/40 px-2 py-1 text-xs text-warning">
      <summary>
        {t(q.data.pendingClaimCount === 1 ? "projectTimeline.oneClaim" : "projectTimeline.claims", {
          count: q.data.pendingClaimCount,
        })}
      </summary>
      {q.data.pendingClaims?.map((n) => (
        <ClaimActions key={n.nodeId} node={n} cards={cards} manage={manage} zh={zh} />
      ))}
    </details>
  );
}
