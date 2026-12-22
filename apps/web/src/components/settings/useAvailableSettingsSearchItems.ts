import { AuthEnvironmentMaintainScope } from "@t3tools/contracts";

import { usePrimaryCloudLinkState } from "~/cloud/cloudLinkState";
import { hasCloudPublicConfig } from "~/cloud/publicConfig";
import { isElectron } from "~/env";
import { isLocalEnvironmentDisabled } from "~/localEnvironment";
import { desktopWslStateAtom } from "~/state/desktopWslState";
import {
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { usePeerLinkHosts } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { isWslSettingsRowVisible, supportsEnvironmentRouting } from "./ConnectionsSettings.logic";
import { useI18n } from "~/i18n/WebI18nContext";
import {
  configuredProviderAccounts,
  isProviderSettingsEnvironmentAvailable,
} from "./ProviderSettingsPanel.logic";
import {
  type SettingsSearchItem,
  filterAvailableSettingsSearchItems,
  getThreadAutoSettlementSearchAvailability,
} from "./settingsSearch";

export function useAvailableSettingsSearchItems() {
  const { environments } = useEnvironments();
  // Explicit booleans keep flags out of the filter cache so environment updates do not rebuild the list.
  const hasEnvironment =
    environments.some((environment) => environment.serverConfig !== null) === true;
  const hasProviderSettingsEnvironment =
    environments.some((environment) =>
      isProviderSettingsEnvironmentAvailable({
        connectionPhase: environment.connection.phase,
        hasServerConfig: environment.serverConfig !== null,
      }),
    ) === true;
  // Any machine that offers it; the row then shows for a settings scope where all selected ones do.
  const hasFastWorktreeCheckoutEnvironment =
    environments.some(
      (environment) =>
        environment.connection.phase === "connected" &&
        environment.serverConfig?.environment.capabilities.fastWorktreeCheckout === true,
    ) === true;
  const hasTextGeneratorsEnvironment =
    environments.some(
      (environment) =>
        environment.serverConfig !== null &&
        environment.serverConfig.managedPolicy?.limits?.providers?.allowedDrivers === undefined,
    ) === true;
  const hasThreadAutoSettlement =
    getThreadAutoSettlementSearchAvailability(environments).eligibleEnvironmentIds.length > 0;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const canMaintain = useEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope);
  const hasPeerLinkHost = usePeerLinkHosts().length > 0;
  const cloudLinkState = usePrimaryCloudLinkState().data;
  // Same fallback as the Connections row: older servers imply a tunnel from `linked`.
  const managedTunnelActive =
    cloudLinkState?.linkRevoked !== true &&
    (cloudLinkState?.managedTunnelActive ?? cloudLinkState?.linked ?? false) === true;
  const localEnvironmentDisabled = isLocalEnvironmentDisabled() === true;
  const canManageLocalBackend = !localEnvironmentDisabled && canMaintain;
  const desktopWsl = useEnvironmentQuery(
    isElectron && canManageLocalBackend ? desktopWslStateAtom : null,
  );
  const cloudPublicConfig = hasCloudPublicConfig() === true;
  const wslSettingsRowVisible =
    isWslSettingsRowVisible({ state: desktopWsl.data, error: desktopWsl.error }) === true;

  const { locale } = useI18n();
  const providers = useEnvironmentProviders();
  const items = filterAvailableSettingsSearchItems({
    localEnvironmentDisabled,
    hasCloudPublicConfig: cloudPublicConfig,
    hasEnvironment,
    hasProviderSettingsEnvironment,
    canManageLocalBackend,
    isWslSettingsRowVisible: wslSettingsRowVisible,
    hasThreadAutoSettlement,
    managedTunnelActive,
    hasPeerLinkHost,
    hasMultipleEnvironments: environments.filter(supportsEnvironmentRouting).length > 1,
    hasFastWorktreeCheckoutEnvironment,
    hasTextGeneratorsEnvironment,
    hasPrimaryEnvironment: primaryEnvironmentId !== null,
  });
  const shortcuts: SettingsSearchItem[] = [];
  const zh = locale === "zh-CN";
  for (const { environmentId: machine, label, connection, serverConfig } of environments) {
    if (!serverConfig || connection.phase !== "connected") continue;
    const qualifier = environments.length > 1 ? " · " + label : "";
    for (const { instanceId, provider, name } of configuredProviderAccounts(
      serverConfig.settings,
      providers.get(machine) ?? [],
    )) {
      const key = encodeURIComponent(machine) + "/" + encodeURIComponent(instanceId);
      const target = { machine, instanceId };
      shortcuts.push(
        {
          id: "agent/" + key,
          title: name + (zh ? " 账号与连接" : " accounts and connection") + qualifier,
          to: "/settings/providers",
          targetId: "providers",
          provider: target,
          searchTerms: [
            provider.driver,
            "账号 登录 切换 额度 配置 连接 路径 account login switch usage quota setup path",
          ],
        },
        {
          id: "models/" + key,
          title: name + (zh ? " 模型与分工" : " models and roles") + qualifier,
          to: "/settings/models",
          targetId: "core-enabled-models",
          provider: target,
          searchTerms: [
            provider.driver,
            "模型 备注 分工 强度 自定义 model notes effort roles custom",
          ],
        },
      );
    }
  }
  return shortcuts.length ? [...items, ...shortcuts] : items;
}
