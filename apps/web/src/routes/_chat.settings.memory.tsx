import { createFileRoute } from "@tanstack/react-router";
import { MemorySettings } from "../components/settings/WorkspaceSettingsPages";

export const Route = createFileRoute("/_chat/settings/memory")({
  validateSearch: (
    raw: Record<string, unknown>,
  ): { view?: "documents" | "reports"; decision?: string } =>
    raw.view === "documents" || raw.view === "reports"
      ? { view: raw.view }
      : typeof raw.decision === "string" && /^d\/[a-f0-9]{20}$/u.test(raw.decision)
        ? { decision: raw.decision }
        : {},
  component: MemoryRoute,
});

function MemoryRoute() {
  const { view, decision } = Route.useSearch();
  return (
    <MemorySettings
      key={view ?? decision}
      view={view ?? "decisions"}
      initialDecisionId={decision}
    />
  );
}
