import type { ScopedThreadRef } from "@t3tools/contracts";
import { projectTaskHref } from "@t3tools/client-runtime/projectTaskHref";
import { ListChecksIcon } from "lucide-react";
import { useRightPanelStore } from "../../rightPanelStore";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { openWorkerOnClick } from "./ProjectWorkerLink";

export function ProjectTaskLink({
  root,
  host,
  id,
  title,
}: {
  root: ScopedThreadRef;
  host?: ScopedThreadRef | null | undefined;
  id: string;
  title: string;
}) {
  return (
    <ContextChip
      render={
        <a
          href={projectTaskHref(root, id)}
          data-project-task-link
          aria-label={title}
          onClick={(event) => {
            if (host?.environmentId !== root.environmentId || host.threadId !== root.threadId)
              return;
            openWorkerOnClick(event, () =>
              useRightPanelStore.getState().openProjectView(root, "tasks", { id, offset: 0 }),
            );
          }}
        />
      }
      className="gap-1.5 rounded-md bg-accent/70 px-1.5 py-0.5 text-accent-foreground hover:bg-accent"
    >
      <ListChecksIcon aria-hidden="true" />
      <ContextChipLabel>{title}</ContextChipLabel>
    </ContextChip>
  );
}
