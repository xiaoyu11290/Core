import { createFileRoute } from "@tanstack/react-router";
import { MemorySettings } from "../components/settings/WorkspaceSettingsPages";

export const Route = createFileRoute("/_chat/settings/memory")({
  validateSearch: (raw: Record<string, unknown>): { view?: "documents" | "reports" } =>
    raw.view === "documents" || raw.view === "reports" ? { view: raw.view } : {},
  component: MemoryRoute,
});

function MemoryRoute() {
  const { view } = Route.useSearch();
  return <MemorySettings key={view} view={view ?? "decisions"} />;
}
