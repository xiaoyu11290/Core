import { createFileRoute, Link, Navigate, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { useSettingsProjectGroups } from "../components/settings/useSettingsProjectGroups";
import { useCoreProject } from "../hooks/useCoreProject";
import { allReachableShellsLiveAtom } from "../state/shell";
import { buildThreadRouteParams } from "../threadRoutes";
import { Button } from "../components/ui/button";

export const Route = createFileRoute("/projects/$projectKey")({
  beforeLoad: ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  component: ProjectLink,
});

function ProjectLink() {
  const { projectKey } = Route.useParams();
  const groups = useSettingsProjectGroups();
  const ready = useAtomValue(allReachableShellsLiveAtom);
  const group = groups.find(
    (item) =>
      item.projectKey === projectKey ||
      item.memberProjects.some((p) => p.physicalProjectKey === projectKey),
  );
  const member = group?.memberProjects.find((p) => p.physicalProjectKey === projectKey) ?? group;
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const attempted = useRef<string | null>(null);
  const open = useCoreProject(
    (ref) =>
      navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(ref),
        replace: true,
      }),
    setError,
    true,
  );
  const enter = useEffectEvent(() => {
    if (!member || !group) return;
    void open(member.environmentId, member.id, group.projectKey).catch((cause) =>
      setError(String(cause)),
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolve a project bookmark after its environment publishes the project list
  useEffect(() => {
    if (!ready || !member || !group || group.archived || attempted.current === projectKey) return;
    attempted.current = projectKey;
    enter();
  }, [ready, group, member, projectKey]);
  if (group?.archived)
    return <Navigate to="/settings/projects" search={{ project: group.projectKey }} replace />;
  if (!ready || (group && !error)) return null;
  return (
    <main className="m-auto flex flex-col items-center gap-3">
      <p role="alert">{error || "未找到项目，或项目所在环境尚未连接。"}</p>
      <Button render={<Link to="/" />} variant="outline">
        返回项目首页
      </Button>
    </main>
  );
}
