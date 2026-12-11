import { createFileRoute, redirect, useLocation, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import { HostedEmptyState } from "../components/HostedEmptyState";
import { CoreWelcomePage } from "../components/onboarding/CoreWelcomePage";
import { useScratchProject } from "../hooks/useScratchProject";
import { useOpenProjectMain } from "../hooks/useCoreProject";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";

const decodeEnvironmentId = Schema.decodeOption(EnvironmentId);

export const Route = createFileRoute("/welcome")({
  beforeLoad: ({ context }) => {
    const { authGateState } = context;
    if (authGateState.status !== "authenticated" && authGateState.status !== "hosted-static") {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  component: WelcomeRouteView,
});

function WelcomeRouteView() {
  const navigate = useNavigate();
  const openProject = useOpenProjectMain(true);
  const { startScratchThread } = useScratchProject();
  const { authGateState } = Route.useRouteContext();
  const hash = useLocation({ select: (location) => location.hash });
  // A ChatGPT sign-in returns here with the computer it set up.
  const resumeEnvironmentId = hash.startsWith("agents:")
    ? Option.getOrUndefined(decodeEnvironmentId(hash.slice("agents:".length)))
    : undefined;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments, isReady } = useEnvironments();
  // Trust the id only once the catalog has it; an unknown computer falls back to this one.
  const waitingForCatalog =
    !isReady && (resumeEnvironmentId !== undefined || primaryEnvironmentId === null);
  const resumeKnown =
    resumeEnvironmentId !== undefined &&
    environments.some((environment) => environment.environmentId === resumeEnvironmentId);
  const hosted = authGateState.status === "hosted-static";
  const environmentId =
    (resumeKnown ? resumeEnvironmentId : undefined) ??
    primaryEnvironmentId ??
    (hosted ? environments[0]?.environmentId : undefined);
  // The root can remount this pending outlet after navigation; do not reopen setup.
  const isWelcomeRoute = useLocation({ select: (location) => location.pathname === "/welcome" });
  const [dismissed, setDismissed] = useState(false);
  if (waitingForCatalog || !isWelcomeRoute || dismissed) return null;
  if (environmentId == null) return hosted ? <HostedEmptyState /> : null;
  return (
    <CoreWelcomePage
      key={environmentId}
      environmentId={environmentId}
      onDone={async (project) => {
        if (project === "standalone") {
          if (!(await startScratchThread(environmentId, { replace: true }))) return false;
        } else if (project) {
          if (!(await openProject(project))) return false;
        } else {
          await navigate({ to: "/", replace: true });
        }
        setDismissed(true);
      }}
    />
  );
}
