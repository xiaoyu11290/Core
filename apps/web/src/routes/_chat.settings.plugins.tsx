import { createFileRoute } from "@tanstack/react-router";
import { ProjectResourceMatrix } from "../components/settings/ProjectResourceMatrix";

export const Route = createFileRoute("/_chat/settings/plugins")({
  component: () => <ProjectResourceMatrix category="Plugins" />,
});
