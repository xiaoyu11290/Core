import { createFileRoute } from "@tanstack/react-router";
import { MemorySettings } from "../components/settings/WorkspaceSettingsPages";

export const Route = createFileRoute("/_chat/settings/memory")({
  validateSearch: (raw: Record<string, unknown>) =>
    raw.view === "documents" ? { view: "documents" as const } : {},
  component: MemoryRoute,
});

function MemoryRoute() {
  return <MemorySettings documents={Route.useSearch().view === "documents"} />;
}
