import { useAtomValue } from "@effect/atom-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AuthOrchestrationReadScope, EnvironmentId } from "@t3tools/contracts";
import { ProjectDeliverablesPage } from "../components/sidebar/ProjectDeliverables";
import { Button } from "../components/ui/button";
import { useProjects } from "../state/entities";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";

export const Route = createFileRoute(
  "/_chat/project-deliverables/$deliverablesEnvironmentId/$deliverablesProjectId",
)({
  validateSearch: (search: Record<string, unknown>): { item?: string } =>
    typeof search.item === "string" && search.item.length <= 8192 ? { item: search.item } : {},
  component: ProjectDeliverablesRoute,
});

function ProjectDeliverablesRoute() {
  const { deliverablesEnvironmentId, deliverablesProjectId } = Route.useParams();
  const { item } = Route.useSearch();
  const environmentId = EnvironmentId.make(deliverablesEnvironmentId);
  const project = useProjects().find(
    (entry) => entry.environmentId === environmentId && entry.id === deliverablesProjectId,
  );
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const readable = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  if (!project || !readable) {
    return (
      <main className="m-auto flex flex-col items-center gap-3 px-4">
        <p role="status" className="text-sm text-muted-foreground">
          项目未连接，或当前环境没有读取成果的权限。
        </p>
        <Button variant="outline" render={<Link to="/" />}>
          返回项目
        </Button>
      </main>
    );
  }
  return (
    <ProjectDeliverablesPage
      key={JSON.stringify([environmentId, project.id, item])}
      project={project}
      rootThreadId={config?.settings.projectCoordinators?.[project.id]?.rootThreadId}
      initialSelection={item}
    />
  );
}
