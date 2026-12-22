import type {
  ModelSelection,
  ProjectId,
  ServerSettings,
  ServerSettingsPatch,
} from "@t3tools/contracts";
import { coreReasoningSelection, coreWorkerReasoning } from "@t3tools/shared/coreModelGuidance";
import type { ModelOption } from "../../lib/modelOptions";

export type ModelNote = { note: string; effort: string };
export type NoteScope = "project" | "environment";

export function modelNotes(settings: ServerSettings, projectId: ProjectId, choice: ModelOption) {
  const { instanceId: id, model: slug } = choice.selection;
  const project = settings.projectCoordinators[projectId];
  const sharedLevel = settings.coreModelReasoning?.[id]?.[slug];
  const ownLevel = project?.modelReasoning?.[id]?.[slug];
  const model = { slug, capabilities: choice.capabilities };
  const shared = coreReasoningSelection(model, sharedLevel)?.value ?? "";
  const own = coreReasoningSelection(model, ownLevel)?.value ?? "";
  return {
    environment: { note: settings.coreModelUsageNotes?.[id]?.[slug]?.trim() ?? "", effort: shared },
    project: { note: project?.modelUsageNotes?.[id]?.[slug]?.trim() ?? "", effort: own },
    automatic: coreWorkerReasoning(model)?.value,
  };
}

export function modelNotePatch(
  projectId: ProjectId,
  selection: ModelSelection,
  scope: NoteScope,
  previous: ModelNote,
  edited: ModelNote,
): ServerSettingsPatch | null {
  const { instanceId, model } = selection;
  const update = (value: string) => ({ [instanceId]: { [model]: value || null } });
  const note = edited.note.trim() === previous.note ? null : update(edited.note.trim());
  const effort = edited.effort === previous.effort ? null : update(edited.effort);
  if (!note && !effort) return null;
  if (scope === "environment")
    return {
      ...(note ? { coreModelUsageNotes: note } : {}),
      ...(effort ? { coreModelReasoning: effort } : {}),
    };
  return {
    projectCoordinators: {
      [projectId]: {
        ...(note ? { modelUsageNotes: note } : {}),
        ...(effort ? { modelReasoning: effort } : {}),
      },
    },
  };
}
