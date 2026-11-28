import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/settings/core")({
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/settings/providers",
      search: { ...search, section: "coordination" },
      hash: true,
      replace: true,
    });
  },
});
