import { useContext, useEffect, useState } from "react";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ProjectMcpProbeResult,
} from "@t3tools/contracts";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { BookOpenIcon, PlugIcon, PuzzleIcon, ScrollTextIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useI18n } from "~/i18n/WebI18nContext";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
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
  activeProjectPrompt,
  applyProjectPrompt,
  appendProjectMcp,
  configSyntaxError,
  importProjectMcp,
  initialResourceContents,
  newResourcePath,
  projectConfigEntries,
  projectMcpTransport,
  projectResourceSources,
  projectSkillMetadata,
  registerCodexProjectPlugin,
  setProjectConfigEnabled,
  type ProjectConfigEntry,
  type ResourceCategory,
  type ResourceSource,
} from "./ProjectAgentResources.logic";
import { projectSkillSource } from "./ProjectResourceMatrix.logic";

type Target = { environmentId: EnvironmentId; cwd: string };
type ResourceEntry = ProjectConfigEntry & { path?: string };
type Inventory =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; entries: ResourceEntry[] };

const sections = [
  { category: "MCP", to: "/settings/mcp", zh: "MCP", en: "MCP", icon: PlugIcon },
  { category: "Skills", to: "/settings/skills", zh: "Skills", en: "Skills", icon: ScrollTextIcon },
  { category: "Plugins", to: "/settings/plugins", zh: "插件", en: "Plugins", icon: PuzzleIcon },
  { category: "Prompts", to: "/settings/prompts", zh: "提示词", en: "Prompts", icon: BookOpenIcon },
] as const;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function ProjectAgentResources({
  environmentId,
  cwd,
  projectKey,
}: Target & { projectKey: string }) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  return (
    <SettingsRow
      title={cwd}
      control={
        <div className="flex flex-wrap gap-2">
          {sections.map(({ category, to, zh: zhLabel, en, icon: Icon }) => (
            <Button
              key={category}
              size="sm"
              variant="outline"
              render={<Link to={to} search={{ project: projectKey, machine: environmentId }} />}
            >
              <Icon />
              {zh ? zhLabel : en}
            </Button>
          ))}
        </div>
      }
    />
  );
}

export function ResourceDialog({
  environmentId,
  cwd,
  category,
  close,
  initialSource,
  startAdding = false,
  initialFile,
}: Target & {
  category: ResourceCategory;
  close: () => void;
  initialSource?: ResourceSource;
  startAdding?: boolean;
  initialFile?: string;
}) {
  const registry = useContext(RegistryContext);
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const sources = projectResourceSources[category];
  const [selection, setSelection] = useState({ source: initialSource ?? sources[0]! });
  const { source } = selection;
  const [inventory, setInventory] = useState<Inventory>({ status: "loading" });
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(startAdding);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [doc, setDoc] = useState<{ path: string; original: string | null } | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(initialFile !== undefined);
  const [error, setError] = useState("");
  const [check, setCheck] = useState<{
    name: string;
    result: ProjectMcpProbeResult["status"];
  } | null>(null);
  const permitWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const supportsSafeWrites = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.projectAgentResourceSafeWrites === true,
  );
  const canWrite = permitWrite && supportsSafeWrites;
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const assignSkill = useAtomCommand(projectEnvironment.assignSkill, { reportFailure: false });
  const canProbeMcp = useAtomValue(projectEnvironment.probeMcp.permissionAtom(environmentId));
  const supportsProbeMcp = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.projectAgentMcpProbe === true,
  );
  const canCheck = canProbeMcp && supportsProbeMcp;
  const probe = useAtomCommand(projectEnvironment.probeMcp, { reportFailure: false });
  const codexConfig = ".codex/config.toml";
  const isMarketplace = category === "Plugins" && source.path.endsWith("/marketplace.json");
  const isOpenCodePlugin = category === "Plugins" && source.path.startsWith("opencode.");
  const currentSection = sections.find((item) => item.category === category)!;
  const title = zh ? currentSection.zh : currentSection.en;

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
  const list = async (directoryPath: string) => {
    const result = await executeAtomQuery(
      registry,
      projectEnvironment.listEntries({ environmentId, input: { cwd, directoryPath } }),
      { refresh: true, reportFailure: false },
    );
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    if (result.value.truncated)
      throw new Error(zh ? "目录列表不完整。" : "The directory listing is incomplete.");
    return result.value.entries;
  };
  const load = useStableCallback(async (selected: ResourceSource): Promise<ResourceEntry[]> => {
    if (!selected.entry) {
      const content = await read(selected.path);
      if (category === "Plugins" && selected.path.endsWith("/marketplace.json")) {
        const entries = projectConfigEntries(category, selected.path, content);
        if (!entries.length) return entries;
        const rules = projectConfigEntries(category, codexConfig, await read(codexConfig));
        return entries.map((entry) => ({
          ...entry,
          ...(entry.marketplacePluginId === undefined
            ? {}
            : {
                enabled:
                  rules.find((rule) => rule.name === entry.marketplacePluginId)?.enabled ?? false,
              }),
        }));
      }
      return category === "MCP" || category === "Plugins"
        ? projectConfigEntries(category, selected.path, content)
        : content === null
          ? []
          : [{ name: selected.path, path: selected.path }];
    }
    let dir = "";
    for (const part of selected.path.split("/")) {
      const next = dir ? `${dir}/${part}` : part;
      if (!(await list(dir)).some((entry) => entry.kind === "directory" && entry.path === next))
        return [];
      dir = next;
    }
    const entries = await list(dir);
    if (selected.entry === "command") {
      const instructions = selected.instructions;
      const active = instructions ? activeProjectPrompt(await read(instructions)) : undefined;
      return entries
        .filter((entry) => entry.kind === "file" && entry.path.endsWith(".md"))
        .map((entry) => {
          const name = entry.path.slice(dir.length + 1, -3);
          return { name, path: entry.path, ...(instructions ? { enabled: name === active } : {}) };
        });
    }
    const dirs = entries.filter((entry) => entry.kind === "directory");
    const skills: ResourceEntry[] = [];
    for (let index = 0; index < dirs.length; index += 8) {
      const batch = await Promise.all(
        dirs.slice(index, index + 8).map(async (entry) => {
          const path = `${entry.path}/SKILL.md`;
          const document = await read(path);
          if (document === null) return null;
          const metadata = projectSkillMetadata(document);
          const name = metadata.name || entry.path.slice(dir.length + 1);
          const detail = metadata.description;
          return {
            name,
            path,
            ...(detail ? { detail } : {}),
          };
        }),
      );
      for (const skill of batch) if (skill) skills.push(skill);
    }
    return skills;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load workspace inventory when the selected file or refresh changes.
  useEffect(() => {
    const { source: selected } = selection;
    let current = true;
    void load(selected).then(
      (entries) => {
        if (current) setInventory({ status: "ready", entries });
      },
      (cause: unknown) => {
        if (current) setInventory({ status: "error", message: errorText(cause) });
      },
    );
    return () => {
      current = false;
    };
  }, [load, selection]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    await work().catch((cause: unknown) => setError(errorText(cause)));
    setBusy(false);
  };
  const reload = () => {
    setCheck(null);
    setInventory({ status: "loading" });
    setSelection({ source });
  };
  const stage = (path: string, original: string | null, next: string) => {
    setDoc({ path, original });
    setDraft(next);
  };
  const open = async (path: string) => {
    const original = await read(path);
    stage(path, original, original ?? initialResourceContents(source, path));
  };
  const loadEditor = useStableCallback(async (path: string) => {
    const original = await read(path);
    return { path, original, contents: original ?? initialResourceContents(source, path) };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The selected file is read from the project before the editor can open.
  useEffect(() => {
    if (initialFile === undefined) return;
    let current = true;
    void loadEditor(initialFile).then(
      ({ path, original, contents }) => {
        if (!current) return;
        setDoc({ path, original });
        setDraft(contents);
        setBusy(false);
      },
      (cause: unknown) => {
        if (!current) return;
        setError(errorText(cause));
        setBusy(false);
      },
    );
    return () => {
      current = false;
    };
  }, [initialFile, loadEditor]);
  const applyAdd = async () => {
    if (category === "MCP") {
      const original = await read(source.path);
      const parsed: unknown = args.trim() ? JSON.parse(args) : [];
      if (!Array.isArray(parsed) || !parsed.every((arg): arg is string => typeof arg === "string"))
        throw new Error(
          zh ? "参数必须是 JSON 字符串数组。" : "Arguments must be a JSON array of strings.",
        );
      stage(
        source.path,
        original,
        appendProjectMcp(source.path, original, name.trim(), command.trim(), parsed),
      );
      return;
    }
    if (category === "Plugins") {
      const original = await read(source.path);
      stage(
        source.path,
        original,
        isMarketplace
          ? registerCodexProjectPlugin(original, name.trim(), command.trim())
          : setProjectConfigEnabled(category, source.path, original, name.trim(), true),
      );
      return;
    }
    const path = newResourcePath(source, name.trim());
    if (path !== null) await open(path);
  };
  const importFile = async (file: File) => {
    if (file.size > 256_000)
      throw new Error(zh ? "导入文件超过 256 KB。" : "The import file exceeds 256 KB.");
    const content = await file.text();
    if (category === "MCP") {
      const original = await read(source.path);
      stage(source.path, original, importProjectMcp(source.path, original, content));
      return;
    }
    const path = newResourcePath(source, name.trim());
    if (path === null) return;
    const original = await read(path);
    if (original !== null)
      throw new Error(
        zh ? "项目里已有同名文件。" : "The project already has a file with that name.",
      );
    stage(path, original, content);
  };
  const toggle = async (row: ResourceEntry, reapply = false) => {
    if (category === "Prompts" && source.instructions && row.path) {
      const original = await read(source.instructions);
      const enabled = activeProjectPrompt(original) === row.name;
      const contents = enabled && !reapply ? null : await read(row.path);
      if ((!enabled || reapply) && contents === null) {
        throw new Error(zh ? "提示词文件已移除。" : "The prompt file was removed.");
      }
      stage(
        source.instructions,
        original,
        applyProjectPrompt(original, contents === null ? null : { name: row.name, contents }),
      );
      return;
    }
    if (category !== "MCP" && category !== "Plugins") return;
    const path = isMarketplace ? codexConfig : source.path;
    const configName = isMarketplace ? row.marketplacePluginId : row.name;
    if (configName === undefined) return;
    const original = await read(path);
    const live = projectConfigEntries(category, path, original).find(
      (entry) => entry.name === configName,
    );
    if (live?.enabled === undefined && !isMarketplace)
      throw new Error(zh ? "此条目已变更，请刷新列表。" : "This entry changed. Refresh the list.");
    stage(
      path,
      original,
      setProjectConfigEnabled(category, path, original, configName, live?.enabled !== true),
    );
  };
  const checkConnection = async (name: string) => {
    setCheck(null);
    const content = await read(source.path);
    const transport = content === null ? null : projectMcpTransport(source.path, content, name);
    if (!transport)
      throw new Error(
        zh
          ? "此条目未启用，或使用了连通性检查不支持的传输方式。"
          : "This entry is disabled or uses a transport the connection check does not support.",
      );
    const result = await probe({ environmentId, input: { cwd, transport } });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    setCheck({ name, result: result.value.status });
  };
  const save = async () => {
    if (!doc || !canWrite) return;
    const message = configSyntaxError(doc.path, draft);
    if (message) throw new Error(message);
    const skillSource = projectSkillSource(source);
    const folder = doc.path.split("/").at(-2);
    if (skillSource && doc.original === null) {
      const metadata = projectSkillMetadata(draft);
      if (!metadata.name || !metadata.description)
        throw new Error(
          zh
            ? "请在 SKILL.md 顶部填写 name 和 description。"
            : "Add a name and description to the SKILL.md frontmatter.",
        );
    }
    const result =
      doc.original === null && skillSource && folder
        ? await assignSkill({
            environmentId,
            input: { cwd, source: skillSource, folder, enabled: true, document: draft },
          })
        : await write({
            environmentId,
            input: { cwd, relativePath: doc.path, contents: draft, expectedContents: doc.original },
          });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    setDoc(null);
    setAdding(false);
    setName("");
    setCommand("");
    setArgs("");
    reload();
  };

  const query = search.trim().toLowerCase();
  const visible =
    inventory.status === "ready"
      ? inventory.entries.filter((row) =>
          [row.name, row.detail, row.path].some((value) => value?.toLowerCase().includes(query)),
        )
      : [];
  const requiresName = category === "MCP" || category === "Plugins";
  const canStage = requiresName
    ? Boolean(name.trim()) && ((category !== "MCP" && !isMarketplace) || Boolean(command.trim()))
    : newResourcePath(source, name.trim()) !== null;
  const checkLabels: Record<ProjectMcpProbeResult["status"], string> = zh
    ? {
        connected: "连接成功",
        "authentication-required": "服务要求认证",
        "invalid-response": "服务未完成 MCP 握手",
        unreachable: "无法连接",
        "timed-out": "连接超时",
      }
    : {
        connected: "Connected",
        "authentication-required": "Authentication required",
        "invalid-response": "MCP handshake failed",
        unreachable: "Unreachable",
        "timed-out": "Connection timed out",
      };

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !busy) close();
      }}
    >
      <DialogPopup showCloseButton={!busy} className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-all">{cwd}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {doc ? (
            <label className="grid gap-2 text-sm">
              <code className="break-all">{doc.path}</code>
              <Textarea
                rows={14}
                value={draft}
                readOnly={!canWrite || busy}
                onChange={(event) => setDraft(event.currentTarget.value)}
              />
            </label>
          ) : (
            <div className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={source.path}
                  onValueChange={(value) => {
                    const next = sources.find((item) => item.path === value);
                    if (!next) return;
                    setSelection({ source: next });
                    setInventory({ status: "loading" });
                    setAdding(false);
                    setName("");
                    setCommand("");
                    setArgs("");
                    setSearch("");
                    setError("");
                    setCheck(null);
                  }}
                >
                  <SelectTrigger
                    disabled={busy}
                    aria-label={zh ? "Agent 或来源" : "Agent or source"}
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
                <div className="min-w-36 flex-1">
                  <Input
                    aria-label={zh ? "搜索资源" : "Search resources"}
                    placeholder={zh ? "搜索资源" : "Search resources"}
                    value={search}
                    onChange={(event) => setSearch(event.currentTarget.value)}
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || inventory.status === "loading"}
                  onClick={reload}
                >
                  {zh ? "刷新" : "Refresh"}
                </Button>
              </div>
              <code className="break-all text-xs text-muted-foreground">{source.path}</code>
              {source.instructions && (
                <p className="text-xs text-muted-foreground">
                  {zh
                    ? "每个 Agent 的项目说明可以应用一份预设。"
                    : "Apply one preset to this agent’s project instructions."}{" "}
                  {source.instructions}
                </p>
              )}
              {category === "Plugins" && (
                <p className="text-xs text-muted-foreground">
                  {isMarketplace
                    ? zh
                      ? "发现此项目市场中登记的插件。"
                      : "Discover plugins listed in this project marketplace."
                    : isOpenCodePlugin
                      ? zh
                        ? "安装来源填写 npm 包名或插件目录。"
                        : "Use an npm package name or plugin directory."
                      : zh
                        ? "项目配置使用插件名@市场名。默认需要先注册市场。"
                        : "Use plugin@marketplace. Register the marketplace first when needed."}
                </p>
              )}
              {category === "Skills" && (
                <p className="text-xs text-muted-foreground">
                  {zh
                    ? "回到技能页即可为各项目启用或停用技能。"
                    : "Use the Skills page to enable or disable skills for each project."}
                </p>
              )}
              {category === "MCP" && canCheck && (
                <p className="text-xs text-muted-foreground">
                  {zh
                    ? "连通性检查会在项目环境中启动本地服务或连接 HTTP 服务。认证仍由 Agent 管理。"
                    : "The connection check starts a local server or contacts its HTTP endpoint from this project’s environment. The agent manages authentication."}
                </p>
              )}
              <div className="overflow-hidden rounded-lg border border-border">
                {inventory.status === "loading" ? (
                  <p role="status" className="px-3 py-4 text-sm text-muted-foreground">
                    {zh ? "正在读取项目资源…" : "Reading project resources…"}
                  </p>
                ) : inventory.status === "error" ? (
                  <p role="alert" className="px-3 py-4 text-sm text-destructive">
                    {inventory.message}
                  </p>
                ) : visible.length === 0 ? (
                  <p className="px-3 py-4 text-sm text-muted-foreground">
                    {query
                      ? zh
                        ? "没有匹配的条目。"
                        : "No matching entries."
                      : zh
                        ? "此来源还没有项目资源。"
                        : "No project resources in this source yet."}
                  </p>
                ) : (
                  <ul className="max-h-64 divide-y divide-border overflow-y-auto">
                    {visible.map((row) => (
                      <li
                        key={row.path ?? row.name}
                        className="flex items-center justify-between gap-3 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="break-all text-sm font-medium">{row.name}</p>
                          {(row.detail || row.path) && (
                            <p className="truncate text-xs text-muted-foreground">
                              {row.detail || row.path}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {source.instructions && row.enabled && canWrite && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void run(() => toggle(row, true))}
                            >
                              {zh ? "重新应用" : "Reapply"}
                            </Button>
                          )}
                          {category === "MCP" && canCheck && row.enabled !== false && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void run(() => checkConnection(row.name))}
                            >
                              {zh ? "检查连通性" : "Check connection"}
                            </Button>
                          )}
                          {row.enabled !== undefined && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!canWrite || busy}
                              aria-label={
                                (isOpenCodePlugin && row.enabled
                                  ? zh
                                    ? "移出项目 "
                                    : "Remove from project "
                                  : zh
                                    ? row.enabled
                                      ? "停用 "
                                      : "启用 "
                                    : row.enabled
                                      ? "Disable "
                                      : "Enable ") + row.name
                              }
                              onClick={() => void run(() => toggle(row))}
                            >
                              {isOpenCodePlugin && row.enabled
                                ? zh
                                  ? "移出项目"
                                  : "Remove from project"
                                : zh
                                  ? row.enabled
                                    ? "停用"
                                    : "启用"
                                  : row.enabled
                                    ? "Disable"
                                    : "Enable"}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void run(() => open(row.path ?? source.path))}
                          >
                            {canWrite ? (zh ? "编辑" : "Edit") : zh ? "查看" : "View"}
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {check && (
                <p role="status" className="text-sm">
                  {check.name} · {checkLabels[check.result]}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {source.instructions && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void run(() => open(source.instructions!))}
                  >
                    {zh ? "打开项目说明" : "Open project instructions"}
                  </Button>
                )}
                {canWrite && (requiresName || source.entry) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setAdding(!adding)}
                  >
                    {adding ? (zh ? "取消新增" : "Cancel adding") : zh ? "新增" : "Add"}
                  </Button>
                )}
                {!source.entry && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void run(() => open(source.path))}
                  >
                    {isMarketplace
                      ? zh
                        ? "编辑项目市场"
                        : "Edit project marketplace"
                      : canWrite
                        ? zh
                          ? "打开配置文件"
                          : "Open configuration file"
                        : zh
                          ? "查看配置文件"
                          : "View configuration file"}
                  </Button>
                )}
              </div>
              {adding && canWrite && (
                <fieldset
                  disabled={busy}
                  className="grid gap-2 rounded-lg border border-border p-3"
                >
                  <label className="grid gap-1 text-sm">
                    {zh ? "名称" : "Name"}
                    <Input value={name} onChange={(event) => setName(event.currentTarget.value)} />
                  </label>
                  {category === "MCP" && (
                    <>
                      <label className="grid gap-1 text-sm">
                        {zh ? "命令或 HTTP 地址" : "Command or HTTP URL"}
                        <Input
                          value={command}
                          onChange={(event) => setCommand(event.currentTarget.value)}
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        {zh ? "命令参数（JSON 字符串数组）" : "Arguments (JSON string array)"}
                        <Input
                          value={args}
                          placeholder="[]"
                          onChange={(event) => setArgs(event.currentTarget.value)}
                        />
                      </label>
                    </>
                  )}
                  {isMarketplace && (
                    <label className="grid gap-1 text-sm">
                      {zh ? "项目内插件目录" : "Plugin directory in this project"}
                      <Input
                        value={command}
                        placeholder="./plugins/review"
                        onChange={(event) => setCommand(event.currentTarget.value)}
                      />
                    </label>
                  )}
                  <Button size="sm" disabled={!canStage} onClick={() => void run(applyAdd)}>
                    {zh ? "预览新增" : "Preview addition"}
                  </Button>
                </fieldset>
              )}
              {canWrite && (category === "MCP" || (adding && source.entry && canStage)) && (
                <label className="grid gap-1 text-sm">
                  {category === "MCP"
                    ? zh
                      ? "导入同一 Agent 的配置文件"
                      : "Import a config file for this agent"
                    : zh
                      ? "导入 Markdown"
                      : "Import Markdown"}
                  <Input
                    type="file"
                    disabled={busy}
                    accept={
                      category === "MCP"
                        ? source.path.endsWith(".toml")
                          ? ".toml"
                          : ".json,.jsonc"
                        : ".md,.markdown"
                    }
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void run(() => importFile(file));
                    }}
                  />
                </label>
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
          {doc ? (
            <>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setDoc(null);
                }}
              >
                {zh ? "返回列表" : "Back to list"}
              </Button>
              <Button
                disabled={!canWrite || busy || draft === (doc.original ?? "")}
                onClick={() => void run(save)}
              >
                {zh ? "保存到项目" : "Save to project"}
              </Button>
            </>
          ) : (
            <Button variant="ghost" disabled={busy} onClick={close}>
              {zh ? "完成" : "Done"}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
