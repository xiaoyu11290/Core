import { createFileRoute } from "@tanstack/react-router";
import { CodeSafetySettings } from "../components/settings/WorkspaceSettingsPages";
export const Route = createFileRoute("/_chat/settings/code-safety")({
  component: CodeSafetySettings,
});
