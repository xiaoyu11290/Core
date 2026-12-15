import * as Cause from "effect/Cause";
import { toastManager } from "../ui/toast";
import { useI18n } from "../../i18n/WebI18nContext";
import type {
  CoreTaskManageInput,
  CoreTaskTimelineNode,
  ScopedThreadRef,
  ProjectId,
} from "@t3tools/contracts";
import { useStableCallback } from "../../hooks/useStableCallback";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
type Action = Omit<CoreTaskManageInput, "projectId" | "rootThreadId">;
export type Manage = (action: Action) => Promise<boolean>;
export type Scope = { root: ScopedThreadRef; projectId: ProjectId };
export const control =
  "max-w-full min-w-0 rounded-md border border-border bg-background px-2 py-1 text-xs";
const subtle = "rounded px-1 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground";
export function useTaskManage({ root, projectId }: Scope) {
  const run = useAtomCommand(serverEnvironment.coreTaskManage);
  const { locale } = useI18n();
  return useStableCallback(async (action: Action) => {
    const result = await run({
      environmentId: root.environmentId,
      input: { projectId, rootThreadId: root.threadId, ...action },
    });
    if (result._tag === "Success") return true;
    if (!Cause.hasInterruptsOnly(result.cause)) {
      const error = Cause.squash(result.cause);
      toastManager.add({
        type: "error",
        title: locale === "zh-CN" ? "任务操作未完成" : "Task action failed",
        description: error instanceof Error ? error.message : String(error),
      });
    }
    return false;
  });
}
export function ClaimActions({
  node,
  cards,
  current,
  manage,
  zh,
}: {
  node: CoreTaskTimelineNode;
  cards: ReadonlyArray<{ cardId: string; title: string; number: number }>;
  current?: string | undefined;
  manage: Manage;
  zh: boolean;
}) {
  return (
    <div className="my-1 rounded border border-warning/40 bg-warning/5 p-2 text-xs">
      <p className="line-clamp-2">{node.previewText}</p>
      <div className="mt-1 flex flex-wrap gap-1">
        {current && (
          <button
            type="button"
            className={control}
            onClick={() =>
              void manage({ action: "claim_node", nodeId: node.nodeId, targetCardId: current })
            }
          >
            {zh ? "认领到当前卡" : "Claim here"}
          </button>
        )}
        {cards.some((c) => c.cardId !== current) && (
          <select
            className={control}
            aria-label={zh ? "选择目标卡" : "Choose task"}
            value=""
            onChange={(e) =>
              void manage({
                action: "claim_node",
                nodeId: node.nodeId,
                targetCardId: e.target.value,
              })
            }
          >
            <option value="" disabled>
              {zh ? "选择目标卡" : "Choose task"}
            </option>
            {cards
              .filter((c) => c.cardId !== current)
              .map((c) => (
                <option key={c.cardId} value={c.cardId}>
                  #{c.number} {c.title}
                </option>
              ))}
          </select>
        )}
        <button
          type="button"
          className={subtle}
          onClick={() => void manage({ action: "ignore_claim", nodeId: node.nodeId })}
        >
          {zh ? "仅原聊不入卡" : "Keep in chat"}
        </button>
      </div>
    </div>
  );
}
