import {
  isProviderAvailable,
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

export function providerConstraints(
  provider: ServerProvider | undefined,
  supportsOrchestrationV2: boolean,
): ReadonlyArray<string> {
  const constraints: Array<string> = [];
  if (!supportsOrchestrationV2) {
    constraints.push("No V2 provider adapter is registered.");
  }
  if (provider === undefined) return constraints;
  if (!isProviderAvailable(provider)) {
    constraints.push(provider.unavailableReason ?? "Provider driver is unavailable.");
  }
  if (!provider.enabled) {
    constraints.push("Provider instance is disabled.");
    // Disabled snapshots contain placeholders for installation, health, and auth.
    return constraints;
  }
  if (!provider.installed) constraints.push("Provider executable is not installed.");
  if (provider.status === "error" || provider.status === "disabled") {
    constraints.push(provider.message ?? `Provider status is ${provider.status}.`);
  }
  if (provider.auth.status === "unauthenticated") {
    constraints.push("Provider is not authenticated.");
  }
  return constraints;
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
