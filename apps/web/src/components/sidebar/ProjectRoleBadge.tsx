import { projectMainTitle } from "../../projectMainTitle";
import { GitBranchIcon, MessagesSquareIcon, SplitIcon } from "lucide-react";
import { CoreMark } from "../CoreMark";
import { cn } from "../../lib/utils";

export type ProjectRole = "main" | "task" | "branch" | "conversation" | null | undefined;

const roles = {
  main: {
    label: "主会话",
    Icon: CoreMark,
    className: "bg-foreground text-background",
  },
  task: {
    label: "子对话",
    Icon: GitBranchIcon,
    className: "bg-approval-surface text-approval-foreground",
  },
  branch: {
    label: "分支",
    Icon: SplitIcon,
    className: "bg-approval-surface text-approval-foreground",
  },
  conversation: {
    label: "项目子对话",
    Icon: MessagesSquareIcon,
    className: "bg-approval-surface text-approval-foreground",
  },
  standalone: {
    label: "独立对话",
    Icon: MessagesSquareIcon,
    className: "bg-muted text-muted-foreground",
  },
} as const;

export function ProjectRoleBadge({
  role,
  projectName,
  className,
}: {
  role: ProjectRole;
  projectName?: string | undefined;
  className?: string;
}) {
  const { label, Icon, className: tone } = roles[role ?? "standalone"];
  return (
    <span
      data-project-role={role ?? "standalone"}
      className={cn(
        "inline-flex h-5 min-w-0 max-w-full items-center gap-1 rounded-full px-2 text-2xs font-medium",
        tone,
        className,
      )}
    >
      <Icon className="size-3" aria-hidden />
      <span className="truncate">
        {role === "main" && projectName ? projectMainTitle(projectName) : label}
      </span>
    </span>
  );
}
