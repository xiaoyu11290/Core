import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/settings/profile")({
  validateSearch: (raw: Record<string, unknown>) =>
    typeof raw.instanceId === "string" && raw.instanceId.trim()
      ? { instanceId: raw.instanceId.trim() }
      : {},
});
