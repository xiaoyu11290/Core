import type { UsageProviderKind } from "@t3tools/contracts";
import { harnessInstanceId } from "@t3tools/shared/deepSeekHarness";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { PROVIDER_PRESENTATION } from "./usageProviders";

export function UsageProviderIcon({
  provider,
  className,
}: {
  readonly provider: UsageProviderKind;
  readonly className: string;
}) {
  const presentation = PROVIDER_PRESENTATION[provider];
  return (
    <ProviderInstanceIcon
      instanceId={provider === "deepseek" ? harnessInstanceId : undefined}
      driverKind={presentation.driverKind}
      displayName={presentation.label}
      iconClassName={className}
    />
  );
}
