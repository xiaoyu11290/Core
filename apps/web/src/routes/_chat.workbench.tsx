import { createFileRoute } from "@tanstack/react-router";
import { Workbench } from "../components/workbench/Workbench";
import { workbenchSearch } from "../components/workbench/workbenchNavigation";

export const Route = createFileRoute("/_chat/workbench")({
  validateSearch: workbenchSearch,
  component: WorkbenchRoute,
});

function WorkbenchRoute() {
  return <Workbench search={Route.useSearch()} />;
}
