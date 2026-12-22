import {
  isManagedDriverAllowed,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
  type ManagedPolicySummary,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

export function inAccountOrder(
  providers: readonly ServerProvider[],
  order: ServerSettings["providerInstanceOrder"] | undefined,
) {
  if (!order?.length || providers.length < 2) return providers;
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...providers].sort(
    (a, b) => (rank.get(a.instanceId) ?? order.length) - (rank.get(b.instanceId) ?? order.length),
  );
}

export function coreAgentDirectory(
  providers: readonly ServerProvider[],
  settings: ServerSettings,
  policy: ManagedPolicySummary | undefined,
) {
  return inAccountOrder(
    providers.filter(
      (p) =>
        isManagedDriverAllowed(policy, p.driver) &&
        !settings.removedDefaultProviderInstances?.includes(p.instanceId) &&
        (p.installed || Object.hasOwn(settings.providerInstances, p.instanceId)),
    ),
    settings.providerInstanceOrder,
  );
}

export function agentStatus(provider: ServerProvider, settings: ServerSettings) {
  if (
    !provider.enabled ||
    provider.status === "disabled" ||
    !resolveProjectProviderInstanceEnabled(settings, null, provider.instanceId)
  )
    return "已停用";
  if (!isProviderAvailable(provider) || provider.compatibilityAdvisory?.status === "broken")
    return "暂不可用";
  if (!provider.installed) return "未安装";
  if (provider.auth.status === "unauthenticated") return "待登录";
  return provider.status === "ready" ? "已接入" : "需检查";
}
