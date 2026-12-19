import { getNewProjectPathPreview } from "@t3tools/client-runtime/operations/projects";
import { type EnvironmentId, MAX_ADDITIONAL_PROJECT_FOLDERS } from "@t3tools/contracts";
import { CheckIcon, ChevronDownIcon, FolderIcon, FolderPlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { Input } from "./ui/input";
import { Menu, MenuItem, MenuTrigger, MenuPopup, MenuSeparator } from "./ui/menu";

export function CreateProjectForm({
  environmentId,
  newProjectsRoot,
  isLocal,
  supportsAdditionalFolders,
  supportsInstructions,
  environments,
  changeEnvironment,
  pickFolder,
  onCreate,
  onClose,
  canCreate,
}: {
  environmentId: EnvironmentId;
  newProjectsRoot: string | null;
  isLocal: boolean;
  supportsAdditionalFolders: boolean;
  supportsInstructions: boolean;
  environments: readonly { environmentId: EnvironmentId; label: string }[];
  changeEnvironment: (id: EnvironmentId) => void;
  pickFolder: (initial?: string) => Promise<string | null | undefined>;
  onCreate: (
    name: string,
    folders: readonly string[],
    instructions?: string,
    previewedPath?: string,
  ) => Promise<string | null>;
  onClose: () => void;
  canCreate: boolean;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [folders, setFolders] = useState<readonly string[]>([]);
  const [manual, setManual] = useState<string | null>(null);
  const previewedPath =
    folders.length === 0 && newProjectsRoot && manual === null
      ? name.trim()
        ? getNewProjectPathPreview(newProjectsRoot, name.trim())
        : newProjectsRoot
      : undefined;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const folderLabel = zh ? "源文件夹" : "Source folders";
  const createLabel = zh ? "创建项目" : "Create project";
  const environmentLabel = environments.find((e) => e.environmentId === environmentId)?.label ?? "";
  const sourceLabel = isLocal
    ? zh
      ? "在此电脑上添加文件夹"
      : "Add folders from this computer"
    : zh
      ? `从${environmentLabel}添加文件夹`
      : `Add folders from ${environmentLabel}`;
  const maxFolders = supportsAdditionalFolders ? MAX_ADDITIONAL_PROJECT_FOLDERS + 1 : 1;
  const add = (raw: string) => {
    const value = raw.trim();
    if (!value || folders.length >= maxFolders) return;
    if (folders.includes(value)) {
      setError(zh ? "已经添加了这个文件夹。" : "This folder was already added.");
      return;
    }
    setFolders([...folders, value]);
    setManual(null);
    setError("");
  };
  async function choose() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      const path = await pickFolder(folders.at(-1));
      if (path === undefined) setManual("");
      else if (path) add(path);
    } catch {
      setManual("");
    }
    locked.current = false;
    setBusy(false);
  }
  async function submit() {
    if (locked.current || !canCreate || manual?.trim()) return;
    if (!name.trim()) {
      setError(zh ? "请填写项目名称。" : "Enter a project name.");
      nameInput.current?.focus();
      return;
    }
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const reason = await onCreate(
        name.trim(),
        folders,
        supportsInstructions ? instructions.trim() || undefined : undefined,
        previewedPath,
      );
      if (reason) setError(reason);
      else onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    locked.current = false;
    setBusy(false);
  }
  return (
    <form
      data-create-project
      noValidate
      className="overflow-y-auto bg-popover p-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <header className="mb-4 flex items-center justify-between">
        <h2 id="create-project-title" className="text-xl font-semibold">
          {createLabel}
        </h2>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          type="button"
          disabled={busy}
          onClick={onClose}
          aria-label={zh ? "关闭" : "Close"}
        >
          <XIcon />
        </Button>
      </header>
      <label className="flex h-10 items-stretch rounded-xl border border-input bg-background outline-none focus-within:border-success-foreground">
        <span className="grid w-10 shrink-0 place-items-center border-e border-border/60">
          <FolderIcon className="size-4" aria-hidden />
        </span>
        <input
          autoFocus
          ref={nameInput}
          aria-invalid={!!error && !name.trim()}
          aria-describedby={error && !name.trim() ? "create-project-error" : undefined}
          aria-label={zh ? "项目名称" : "Project name"}
          placeholder={zh ? "项目名称" : "Project name"}
          required
          pattern=".*\S.*"
          maxLength={200}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229))
              e.preventDefault();
          }}
          className="w-full min-w-0 px-3 text-sm outline-none"
          value={name}
          disabled={busy}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError("");
          }}
        />
      </label>
      {supportsInstructions && (
        <div className="mt-4 space-y-1.5">
          <label htmlFor="new-project-instructions" className="text-sm font-medium">
            {zh ? "项目备注（选填）" : "Project instructions (optional)"}
          </label>
          <Textarea
            id="new-project-instructions"
            rows={2}
            maxLength={4000}
            value={instructions}
            disabled={busy}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder={
              zh
                ? "例如，引用材料时注明页码。"
                : "For example, include a page number with each citation."
            }
            aria-describedby="new-project-instructions-help"
          />
          <p id="new-project-instructions-help" className="text-xs text-muted-foreground">
            {zh
              ? "主对话和执行者都会收到，可在项目设置中修改。"
              : "Shared with the main chat and workers. You can edit these in project settings."}
          </p>
        </div>
      )}
      <h3 className="mt-4 mb-2 text-sm font-medium">{folderLabel}</h3>
      <div className="flex min-h-26 flex-col items-center justify-center gap-2 rounded-xl border border-border/80 bg-background p-3">
        <Menu>
          <MenuTrigger
            render={<Button type="button" variant="ghost-muted" size="sm" disabled={busy} />}
          >
            {sourceLabel}
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup>
            {environments.map((environment) => (
              <MenuItem
                key={environment.environmentId}
                onClick={() => {
                  if (environmentId === environment.environmentId) return;
                  setFolders([]);
                  setManual(null);
                  setError("");
                  changeEnvironment(environment.environmentId);
                }}
              >
                {environment.label}
                {environment.environmentId === environmentId && <CheckIcon aria-hidden />}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem disabled={folders.length >= maxFolders} onClick={() => setManual("")}>
              {zh ? "输入文件夹路径" : "Enter folder path"}
            </MenuItem>
          </MenuPopup>
        </Menu>
        {folders.length > 0 && (
          <ul className="max-h-40 w-full overflow-y-auto">
            {folders.map((folder) => (
              <li
                key={folder}
                className="flex items-center gap-2 border-b border-border/50 py-1.5 text-xs"
              >
                <FolderIcon aria-hidden className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 break-all select-text">{folder}</span>
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  type="button"
                  aria-label={(zh ? "移除 " : "Remove ") + folder}
                  disabled={busy}
                  onClick={() => setFolders(folders.filter((f) => f !== folder))}
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {manual !== null ? (
          <div className="flex w-full items-center gap-2">
            <Input
              aria-label={zh ? "文件夹路径" : "Folder path"}
              placeholder={zh ? "输入此环境中的绝对路径" : "Absolute path on this environment"}
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add(manual);
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!manual.trim()}
              onClick={() => add(manual)}
            >
              {zh ? "添加" : "Add"}
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost-muted"
              aria-label={zh ? "取消输入" : "Cancel path"}
              onClick={() => setManual(null)}
            >
              <XIcon />
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            size="sm-pill"
            variant="secondary"
            disabled={busy || folders.length >= maxFolders}
            onClick={() => void choose()}
          >
            <FolderPlusIcon />
            {zh ? "添加" : "Add"}
          </Button>
        )}
      </div>
      {previewedPath && (
        <p className="mt-2 text-xs break-all text-muted-foreground select-text">
          {zh ? "默认保存到 " : "Default location "}
          <bdi dir="ltr">{previewedPath}</bdi>
        </p>
      )}
      {error && (
        <p id="create-project-error" role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <footer className="mt-8 flex justify-end gap-2">
        <Button type="button" variant="ghost-muted" disabled={busy} onClick={onClose}>
          {zh ? "取消" : "Cancel"}
        </Button>
        <Button type="submit" variant="contrast" disabled={!canCreate || busy || !!manual?.trim()}>
          {createLabel}
        </Button>
      </footer>
    </form>
  );
}
