import { createFileRoute } from "@tanstack/react-router";
import { SharedPluginSettings } from "../components/settings/SharedPluginSettings";

export const Route = createFileRoute("/_chat/settings/plugins")({
  component: SharedPluginSettings,
});
