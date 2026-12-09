import { createFileRoute } from "@tanstack/react-router";
import { CoreSettings } from "../components/settings/CoreSettings";

export const Route = createFileRoute("/_chat/settings/core")({
  validateSearch: (raw: Record<string, unknown>) =>
    typeof raw.instanceId === "string" && raw.instanceId.trim()
      ? { instanceId: raw.instanceId }
      : {},
  component: CoreSettingsRoute,
});

function CoreSettingsRoute() {
  const { instanceId } = Route.useSearch();
  return <CoreSettings initialProvider={instanceId} />;
}
