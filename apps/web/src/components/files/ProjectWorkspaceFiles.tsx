import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  CORE_PROJECT_ARTIFACTS_DIRECTORY,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import {
  fileBasename,
  isHostPath,
  normalizeProjectPathForComparison,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";
import * as Schema from "effect/Schema";
import {
  Columns2Icon,
  EllipsisIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  Globe2Icon,
  ImageIcon,
  LinkIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  PresentationIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { CommandPaletteContent } from "~/components/CommandPaletteContent";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import {
  CommandDialog,
  CommandDialogPopup,
  CommandGroup,
  CommandItem,
  CommandList,
} from "~/components/ui/command";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { translateWebSource } from "~/i18n/messages";
import { useI18n } from "~/i18n/WebI18nContext";
import { cn } from "~/lib/utils";
import { useThreadShellsForProjectRefs } from "~/state/entities";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { fileBreadcrumbChildren, joinHostPath } from "./filePath";
import { useProjectEntriesQuery, useProjectFilePickerQuery } from "./projectFilesQueryState";
import { ContextEntryItem, ContextEntryList, type ContextLayout } from "./ProjectContextEntries";
import { ProjectContextToolbar } from "./ProjectContextToolbar";
import {
  contextFileOrder,
  matchContextFiles,
  useContextInventory,
  type ContextFile,
  type ContextFileSort,
} from "./projectContextInventory";

interface ProjectWorkspaceFilesProps {
  readonly view: "context" | "views";
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly workspaceRoot: string;
  readonly projectRoot?: string | undefined;
  readonly visible?: boolean | undefined;
  readonly workspaceMutationId?: string | null | undefined;
  readonly additionalFolders: readonly string[];
  readonly onOpenFile: (path: string) => void;
  readonly onOpenBrowser?: (() => void) | undefined;
  readonly onBrowseFiles: () => void;
}

const pinSchema = Schema.Array(Schema.NonEmptyString);
const contextPreferences = Schema.Struct({
  layout: Schema.Literals(["grid", "icons", "list"]),
  sort: Schema.Literals(["name", "modified"]),
  filter: Schema.Literals(["all", "images", "documents", "artifacts", "links"]),
});
const defaultContextPreferences: typeof contextPreferences.Type = {
  layout: "list",
  sort: "name",
  filter: "all",
};
const cardGrid = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-2";
const cardStyle =
  "min-w-0 rounded-xl border border-border/70 bg-card hover:border-border hover:bg-accent/35";
const focusStyle =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const headingStyle = "text-sm font-semibold text-foreground";
const folderPageSize = 50;

function fileAppearance(path: string) {
  if (/\.(url|webloc|website)$/i.test(path))
    return { Icon: LinkIcon, color: "bg-info/10 text-info" };
  const kind = filePreviewKind({ name: path });
  if (kind === "xlsx" || kind === "ods" || /\.(csv|tsv)$/i.test(path)) {
    return { Icon: FileSpreadsheetIcon, color: "bg-success/10 text-success" };
  }
  if (kind === "pdf") return { Icon: FileTextIcon, color: "bg-destructive/10 text-destructive" };
  if (kind === "pptx" || kind === "odp")
    return { Icon: PresentationIcon, color: "bg-warning/12 text-warning" };
  if (["docx", "odt", "rtf", "epub", "markdown"].includes(kind)) {
    return { Icon: FileTextIcon, color: "bg-info/10 text-info" };
  }
  if (kind === "image") return { Icon: ImageIcon, color: "bg-info/10 text-info" };
  return { Icon: FileIcon, color: "bg-muted text-muted-foreground" };
}

function distinctFolders(paths: readonly string[]) {
  const seen = new Set<string>();
  return paths.filter((path) => {
    const key = normalizeProjectPathForComparison(path);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function folderName(path: string, roots: readonly string[]) {
  const name = fileBasename(path);
  return roots.some((other) => other !== path && fileBasename(other) === name) ? path : name;
}

function fileTargets(
  cwd: string,
  relativePath: string,
  workspaceRoot: string,
  outputs: readonly string[],
) {
  const absolutePath = joinHostPath(cwd, relativePath);
  const openPath = cwd === workspaceRoot ? relativePath : absolutePath;
  // A generated file belongs to its producing checkout, even when another project chat opens the pin.
  const pinPath = outputs.some((root) => workspaceRelativeFilePath(absolutePath, root) !== null)
    ? absolutePath
    : openPath;
  return { openPath, pinPath };
}

function SourceSelect(props: {
  sources: readonly string[];
  source: string;
  onChange: (source: string) => void;
}) {
  const { locale } = useI18n();
  if (props.sources.length < 2) return null;
  return (
    <select
      aria-label={translateWebSource(locale, "Source folders")}
      value={props.source}
      className="h-7 max-w-40 min-w-0 truncate rounded-md border border-border/65 bg-background px-1.5 text-xs text-muted-foreground focus-visible:outline-ring"
      onChange={(event) => props.onChange(event.currentTarget.value)}
    >
      {props.sources.map((source) => (
        <option key={source} value={source}>
          {folderName(source, props.sources)}
        </option>
      ))}
    </select>
  );
}

function FilePin(props: { path: string; pinned: boolean; onPin: () => void }) {
  const { locale } = useI18n();
  const action = translateWebSource(
    locale,
    props.pinned ? "Remove from custom views" : "Pin to custom views",
  );
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={`${action} · ${props.path}`}
            onClick={props.onPin}
          />
        }
      >
        {props.pinned ? <PinOffIcon aria-hidden /> : <PinIcon aria-hidden />}
      </TooltipTrigger>
      <TooltipPopup>{action}</TooltipPopup>
    </Tooltip>
  );
}

function PinnedFileCard(props: { path: string; onOpen: () => void; onRemove: () => void }) {
  const { locale } = useI18n();
  const { path } = props;
  const name = fileBasename(path);
  const parent = path.length > name.length ? path.slice(0, -(name.length + 1)) : "";
  const format = name.match(/\.([\p{L}\d]{1,12})$/u)?.[1]?.toUpperCase();
  const detail = [format, parent].filter(Boolean).join(" · ") || translateWebSource(locale, "File");
  const { Icon, color } = fileAppearance(path);
  return (
    <div className={cn(cardStyle, "flex items-center pr-1")}>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={name}
              onClick={props.onOpen}
              className={cn(
                focusStyle,
                "flex min-h-15 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl p-2.5 text-left",
              )}
            />
          }
        >
          <span className={cn("grid size-8.5 shrink-0 place-items-center rounded-lg", color)}>
            <Icon aria-hidden className="size-4.5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span dir="auto" className="truncate text-sm font-medium">
              {name}
            </span>
            <span dir="auto" className="truncate text-xs text-muted-foreground">
              {detail}
            </span>
          </span>
        </TooltipTrigger>
        <TooltipPopup>{path}</TooltipPopup>
      </Tooltip>
      <FilePin path={path} pinned onPin={props.onRemove} />
    </div>
  );
}

function FolderDisclosure(props: {
  name: string;
  path: string;
  layout: ContextLayout;
  defaultOpen?: boolean;
  onBrowse?: () => void;
  detail?: string | undefined;
  children: ReactNode;
}) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(props.defaultOpen ?? false);
  const Icon = open ? FolderOpenIcon : FolderIcon;
  const browseLabel = translateWebSource(locale, "Browse files");
  return (
    <ContextEntryItem
      layout={props.layout}
      name={props.name}
      path={props.path}
      kind="directory"
      expanded={open}
      detail={props.detail}
      onOpen={() => setOpen(!open)}
      icon={
        <Icon
          className={cn(
            "shrink-0 text-warning",
            props.layout === "list" || open ? "size-4" : "size-6",
          )}
          aria-hidden
        />
      }
      aside={
        props.onBrowse && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={`${browseLabel} · ${props.path}`}
                  onClick={props.onBrowse}
                />
              }
            >
              <FolderOpenIcon aria-hidden />
            </TooltipTrigger>
            <TooltipPopup>{browseLabel}</TooltipPopup>
          </Tooltip>
        )
      }
    >
      {props.children}
    </ContextEntryItem>
  );
}

interface WorkspaceFileTree {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
  readonly outputFolders: readonly string[];
  readonly outputFolderKeys: ReadonlySet<string>;
  readonly pins: readonly string[];
  readonly revision: string | null | undefined;
  readonly layout: ContextLayout;
  readonly sort: ContextFileSort;
  readonly dateFormat: Intl.DateTimeFormat;
  readonly onSetPin: (path: string, pin: boolean) => void;
  readonly onOpenFile: (path: string) => void;
}

function ContextFileItem({
  tree,
  cwd,
  path,
  label,
  detail,
  modifiedAt,
}: {
  tree: WorkspaceFileTree;
  cwd: string;
  path: string;
  label: string;
  detail?: string | undefined;
  modifiedAt?: number | undefined;
}) {
  const { openPath, pinPath } = fileTargets(cwd, path, tree.workspaceRoot, tree.outputFolders);
  const existingPin = tree.pins.includes(openPath) ? openPath : pinPath;
  const pinned = tree.pins.includes(existingPin);
  const { Icon, color } = fileAppearance(path);
  const date =
    tree.sort === "modified" && modifiedAt !== undefined ? tree.dateFormat.format(modifiedAt) : "";
  return (
    <ContextEntryItem
      layout={tree.layout}
      kind="file"
      name={label}
      path={joinHostPath(cwd, path)}
      detail={[detail, date].filter(Boolean).join(" · ")}
      onOpen={() => tree.onOpenFile(openPath)}
      icon={
        <span
          className={cn(
            "grid shrink-0 place-items-center",
            color,
            tree.layout === "list" ? "size-5 rounded" : "size-8 rounded-lg",
          )}
        >
          <Icon className={tree.layout === "list" ? "size-3.5" : "size-5"} aria-hidden />
        </span>
      }
      aside={
        <FilePin
          path={openPath}
          pinned={pinned}
          onPin={() => tree.onSetPin(existingPin, !pinned)}
        />
      }
    />
  );
}

function MoreContextEntries({
  total,
  limit,
  onMore,
}: {
  total: number;
  limit: number;
  onMore: () => void;
}) {
  const { t } = useI18n();
  if (total <= limit) return null;
  return (
    <li className="col-span-full">
      <Button size="compact" variant="ghost-muted" onClick={onMore}>
        {t("chatResidual.showMore", { count: Math.min(folderPageSize, total - limit) })}
      </Button>
    </li>
  );
}

function FileStatus({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
      {children}
    </p>
  );
}

function DirectoryFiles(props: {
  tree: WorkspaceFileTree;
  cwd: string;
  directory: string;
  generated?: boolean;
}) {
  const { t, locale } = useI18n();
  const { tree, cwd, directory, generated } = props;
  const listing = useProjectEntriesQuery(
    tree.environmentId,
    cwd,
    directory,
    tree.revision,
    tree.sort === "modified",
  );
  const [limit, setLimit] = useState(folderPageSize);
  const empty =
    generated && !directory.includes("/")
      ? translateWebSource(locale, "No generated files yet.")
      : t("files.breadcrumb.emptyFolder");
  if (listing.error) return <FileStatus>{listing.error}</FileStatus>;
  if (!listing.data) return <FileStatus>{translateWebSource(locale, "Loading files…")}</FileStatus>;
  const pathKey = (path: string) => normalizeProjectPathForComparison(joinHostPath(cwd, path));
  if (generated && directory === "") {
    const output = listing.data.entries.find(
      (entry) =>
        entry.kind === "directory" &&
        pathKey(entry.path) === pathKey(CORE_PROJECT_ARTIFACTS_DIRECTORY),
    );
    return output ? (
      <DirectoryFiles {...props} directory={output.path} />
    ) : (
      <FileStatus>{empty}</FileStatus>
    );
  }
  const children = fileBreadcrumbChildren(listing.data.entries, directory).filter(
    (entry) =>
      generated || entry.kind !== "directory" || !tree.outputFolderKeys.has(pathKey(entry.path)),
  );
  if (!children.length) return <FileStatus>{empty}</FileStatus>;
  if (tree.sort === "modified") {
    const compare = contextFileOrder(tree.sort, locale);
    children.sort((a, b) => (a.kind === b.kind ? compare(a, b) : a.kind === "directory" ? -1 : 1));
  }
  return (
    <ContextEntryList layout={tree.layout}>
      {children.slice(0, limit).map((entry) =>
        entry.kind === "directory" ? (
          <FolderDisclosure
            key={entry.path}
            layout={tree.layout}
            name={entry.label}
            path={joinHostPath(cwd, entry.path)}
            detail={
              tree.sort === "modified" && entry.modifiedAt !== undefined
                ? tree.dateFormat.format(entry.modifiedAt)
                : undefined
            }
          >
            <DirectoryFiles {...props} directory={entry.path} />
          </FolderDisclosure>
        ) : (
          <ContextFileItem key={entry.path} tree={tree} cwd={cwd} {...entry} />
        ),
      )}
      <MoreContextEntries
        total={children.length}
        limit={limit}
        onMore={() => setLimit(limit + folderPageSize)}
      />
    </ContextEntryList>
  );
}

function ContextMatches({
  files,
  tree,
  pending,
}: {
  files: readonly ContextFile[];
  tree: WorkspaceFileTree;
  pending: boolean;
}) {
  const { locale } = useI18n();
  const [limit, setLimit] = useState(folderPageSize);
  if (!files.length) {
    return (
      <FileStatus>
        {translateWebSource(locale, pending ? "Loading files…" : "No matching files.")}
      </FileStatus>
    );
  }
  return (
    <ContextEntryList layout={tree.layout}>
      {files.slice(0, limit).map((file) => (
        <ContextFileItem
          key={file.absolutePath}
          tree={tree}
          {...file}
          detail={
            file.cwd === tree.workspaceRoot
              ? file.path.includes("/")
                ? file.path.slice(0, file.path.lastIndexOf("/"))
                : undefined
              : file.absolutePath.slice(0, -(file.label.length + 1))
          }
        />
      ))}
      <MoreContextEntries
        total={files.length}
        limit={limit}
        onMore={() => setLimit(limit + folderPageSize)}
      />
    </ContextEntryList>
  );
}

function ContextFiles(
  props: ProjectWorkspaceFilesProps & {
    sources: readonly string[];
    checkouts: readonly string[];
    outputFolders: readonly string[];
    pins: readonly string[];
    latestProjectCompletion: string | null;
    onSetPin: (path: string, pin: boolean) => void;
  },
) {
  const { locale } = useI18n();
  const tx = (source: string) => translateWebSource(locale, source);
  const projectKey = scopedProjectKey({
    environmentId: props.threadRef.environmentId,
    projectId: props.projectId,
  });
  const [prefs, setPrefs] = useLocalStorage(
    `t3:project-context-view:v1:${projectKey}`,
    defaultContextPreferences,
    contextPreferences,
  );
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = () => setRefreshCount((count) => count + 1);
  const visible = props.visible !== false;
  useLiveRefresh(refresh, {
    enabled: visible,
    key: `project-workspace-files:${projectKey}:${props.workspaceRoot}`,
    intervalMs: 15_000,
  });
  const tree: WorkspaceFileTree = {
    environmentId: props.threadRef.environmentId,
    workspaceRoot: props.workspaceRoot,
    outputFolders: props.outputFolders,
    outputFolderKeys: new Set(props.outputFolders.map(normalizeProjectPathForComparison)),
    pins: props.pins,
    revision: visible
      ? JSON.stringify([props.workspaceMutationId, props.latestProjectCompletion, refreshCount])
      : undefined,
    layout: prefs.layout,
    sort: prefs.sort,
    dateFormat: new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }),
    onSetPin: props.onSetPin,
    onOpenFile: props.onOpenFile,
  };
  const filtering = query.trim() !== "" || prefs.filter !== "all";
  const { inventory, more, pending } = useContextInventory(
    {
      environmentId: tree.environmentId,
      sources: props.sources,
      checkouts: props.checkouts,
      revision: tree.revision,
      includeModifiedAt: filtering && prefs.sort === "modified",
    },
    visible && (menuOpen || filtering),
    query,
  );
  const matches = filtering
    ? matchContextFiles(
        inventory.files,
        more.files,
        tree.outputFolders,
        query,
        prefs.filter,
        prefs.sort,
        locale,
      )
    : null;
  const frame = cn(
    "rounded-xl",
    prefs.layout === "list" && "border border-border/70 bg-card p-1.5",
  );
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ProjectContextToolbar
        query={query}
        onQueryChange={setQuery}
        layout={prefs.layout}
        onLayoutChange={(layout) => setPrefs((current) => ({ ...current, layout }))}
        sort={prefs.sort}
        onSortChange={(sort) => setPrefs((current) => ({ ...current, sort }))}
        filter={prefs.filter}
        onFilterChange={(filter) => setPrefs((current) => ({ ...current, filter }))}
        counts={inventory.pending ? null : inventory.counts}
        truncated={inventory.partial}
        onInventoryRequest={setMenuOpen}
      />
      <section aria-label={tx("Source files")} className="space-y-2">
        <div className="flex flex-wrap items-center gap-1">
          <h3 className={cn(headingStyle, "mr-auto")}>{tx("Source files")}</h3>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={tx("File actions")}
                  title={tx("File actions")}
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={refresh}>
                <RefreshIcon />
                {tx("Refresh files")}
              </MenuItem>
              <MenuItem onClick={props.onBrowseFiles}>
                <FolderOpenIcon />
                {tx("Browse files")}
              </MenuItem>
              {props.onOpenBrowser && (
                <MenuItem onClick={props.onOpenBrowser}>
                  <Globe2Icon />
                  {tx("Open browser")}
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
        </div>
        <div className={cn(frame, "max-h-[48dvh] min-w-0 overflow-y-auto")}>
          {matches && <ContextMatches files={matches.sources} tree={tree} pending={pending} />}
          <div hidden={matches !== null}>
            <ContextEntryList layout={tree.layout}>
              {props.sources.map((folder) => (
                <FolderDisclosure
                  key={folder}
                  layout={tree.layout}
                  name={
                    folder === props.workspaceRoot && props.projectName
                      ? props.projectName
                      : folderName(folder, props.sources)
                  }
                  path={folder}
                  defaultOpen={folder === props.workspaceRoot}
                  {...(folder === props.workspaceRoot
                    ? {}
                    : { onBrowse: () => props.onOpenFile(folder) })}
                >
                  <DirectoryFiles tree={tree} cwd={folder} directory="" />
                </FolderDisclosure>
              ))}
            </ContextEntryList>
          </div>
        </div>
      </section>
      <section aria-label={tx("Generated files")} className="space-y-2">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <h3 className={headingStyle}>{tx("Generated files")}</h3>
          <span className="truncate font-mono text-xs text-muted-foreground">
            {CORE_PROJECT_ARTIFACTS_DIRECTORY}/
          </span>
        </div>
        <div className={frame}>
          {matches && <ContextMatches files={matches.outputs} tree={tree} pending={pending} />}
          <div hidden={matches !== null}>
            {props.checkouts.length === 1 ? (
              <DirectoryFiles tree={tree} cwd={props.workspaceRoot} directory="" generated />
            ) : (
              <ContextEntryList layout={tree.layout}>
                {props.checkouts.map((folder) => (
                  <FolderDisclosure
                    key={folder}
                    layout={tree.layout}
                    name={folderName(folder, props.checkouts)}
                    path={folder}
                    defaultOpen={folder === props.workspaceRoot}
                  >
                    <DirectoryFiles tree={tree} cwd={folder} directory="" generated />
                  </FolderDisclosure>
                ))}
              </ContextEntryList>
            )}
          </div>
        </div>
      </section>
      {[...new Set([...inventory.errors, ...more.errors])].map((error) => (
        <FileStatus key={error}>{error}</FileStatus>
      ))}
      {filtering && inventory.truncatedSources.length > 0 && (
        <FileStatus>
          {tx("Some folders are only partially indexed. Refine your search to find more files.")}
        </FileStatus>
      )}
    </div>
  );
}

function PinFileDialog(props: {
  environmentId: EnvironmentId;
  sources: readonly string[];
  workspaceRoot: string;
  outputFolders: readonly string[];
  pins: readonly string[];
  onPin: (path: string) => void;
  onClose: () => void;
}) {
  const { locale, t } = useI18n();
  const [selection, setSelection] = useState(props.workspaceRoot);
  const source = props.sources.includes(selection) ? selection : props.workspaceRoot;
  const [query, setQuery] = useState("");
  const result = useProjectFilePickerQuery(props.environmentId, source, query, 40);
  const files = result.entries.filter((entry) => entry.kind === "file");
  const label = translateWebSource(locale, "Pin a file");
  return (
    <CommandDialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <CommandDialogPopup
        aria-label={label}
        className="overflow-hidden"
        onBackdropPointerDown={props.onClose}
      >
        {props.sources.length > 1 && (
          <div className="flex items-center gap-2 border-b border-border/60 px-4 py-2">
            <FolderIcon className="size-4 text-icon-muted" aria-hidden="true" />
            <SourceSelect sources={props.sources} source={source} onChange={setSelection} />
          </div>
        )}
        <CommandPaletteContent
          aria-label={label}
          value={query}
          mode="none"
          onValueChange={setQuery}
          inputProps={{ placeholder: t("filePicker.search"), "aria-label": t("filePicker.search") }}
          footerActionLabel={label}
        >
          {files.length ? (
            <CommandList>
              <CommandGroup>
                {files.map((file) => {
                  const { openPath, pinPath } = fileTargets(
                    source,
                    file.path,
                    props.workspaceRoot,
                    props.outputFolders,
                  );
                  const pinned = props.pins.includes(pinPath) || props.pins.includes(openPath);
                  const { Icon, color } = fileAppearance(file.path);
                  return (
                    <CommandItem
                      key={pinPath}
                      value={file.path}
                      disabled={pinned}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => props.onPin(pinPath)}
                    >
                      <span
                        className={cn("grid size-7 shrink-0 place-items-center rounded-md", color)}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{fileBasename(file.path)}</span>
                        <span className="truncate text-xs text-muted-foreground">{file.path}</span>
                      </span>
                      {pinned && (
                        <PinIcon
                          className="size-3.5 text-icon-muted"
                          aria-label={translateWebSource(locale, "Pinned files")}
                        />
                      )}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          ) : (
            <p role="status" className="py-8 text-center text-sm text-muted-foreground">
              {result.error ??
                (result.isPending
                  ? t("filePicker.searching")
                  : t(query.trim() ? "filePicker.noMatches" : "filePicker.empty"))}
            </p>
          )}
        </CommandPaletteContent>
      </CommandDialogPopup>
    </CommandDialog>
  );
}

function ScopedProjectFiles(props: ProjectWorkspaceFilesProps & { storageKey: string }) {
  const { locale } = useI18n();
  const tx = (source: string) => translateWebSource(locale, source);
  const [pins, setPins] = useLocalStorage(props.storageKey, [], pinSchema);
  const [choosingFile, setChoosingFile] = useState(false);
  const threads = useThreadShellsForProjectRefs([
    {
      environmentId: props.threadRef.environmentId,
      projectId: props.projectId,
    },
  ]);
  const projectFolders = [props.workspaceRoot, props.projectRoot ?? props.workspaceRoot];
  const checkouts = distinctFolders([
    ...projectFolders,
    ...threads.flatMap((thread) =>
      thread.worktreePath && !thread.deletedAt ? [thread.worktreePath] : [],
    ),
  ]);
  const outputFolders = checkouts.map((root) =>
    joinHostPath(root, CORE_PROJECT_ARTIFACTS_DIRECTORY),
  );
  const sources = distinctFolders([...projectFolders, ...props.additionalFolders]).filter(
    (folder) => !outputFolders.some((output) => workspaceRelativeFilePath(folder, output) !== null),
  );
  const setPin = (path: string, pin: boolean) => {
    setPins((current) =>
      pin
        ? current.includes(path)
          ? current
          : [...current, path]
        : current.filter((entry) => entry !== path),
    );
  };
  if (props.view === "context") {
    // Child chats can mutate a shared checkout without producing a mutation on the current thread.
    const latestProjectCompletion = threads.reduce<string | null>((latest, thread) => {
      const completed = thread.latestRun?.completedAt;
      return completed && (!latest || completed > latest) ? completed : latest;
    }, null);
    return (
      <ContextFiles
        {...props}
        sources={sources}
        checkouts={checkouts}
        outputFolders={outputFolders}
        pins={pins}
        onSetPin={setPin}
        latestProjectCompletion={latestProjectCompletion}
      />
    );
  }
  const visiblePins = pins.filter(
    (path) =>
      !isHostPath(path) ||
      [...sources, ...outputFolders].some((root) => workspaceRelativeFilePath(path, root) !== null),
  );
  const choose = (
    <Button size="sm" variant="outline" onClick={() => setChoosingFile(true)}>
      <PlusIcon aria-hidden="true" />
      {tx("Pin a file")}
    </Button>
  );
  return (
    <>
      {visiblePins.length ? (
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className={headingStyle}>{tx("Pinned files")}</h3>
            {choose}
          </div>
          <div className={cardGrid}>
            {visiblePins.map((path) => (
              <PinnedFileCard
                key={path}
                path={path}
                onOpen={() =>
                  props.onOpenFile(
                    isHostPath(path)
                      ? (workspaceRelativeFilePath(path, props.workspaceRoot) ?? path)
                      : path,
                  )
                }
                onRemove={() => setPin(path, false)}
              />
            ))}
          </div>
        </section>
      ) : (
        <Empty size="compact" className="h-full">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Columns2Icon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle className="mt-3">{tx("No custom views yet")}</EmptyTitle>
            <EmptyDescription>{tx("Pin project files for quick access.")}</EmptyDescription>
          </EmptyHeader>
          {choose}
        </Empty>
      )}
      {choosingFile && (
        <PinFileDialog
          environmentId={props.threadRef.environmentId}
          sources={sources}
          workspaceRoot={props.workspaceRoot}
          outputFolders={outputFolders}
          pins={pins}
          onClose={() => setChoosingFile(false)}
          onPin={(path) => {
            setPin(path, true);
            setChoosingFile(false);
          }}
        />
      )}
    </>
  );
}

export function ProjectWorkspaceFiles(props: ProjectWorkspaceFilesProps) {
  const { locale, t } = useI18n();
  const { canReadFiles, isPending, error } = useFilesystemReadAccess(props.threadRef.environmentId);
  if (!canReadFiles || !props.workspaceRoot) {
    const message = !props.workspaceRoot
      ? t("filePicker.openProject")
      : (error ??
        translateWebSource(
          locale,
          isPending ? "Loading files…" : "This connection cannot read host files.",
        ));
    return (
      <div className="space-y-3 p-4">
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
        {props.view === "context" && props.onOpenBrowser && (
          <Button size="compact" variant="ghost" onClick={props.onOpenBrowser}>
            <Globe2Icon aria-hidden="true" />
            {translateWebSource(locale, "Open browser")}
          </Button>
        )}
      </div>
    );
  }
  const key = scopedProjectKey({
    projectId: props.projectId,
    environmentId: props.threadRef.environmentId,
  });
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4">
      <ScopedProjectFiles key={key} {...props} storageKey={`t3:project-workspace-pins:v1:${key}`} />
    </div>
  );
}
