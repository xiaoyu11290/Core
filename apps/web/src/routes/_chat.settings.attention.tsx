import { createFileRoute } from "@tanstack/react-router";
import { AttentionSettings } from "../components/settings/SettingsPanels";
export const Route = createFileRoute("/_chat/settings/attention")({ component: AttentionSettings });
