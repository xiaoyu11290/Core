import { useMemo, useRef, useState } from "react";
import { Alert } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import {
  AuthSettingsWriteScope,
  type CoreTaskManageInput,
  type EnvironmentId,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { useEnvironmentScope } from "../../state/session";
import { useWorkspaceState } from "../../state/workspace";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppActive } from "../../lib/appState";
import { currentTaskLink, type CoreRoot, type TaskConversationLink } from "./coreWorkspaceModel";

export function useProjectBoard(
  scope: CoreRoot | null,
  offset = 0,
  selected?: { cardId: string; offset: number; revision: number },
) {
  return useEnvironmentQuery(
    scope
      ? serverEnvironment.coreTaskBoard({
          environmentId: scope.environmentId,
          input: {
            projectId: scope.projectId,
            rootThreadId: scope.rootThreadId,
            timeline: true,
            taskOffset: offset,
            closedOffset: offset,
            includeDiscussions: true,
            ...(selected
              ? {
                  activityTaskId: selected.cardId,
                  revisionNum: selected.revision,
                  activityOffset: selected.offset,
                  activityProgressOnly: true,
                }
              : {}),
          },
        })
      : null,
  );
}

export function useCurrentTaskLink(link: TaskConversationLink | undefined) {
  const active = useAppActive();
  const board = useProjectBoard(
    active && link ? link : null,
    0,
    link ? { cardId: link.cardId, offset: 0, revision: 0 } : undefined,
  );
  return useMemo(() => currentTaskLink(link, board.data), [link, board.data]);
}

export function actionFailed(title: string, cause: Cause.Cause<unknown>) {
  if (Cause.hasInterruptsOnly(cause)) return;
  const failure = Cause.squash(cause);
  Alert.alert(
    title,
    failure instanceof Error ? failure.message : "请刷新项目，确认电脑连接与当前权限后再试。",
  );
}

export function useSingleAction() {
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const run = async (operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    await Promise.resolve()
      .then(operation)
      .finally(() => {
        lock.current = false;
        setPending(false);
      });
  };
  return { pending, run };
}

export function useTaskAction(scope: CoreRoot, refresh: () => void) {
  const { environmentId, rootThreadId, projectId } = scope;
  const permission = useAtomValue(serverEnvironment.coreTaskManage.permissionAtom(environmentId));
  const commit = useAtomCommand(serverEnvironment.coreTaskManage, { reportFailure: false });
  const { pending, run } = useSingleAction();
  function submit(
    action: Omit<CoreTaskManageInput, "rootThreadId" | "projectId">,
    then?: () => void,
  ) {
    if (!permission) return;
    void run(async () => {
      const result = await commit({ environmentId, input: { projectId, rootThreadId, ...action } });
      refresh();
      if (result._tag === "Failure") actionFailed("任务更新失败", result.cause);
      else then?.();
    });
  }
  return { permission, pending, submit };
}

export function useCoreSettingsWriter(environmentId: EnvironmentId) {
  const scope = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const permission = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const online = useWorkspaceState().environments.some(
    (e) => e.environmentId === environmentId && e.connectionState === "connected",
  );
  const { pending, run } = useSingleAction();
  const writable = scope && permission && online;
  function save(patch: ServerSettingsPatch, done?: () => void) {
    if (!writable) return;
    void run(async () => {
      const result = await update({ environmentId, input: { patch } });
      if (result._tag === "Failure") actionFailed("电脑未能保存设置", result.cause);
      else done?.();
    });
  }
  return { writable, pending, save };
}
