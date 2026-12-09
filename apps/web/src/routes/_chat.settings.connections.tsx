import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/settings/connections")({
  beforeLoad: ({ search, location }) => {
    throw redirect({ to: "/settings/access", search, hash: location.hash, replace: true });
  },
});
