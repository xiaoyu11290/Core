import { useRef, useState } from "react";
import { fileBasename } from "@t3tools/shared/path";
import { FolderIcon, FolderPlusIcon, XIcon } from "lucide-react";
import { AuthOrchestrationOperateScope, MAX_ADDITIONAL_PROJECT_FOLDERS } from "@t3tools/contracts";

import { desktopLocalBackendId } from "~/connection/desktopLocal";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { readLocalApi } from "~/localApi";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import type { Project } from "~/types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export function ProjectFoldersDialog({
  project,
  canRename = true,
  onClose,
}: {
  project: Project;
  canRename?: boolean;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const tx = (message: string) => translateWebSource(locale, message);
  const [title, setTitle] = useState(project.title);
  const [primary, setPrimary] = useState(project.workspaceRoot);
  const [folders, setFolders] = useState(() => [
    project.workspaceRoot,
    ...(project.additionalFolders ?? []),
  ]);
  const [pathEntry, setPathEntry] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"pick" | "save" | null>(null);
  const actionInFlight = useRef(false);
  const canEdit = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environment = environments.find((item) => item.environmentId === project.environmentId);
  const editorAvailable = environment?.serverConfig?.availableEditors.includes("file-manager");
  const desktopBackend = environment ? desktopLocalBackendId(environment.entry.target) : null;
  const canPickLocally =
    window.desktopBridge !== undefined &&
    (desktopBackend !== null ||
      (project.environmentId === primaryEnvironmentId &&
        !(
          navigator.platform.startsWith("Win") &&
          environment?.serverConfig?.environment.platform.os === "linux"
        )));
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    label: tx("Could not save project"),
    reportFailure: true,
  });
  const openFolder = useAtomCommand(shellEnvironment.openInEditor, {
    label: tx("Could not open folder"),
    reportFailure: true,
  });
  const additionalFolders = folders.filter((folder) => folder !== primary);
  const originalFolders = project.additionalFolders ?? [];
  const folderChanged =
    primary !== project.workspaceRoot ||
    additionalFolders.length !== originalFolders.length ||
    additionalFolders.some((folder, index) => folder !== originalFolders[index]);
  const nextTitle = title.trim();
  const titleChanged = canRename && nextTitle !== project.title;
  const changed = folderChanged || titleChanged;
  const canAdd = folders.length <= MAX_ADDITIONAL_PROJECT_FOLDERS;

  const addFolder = (value: string) => {
    const folder = value.trim();
    if (!folder || !canAdd) return;
    if (folders.includes(folder)) {
      setFolderError(tx("This folder is already in the project."));
      return;
    }
    setFolders([...folders, folder]);
    setPathEntry(null);
    setFolderError(null);
  };
  const pickFolder = async () => {
    if (actionInFlight.current) return;
    const api = readLocalApi();
    if (!canPickLocally || !api) {
      setPathEntry("");
      return;
    }
    actionInFlight.current = true;
    setBusy("pick");
    setFolderError(null);
    try {
      const path = await api.dialogs.pickFolder({
        initialPath: primary,
        ...(desktopBackend ? { targetEnvironmentId: desktopBackend } : {}),
      });
      if (path) addFolder(path);
    } catch {
      setPathEntry("");
    } finally {
      actionInFlight.current = false;
      setBusy(null);
    }
  };
  const save = async () => {
    if (!canEdit || !nextTitle || !changed || actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy("save");
    try {
      const result = await updateProject({
        environmentId: project.environmentId,
        input: {
          projectId: project.id,
          ...(titleChanged ? { title: nextTitle } : {}),
          ...(folderChanged ? { additionalFolders } : {}),
          ...(primary !== project.workspaceRoot ? { workspaceRoot: primary } : {}),
        },
      });
      if (result._tag === "Success") onClose();
    } finally {
      actionInFlight.current = false;
      setBusy(null);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{tx(canRename ? "Edit project" : "Edit project folders")}</DialogTitle>
          <DialogDescription className="sr-only">
            {tx("Manage the folders linked to this project.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {canRename && (
            <label className="grid gap-1.5 text-sm font-medium">
              {t("projectSettings.projectName")}
              <Input
                value={title}
                onChange={(event) => setTitle(event.currentTarget.value)}
                disabled={!canEdit || !!busy}
              />
            </label>
          )}
          <div className="space-y-2">
            <div className="text-sm font-medium">{tx("Source folders")}</div>
            <ul className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border/70">
              {folders.map((folder) => {
                const name = fileBasename(folder);
                const label = (
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{name}</span>
                    {name !== folder && (
                      <span className="block truncate text-xs text-muted-foreground">{folder}</span>
                    )}
                  </span>
                );
                return (
                  <li key={folder} className="flex min-h-12 items-center gap-2 px-2 py-1.5">
                    <FolderIcon
                      aria-hidden
                      className="ms-1 size-4 shrink-0 text-muted-foreground"
                    />
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          editorAvailable && canEdit ? (
                            <button
                              type="button"
                              className="min-w-0 flex-1 rounded px-1 py-1 text-left hover:bg-muted focus-visible:outline-ring"
                              onClick={() =>
                                void openFolder({
                                  environmentId: project.environmentId,
                                  input: { cwd: folder, editor: "file-manager" },
                                })
                              }
                            />
                          ) : (
                            <span className="min-w-0 flex-1 px-1" />
                          )
                        }
                      >
                        {label}
                      </TooltipTrigger>
                      <TooltipPopup>{folder}</TooltipPopup>
                    </Tooltip>
                    {folder === primary ? (
                      <Badge variant="outline" className="shrink-0">
                        {tx("Primary folder")}
                      </Badge>
                    ) : (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={!canEdit || !!busy}
                        onClick={() => setPrimary(folder)}
                      >
                        {tx("Make primary")}
                      </Button>
                    )}
                    {folder !== primary && (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        title={tx("Remove folder from project")}
                        aria-label={tx("Remove folder from project") + " · " + folder}
                        disabled={!canEdit || !!busy}
                        onClick={() => {
                          setFolders(folders.filter((item) => item !== folder));
                          setFolderError(null);
                        }}
                      >
                        <XIcon />
                      </Button>
                    )}
                  </li>
                );
              })}
              {canEdit && canAdd && (
                <li className="p-1.5">
                  {pathEntry === null ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!!busy}
                      onClick={() => void pickFolder()}
                    >
                      <FolderPlusIcon />
                      {tx("Add folder")}
                    </Button>
                  ) : (
                    <form
                      className="flex items-center gap-1.5"
                      onSubmit={(event) => {
                        event.preventDefault();
                        addFolder(pathEntry);
                      }}
                    >
                      <Input
                        aria-label={tx("Folder path")}
                        placeholder={tx("Folder path")}
                        value={pathEntry}
                        onChange={(event) => setPathEntry(event.currentTarget.value)}
                      />
                      <Button type="submit" size="sm" disabled={!pathEntry.trim()}>
                        {tx("Add")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setPathEntry(null);
                          setFolderError(null);
                        }}
                      >
                        {t("common.cancel")}
                      </Button>
                    </form>
                  )}
                </li>
              )}
            </ul>
            {folderError && (
              <p role="alert" className="text-xs text-destructive">
                {folderError}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {tx(
                primary !== project.workspaceRoot
                  ? "New work uses the new primary folder. Existing worktrees keep their paths."
                  : "The primary folder is the project’s working directory. Removing a folder only unlinks it.",
              )}
            </p>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            size="sm"
            disabled={!changed || !canEdit || !nextTitle || !!busy}
            onClick={() => void save()}
          >
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
