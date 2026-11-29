import { createFileRoute } from "@tanstack/react-router";
import { CoreSettings } from "../components/settings/CoreSettings";

export const Route = createFileRoute("/_chat/settings/core")({
  component: CoreSettings,
});
