import { useContext, useState } from "react";
import { RegistryContext } from "@effect/atom-react";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useI18n } from "~/i18n/WebI18nContext";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../ui/dialog";
import { Select, SelectPopup, SelectTrigger, SelectItem, SelectValue } from "../ui/select";
import { SettingsRow } from "./settingsLayout";
import {
  configSyntaxError,
  appendProjectMcp,
  projectMcpNames,
  initialResourceContents,
  newResourcePath,
  projectResourceSources,
  type ResourceCategory,
  type ResourceSource,
} from "./ProjectAgentResources.logic";

type Target = { environmentId: EnvironmentId; cwd: string };

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function ProjectAgentResources({ environmentId, cwd }: Target) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const [category, setCategory] = useState<ResourceCategory | null>(null);
  return (
    <>
      <SettingsRow
        title={cwd}
        description={
          zh
            ? "在此项目目录中管理 Agent 配置。"
            : "Manage agent configuration in this project directory."
        }
        control={
          <div className="flex flex-wrap gap-2">
            {(["Skills", "MCP", "Prompts"] as const).map((kind) => (
              <Button
                key={kind}
                size="sm"
                variant="outline"
                disabled={!canRead}
                onClick={() => setCategory(kind)}
              >
                {kind === "Prompts" && zh ? "提示词" : kind}
              </Button>
            ))}
          </div>
        }
      />
      {category && (
        <ResourceDialog
          key={category}
          environmentId={environmentId}
          cwd={cwd}
          category={category}
          close={() => setCategory(null)}
        />
      )}
    </>
  );
}

function ResourceDialog({
  environmentId,
  cwd,
  category,
  close,
}: Target & { category: ResourceCategory; close: () => void }) {
  const registry = useContext(RegistryContext);
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const sources = projectResourceSources[category];
  const [source, setSource] = useState(sources[0]!);
  const [names, setNames] = useState<string[] | null>(null);
  const [name, setName] = useState("");
  const [doc, setDoc] = useState<{ path: string; original: string | null } | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  const read = async (relativePath: string) => {
    const result = await executeAtomQuery(
      registry,
      projectEnvironment.readFile({
        environmentId,
        input: { cwd, relativePath, allowMissing: true },
      }),
      { refresh: true, reportFailure: false },
    );
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    if (result.value.truncated)
      throw new Error(zh ? "文件超过编辑大小限制。" : "The file exceeds the editor size limit.");
    return result.value.exists === false ? null : result.value.contents;
  };
  const open = async (path: string, selected: ResourceSource) => {
    const original = await read(path);
    setDoc({ path, original });
    setDraft(original ?? initialResourceContents(selected, path));
  };
  const browse = async () => {
    if (!source.entry) return open(source.path, source);
    let dir = "";
    for (const part of [...source.path.split("/"), ""]) {
      const result = await executeAtomQuery(
        registry,
        projectEnvironment.listEntries({ environmentId, input: { cwd, directoryPath: dir } }),
        { refresh: true, reportFailure: false },
      );
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      if (result.value.truncated)
        throw new Error(zh ? "目录列表不完整。" : "The directory listing is incomplete.");
      if (!part) {
        setNames(
          result.value.entries
            .filter((entry) =>
              source.entry === "skill"
                ? entry.kind === "directory"
                : entry.kind === "file" && entry.path.endsWith(".md"),
            )
            .map((entry) => entry.path.slice(dir.length + 1))
            .sort(),
        );
        return;
      }
      dir = dir ? `${dir}/${part}` : part;
      if (!result.value.entries.some((entry) => entry.kind === "directory" && entry.path === dir)) {
        setNames([]);
        return;
      }
    }
  };
  const save = async () => {
    if (!doc || !canWrite) return;
    const message = configSyntaxError(doc.path, draft);
    if (message) throw new Error(message);
    if ((await read(doc.path)) !== doc.original)
      throw new Error(
        zh
          ? "文件已在其他位置更改。请复制草稿，重新打开后合并。"
          : "The file changed elsewhere. Copy your draft and reopen it to merge.",
      );
    const result = await write({
      environmentId,
      input: { cwd, relativePath: doc.path, contents: draft },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    close();
  };
  const [overview, setOverview] = useState<Array<{
    source: ResourceSource;
    names: string[];
    issue?: string;
  }> | null>(null);
  const [serverName, setServerName] = useState("");
  const [target, setTarget] = useState("");
  const [args, setArgs] = useState("");
  const inspect = async () => {
    setOverview(
      await Promise.all(
        sources.map(async (item) => {
          try {
            return { source: item, names: projectMcpNames(item.path, await read(item.path)) };
          } catch (cause) {
            return { source: item, names: [], issue: errorText(cause) };
          }
        }),
      ),
    );
  };
  const stage = async () => {
    const original = await read(source.path);
    const parsed: unknown = args.trim() ? JSON.parse(args) : [];
    if (!Array.isArray(parsed) || !parsed.every((arg): arg is string => typeof arg === "string"))
      throw new Error(
        zh ? "参数必须是 JSON 字符串数组。" : "Arguments must be a JSON array of strings.",
      );
    const text = appendProjectMcp(source.path, original, serverName.trim(), target.trim(), parsed);
    setDoc({ path: source.path, original });
    setDraft(text);
  };
  const path = newResourcePath(source, name);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !busy) close();
      }}
    >
      <DialogPopup showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{category === "Prompts" && zh ? "项目提示词" : category}</DialogTitle>
          <DialogDescription>{cwd}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {doc ? (
            <label className="grid gap-2 text-sm">
              <code className="break-all">{doc.path}</code>
              <Textarea
                rows={12}
                value={draft}
                readOnly={!canWrite || busy}
                onChange={(event) => setDraft(event.currentTarget.value)}
              />
            </label>
          ) : (
            <div className="grid gap-3">
              <Select
                value={source.path}
                onValueChange={(value) => {
                  const next = sources.find((item) => item.path === value);
                  if (next) {
                    setSource(next);
                    setNames(null);
                    setName("");
                    setError("");
                  }
                }}
              >
                <SelectTrigger
                  disabled={busy}
                  aria-label={zh ? "配置来源" : "Configuration source"}
                >
                  <SelectValue>{source.label}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {sources.map((item) => (
                    <SelectItem key={item.path} value={item.path}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <code className="text-xs text-muted-foreground">{source.path}</code>
              {category === "MCP" && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run(inspect)}
                  >
                    {zh ? "扫描已配置的服务" : "Scan configured services"}
                  </Button>
                  {overview && (
                    <ul className="grid gap-1 text-sm">
                      {overview.map((row) => (
                        <li key={row.source.path}>
                          <strong>{row.source.label}</strong> ·{" "}
                          {row.issue ?? (row.names.join(", ") || (zh ? "暂无" : "None"))}
                        </li>
                      ))}
                    </ul>
                  )}
                  {canWrite && !source.path.startsWith("opencode.") && (
                    <fieldset disabled={busy} className="grid gap-2">
                      <label>
                        {zh ? "服务名称" : "Server name"}
                        <Input
                          value={serverName}
                          onChange={(e) => setServerName(e.currentTarget.value)}
                          placeholder="computer-use"
                        />
                      </label>
                      <label>
                        {zh ? "命令或 HTTP 地址" : "Command or HTTP URL"}
                        <Input value={target} onChange={(e) => setTarget(e.currentTarget.value)} />
                      </label>
                      <label>
                        {zh ? "命令参数（JSON 数组）" : "Command arguments (JSON array)"}
                        <Input
                          value={args}
                          placeholder="[]"
                          onChange={(e) => setArgs(e.currentTarget.value)}
                        />
                      </label>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!target.trim() || !serverName.trim()}
                        onClick={() => void run(stage)}
                      >
                        {zh ? "预览新增服务" : "Preview new server"}
                      </Button>
                    </fieldset>
                  )}
                </>
              )}
              {names !== null && (
                <>
                  {names.length > 0 ? (
                    <ul className="max-h-48 overflow-auto">
                      {names.map((item) => (
                        <li key={item}>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void run(() =>
                                open(
                                  `${source.path}/${item}${source.entry === "skill" ? "/SKILL.md" : ""}`,
                                  source,
                                ),
                              )
                            }
                          >
                            {item}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {zh ? "此目录暂无条目。" : "No entries in this directory."}
                    </p>
                  )}
                  {canWrite && (
                    <label className="grid gap-1 text-sm">
                      {zh ? "新条目名称" : "New entry name"}
                      <Input
                        value={name}
                        disabled={busy}
                        placeholder="code-review"
                        onChange={(event) => setName(event.currentTarget.value)}
                      />
                    </label>
                  )}
                </>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={close}>
            {zh ? "取消" : "Cancel"}
          </Button>
          {doc ? (
            <Button
              disabled={!canWrite || busy || draft === (doc.original ?? "")}
              onClick={() => void run(save)}
            >
              {zh ? "保存到项目" : "Save to project"}
            </Button>
          ) : names === null ? (
            <Button disabled={busy} onClick={() => void run(browse)}>
              {zh ? "打开" : "Open"}
            </Button>
          ) : (
            canWrite && (
              <Button
                disabled={!path || busy}
                onClick={() => path && void run(() => open(path, source))}
              >
                {zh ? "打开或新建" : "Open or create"}
              </Button>
            )
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
