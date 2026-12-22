import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import {
  companionCharacters,
  companionDisplaySize,
  companionPerchOffset,
  companionRunIsActive,
  companionRunJustCompleted,
  getCompanionCatalogModel,
  resolveCompanionEffort,
  resolveCompanionIdentity,
  selectProjectCompanionWorkers,
  type CompanionEffort,
  type CompanionFrame,
  type CompanionRun,
} from "@t3tools/client-runtime/composer-companions";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection, ServerProvider } from "@t3tools/contracts";
import { MOBILE_LOCALE } from "../../i18n/mobileStrings";
import {
  useEnvironmentServerConfig,
  useVisibleThreadShells,
  useThreadCompanionRun,
} from "../../state/entities";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

import { NativeCompanionArt } from "./NativeCompanionArt";

type Identity = NonNullable<ReturnType<typeof resolveCompanionIdentity>>;

function Worker({ thread }: { thread: EnvironmentThreadShell }) {
  const open = useOpenLinkedThread();
  const config = useEnvironmentServerConfig(thread.environmentId);
  const run = useThreadCompanionRun(
    scopeThreadRef(thread.environmentId, thread.id),
    thread.runtime?.activeRunId,
  );
  const selection = run?.modelSelection ?? thread.modelSelection;
  const catalogModel = getCompanionCatalogModel(selection, config?.providers);
  const identity = resolveCompanionIdentity(selection, catalogModel);
  const waiting =
    thread.hasPendingApprovals || thread.hasPendingUserInput || thread.pendingSubagentRequest;
  if (!identity) return null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={thread.title}
      className="shrink-0 items-center justify-end rounded-md px-2 pb-1"
      onPress={() => open({ environmentId: thread.environmentId, threadId: thread.id })}
    >
      <NativeCompanionArt
        key={`${selection.instanceId}:${selection.model}`}
        identity={identity}
        effort={resolveCompanionEffort(selection, catalogModel)}
        frame={waiting ? "waiting" : "working"}
        size={companionDisplaySize.worker}
      />
    </Pressable>
  );
}

function Primary({
  selection,
  identity,
  effort,
  frame,
}: {
  selection: ModelSelection;
  identity: Identity;
  effort: CompanionEffort;
  frame: CompanionFrame;
}) {
  const [tap, setTap] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- end the temporary press reaction and cancel it on unmount.
  useEffect(() => {
    if (!tap) return;
    const timer = setTimeout(() => setTap(0), 650);
    return () => clearTimeout(timer);
  }, [tap]);
  const model = identity.variant
    ? `${companionCharacters[identity.family].name} ${identity.variant}`
    : selection.model;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: frame === "waiting" }}
      accessibilityLabel={
        MOBILE_LOCALE === "zh-CN" ? `${model} 伙伴 · 变形` : `Transform ${model} companion`
      }
      className="shrink-0 rounded-md"
      style={{ top: companionPerchOffset(identity.anchor) }}
      onPress={() => {
        if (frame !== "waiting") setTap((counter) => counter + 1);
      }}
    >
      <NativeCompanionArt
        identity={identity}
        effort={effort}
        frame={tap && frame !== "waiting" ? "tap" : frame}
        size={companionDisplaySize.primary}
      />
    </Pressable>
  );
}

export function NativeComposerCompanions({
  thread,
  isRoot,
  run,
  working,
  waiting,
  providers,
  reported,
}: {
  thread: EnvironmentThreadShell;
  isRoot: boolean;
  run: CompanionRun | null;
  working: boolean;
  waiting: boolean;
  providers: ReadonlyArray<ServerProvider> | undefined;
  reported: ModelSelection | null | undefined;
}) {
  const shells = useVisibleThreadShells(isRoot);
  const workers = isRoot ? selectProjectCompanionWorkers(thread, shells) : [];
  const [previousRun, setPreviousRun] = useState(run);
  const [done, setDone] = useState(false);
  const runChanged = run?.id !== previousRun?.id;
  const statusChanged = run?.status !== previousRun?.status;
  if (runChanged || statusChanged) {
    setPreviousRun(run);
    setDone(companionRunJustCompleted(previousRun, run));
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire the celebration observed in this mounted conversation.
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1200);
    return () => clearTimeout(timer);
  }, [done]);
  const runOwnsSprite = run !== null && (companionRunIsActive(run.status) || done);
  const selection = runOwnsSprite ? run.modelSelection : thread.modelSelection;
  const catalogModel = getCompanionCatalogModel(selection, providers);
  const identity = resolveCompanionIdentity(selection, catalogModel);
  if (!identity && workers.length === 0) return null;
  return (
    <View pointerEvents="box-none" className="z-10 flex-row items-end justify-end gap-3 pr-4">
      {workers.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="shrink grow-0"
          keyboardShouldPersistTaps="always"
        >
          {workers.map((worker) => (
            <Worker
              key={scopedThreadKey(scopeThreadRef(worker.environmentId, worker.id))}
              thread={worker}
            />
          ))}
        </ScrollView>
      ) : null}
      {identity ? (
        <Primary
          key={`${selection.instanceId}:${selection.model}`}
          selection={selection}
          identity={identity}
          effort={resolveCompanionEffort(selection, catalogModel, reported)}
          frame={
            waiting ? "waiting" : done ? "done" : working || runOwnsSprite ? "working" : "idle"
          }
        />
      ) : null}
    </View>
  );
}
