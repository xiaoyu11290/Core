import { createFileRoute } from "@tanstack/react-router";
import { CoreSettings } from "../components/settings/CoreSettings";

export const Route = createFileRoute("/_chat/settings/models")({
  validateSearch: (raw: Record<string, unknown>) =>
    typeof raw.instanceId === "string" && raw.instanceId ? { instanceId: raw.instanceId } : {},
  component: ModelsSettingsRoute,
});

function ModelsSettingsRoute() {
  const { instanceId } = Route.useSearch();
  return <CoreSettings modelsOnly initialProvider={instanceId} />;
}
