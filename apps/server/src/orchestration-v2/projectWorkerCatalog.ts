import { providerConstraints } from "@t3tools/shared/coreWorkerNotes";
import {
  projectExcludedModels,
  resolveProjectProviderInstanceEnabled,
  isProjectModelEnabled,
  type OrchestrationV2Run,
  type ProjectId,
  type ServerSettings,
  type ServerProvider,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { coreModelVisible } from "@t3tools/shared/coreModelGuidance";

// Existing runs can belong to a dynamically registered provider with no settings row.
export function runModelDisabled(
  settings: ServerSettings,
  projectId: ProjectId,
  run: Pick<OrchestrationV2Run, "providerInstanceId" | "modelSelection">,
) {
  const id = run.providerInstanceId;
  const override = settings.projectSettingsOverrides[projectId]?.providerInstances?.[id];
  if (override?.enabled === undefined && !Object.hasOwn(settings.providerInstances, id)) {
    return projectExcludedModels(settings, projectId, id).includes(run.modelSelection.model);
  }
  return !isProjectModelEnabled(settings, projectId, {
    instanceId: id,
    model: run.modelSelection.model,
  });
}

export function projectWorkerModels(
  settings: ServerSettings,
  projectId: ProjectId,
  provider: ServerProvider,
) {
  const excluded = projectExcludedModels(settings, projectId, provider.instanceId);
  const hidden = settings.providerModelPreferences?.[provider.instanceId]?.hiddenModels;
  return provider.models.filter(
    (model) => !excluded.includes(model.slug) && coreModelVisible(model, hidden),
  );
}

export function projectWorkerCatalog(
  settings: ServerSettings,
  projectId: ProjectId,
  providers: readonly ServerProvider[],
  capable?: ReadonlySet<ProviderInstanceId>,
) {
  return providers.flatMap((provider) => {
    if (
      !resolveProjectProviderInstanceEnabled(settings, projectId, provider.instanceId) ||
      providerConstraints(provider, capable?.has(provider.instanceId) ?? true).length
    )
      return [];
    const models = projectWorkerModels(settings, projectId, provider);
    return models.length || !provider.models.length ? [{ ...provider, models }] : [];
  });
}
