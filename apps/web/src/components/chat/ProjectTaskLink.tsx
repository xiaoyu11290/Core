import {
  coreTaskKeyFromCard,
  EnvironmentId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { ListChecksIcon } from "lucide-react";
import { useRightPanelStore } from "../../rightPanelStore";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { openWorkerOnClick } from "./ProjectWorkerLink";

export function projectTaskHref(root: ScopedThreadRef, id: string) {
  return `/${encodeURIComponent(root.environmentId)}/${encodeURIComponent(root.threadId)}?projectTask=${encodeURIComponent(id)}`;
}

export function readProjectTaskHref(href: string) {
  const match = /^\/([^/?#]+)\/([^/?#]+)\?projectTask=([^&#]+)$/u.exec(href);
  if (!match) return null;
  try {
    const id = decodeURIComponent(match[3]!);
    if (!coreTaskKeyFromCard(id)) return null;
    return {
      root: {
        environmentId: EnvironmentId.make(decodeURIComponent(match[1]!)),
        threadId: ThreadId.make(decodeURIComponent(match[2]!)),
      },
      id,
    };
  } catch {
    return null;
  }
}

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
