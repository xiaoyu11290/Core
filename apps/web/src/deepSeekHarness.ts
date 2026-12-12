export { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";
import { formatModelSlugName } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";
import harnessIcon from "./assets/deepseek-whale.svg";

export { harnessIcon };
export { harnessDisplayName, harnessInstanceId } from "@t3tools/shared/deepSeekHarness";
import { harnessRoutes } from "@t3tools/shared/deepSeekHarness";

// Earlier Harness versions can still advertise this API model during discovery.
const namedRoutes = [
  ...harnessRoutes,
  { route: "deepseek-official", model: "deepseek-v4-flash", name: "DeepSeek V4 Flash · API" },
];
const routeLabels = new Map(
  namedRoutes.map((route) => [JSON.stringify([route.route, route.model]), route]),
);

const decodeRoute = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.NonEmptyString, Schema.NonEmptyString])),
);

export function projectModelName(slug: string, advertised?: string) {
  const route = routeLabels.get(slug);
  if (route && (!advertised || advertised === slug || advertised === route.model))
    return route.name;
  if (advertised && advertised !== slug) return advertised;
  if (slug.startsWith("[")) {
    const id = decodeRoute(slug);
    if (id._tag === "Some") return formatModelSlugName(id.value[1]);
  }
  return formatModelSlugName(slug);
}
