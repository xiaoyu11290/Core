import { createFileRoute } from "@tanstack/react-router";
import { CompanionSettings } from "../components/settings/AppearanceSettingsPanel";
export const Route = createFileRoute("/_chat/settings/companions")({
  component: CompanionSettings,
});
