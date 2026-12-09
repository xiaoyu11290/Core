import { createFileRoute } from "@tanstack/react-router";

// The parent redirects saved resource URLs without discarding the selected environment.
export const Route = createFileRoute("/_chat/settings/plugins")({});
