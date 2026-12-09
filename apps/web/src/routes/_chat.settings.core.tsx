import { createFileRoute, redirect } from "@tanstack/react-router";
import { CoreSettings } from "../components/settings/CoreSettings";

export const Route = createFileRoute("/_chat/settings/core")({
  validateSearch: (raw: Record<string, unknown>) => ({
    ...(typeof raw.instanceId === "string" && raw.instanceId.trim()
      ? { instanceId: raw.instanceId }
      : {}),
    ...(raw.view === "defaults" ? { view: "defaults" as const } : {}),
  }),
  beforeLoad: ({ location, search }) => {
    if (location.hash === "core-default-model-notes" && search.view !== "defaults") {
      throw redirect({
        to: "/settings/core",
        search: { ...search, view: "defaults" },
        hash: "core-default-model-notes",
        replace: true,
      });
    }
  },
  component: CoreSettingsRoute,
});

function CoreSettingsRoute() {
  const { instanceId, view } = Route.useSearch();
  return <CoreSettings initialProvider={instanceId} defaultNotesOnly={view === "defaults"} />;
}
