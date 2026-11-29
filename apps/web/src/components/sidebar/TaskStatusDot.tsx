import "./projectTaskMotion.css";
import { cn } from "../../lib/utils";
import { projectTaskTones } from "./projectTaskState";

type Group = keyof typeof projectTaskTones;

export function TaskStatusDot({
  group,
  animate = false,
  className,
}: {
  group: Group;
  animate?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-project-status-motion={animate ? group : undefined}
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        projectTaskTones[group].dot,
        className,
      )}
    />
  );
}
