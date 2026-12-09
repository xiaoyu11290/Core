import { createFileRoute } from "@tanstack/react-router";
import { ProfileSettings } from "../components/settings/WorkspaceSettingsPages";
export const Route = createFileRoute("/_chat/settings/profile")({ component: ProfileSettings });
