import { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";
export { isHarnessConfig, isHarnessCommand } from "@t3tools/shared/deepSeekHarness";
import type { ProviderInstanceConfig } from "@t3tools/contracts";
import harnessIcon from "./assets/deepseek-whale.svg";

export { harnessIcon };
export {
  harnessDisplayName,
  harnessInstanceId,
  macHarnessCommand,
  harnessModels,
} from "@t3tools/shared/deepSeekHarness";
import { harnessRoutes } from "@t3tools/shared/deepSeekHarness";

// Earlier Harness versions can still advertise this API model during discovery.
const namedRoutes = [
  ...harnessRoutes,
  { route: "deepseek-official", model: "deepseek-v4-flash", name: "DeepSeek V4 Flash · API" },
];
const routeLabels = new Map(
  namedRoutes.map((route) => [JSON.stringify([route.route, route.model]), route]),
);

export function projectModelName(slug: string, advertised?: string) {
  const route = routeLabels.get(slug);
  if (route && (!advertised || advertised === slug || advertised === route.model))
    return route.name;
  return advertised || slug;
}

export function isHarnessInstance(instance: ProviderInstanceConfig): boolean {
  return instance.driver === "acpRegistry" && isHarnessConfig(instance.config);
}
