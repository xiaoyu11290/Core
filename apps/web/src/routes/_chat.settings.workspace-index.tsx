import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceIndexSettings } from "../components/settings/WorkspaceSettingsPages";
export const Route = createFileRoute("/_chat/settings/workspace-index")({
  component: WorkspaceIndexSettings,
});
