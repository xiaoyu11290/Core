import { ArchiveIcon, ArchiveRestoreIcon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { Button } from "../ui/button";

export function ProjectArchiveButton({
  rowId,
  name,
  archived,
  onArchive,
}: {
  rowId: string;
  name: string;
  archived: boolean;
  onArchive: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  const label = t(archived ? "project.unarchiveAction" : "project.archiveAction", { name });
  const Icon = archived ? ArchiveRestoreIcon : ArchiveIcon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            data-sidebar-action-for={rowId}
            aria-label={label}
            disabled={pending}
            onClick={() => {
              setPending(true);
              void onArchive().finally(() => setPending(false));
            }}
          />
        }
      >
        <Icon aria-hidden />
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}
