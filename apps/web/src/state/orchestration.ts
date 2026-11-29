import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts";
import { createOrchestrationEnvironmentAtoms } from "@t3tools/client-runtime/state/orchestration";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { Atom } from "effect/reactivity";
import * as Option from "effect/Option";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentShell } from "./shell";

export const orchestrationEnvironment = createOrchestrationEnvironmentAtoms(connectionAtomRuntime, {
  shellState: environmentShell.stateValueAtom,
});

export const threadTitlesRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:thread-titles-read",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadTitles,
});

export const projectDeliverablesQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:orchestration:project-deliverables",
  tag: ORCHESTRATION_V2_WS_METHODS.getProjectDeliverables,
  staleTimeMs: 0,
  idleTtlMs: 0,
  refreshIntervalMs: 4_000,
  refreshTrigger: ({ environmentId, input }) => {
    const shell = environmentShell.stateValueAtom(environmentId);
    return Atom.make((get) => {
      const { snapshot, generation } = get(shell);
      if (Option.isNone(snapshot)) return String(generation);
      const completions = [...snapshot.value.threads, ...snapshot.value.archivedThreads]
        .filter((thread) => thread.projectId === input.projectId && !thread.lineage.sideChat)
        .map((thread) => JSON.stringify([thread.id, thread.latestRunCompletedAt]))
        .sort();
      return JSON.stringify([generation, completions]);
    });
  },
});
