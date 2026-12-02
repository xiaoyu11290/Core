import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  EllipsisIcon,
  PencilIcon,
  PlugIcon,
  PlusIcon,
  PuzzleIcon,
  ScrollTextIcon,
  SearchIcon,
} from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useI18n } from "~/i18n/WebI18nContext";
import { cn } from "~/lib/utils";
import type { SidebarProjectGroupMember } from "~/sidebarProjectGrouping";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxStatus,
  ComboboxTrigger,
} from "../ui/combobox";
import { Input } from "../ui/input";
import { RefreshIcon } from "../ui/refresh-icon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ResourceDialog } from "./ProjectAgentResources";
import {
  applyProjectPrompt,
  activeProjectPrompt,
  projectConfigEntries,
  projectResourceSources,
  setProjectConfigEnabled,
  type ResourceCategory,
  type ResourceSource,
} from "./ProjectAgentResources.logic";
import {
  loadProjectResourceInventory,
  projectSkillSource,
  readProjectResource,
  type MatrixResource,
  type ProjectResourceTarget,
  type ResourceProjectInventory,
} from "./ProjectResourceMatrix.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

const pageDetails = {
  MCP: { zh: "MCP", icon: PlugIcon, add: "添加 MCP" },
  Skills: { zh: "技能", icon: ScrollTextIcon, add: "添加技能" },
  Plugins: { zh: "插件", icon: PuzzleIcon, add: "添加插件" },
  Prompts: { zh: "提示词", icon: BookOpenIcon, add: "添加提示词" },
};

const MAX_COMPARISON_PROJECTS = 4;
type ProjectView = "project" | "compare";

interface ProjectColumn extends ProjectResourceTarget {
  key: string;
  name: string;
  member: SidebarProjectGroupMember;
}

interface ResourceRow {
  resource: MatrixResource;
  members: Map<string, MatrixResource>;
}

type MatrixData = {
  key: string;
  inventory: Map<string, ResourceProjectInventory>;
};

function ResourceProjectPicker({
  projects,
  selection,
  onChange,
  compare,
  disabled,
  zh,
}: {
  projects: readonly ProjectColumn[];
  selection: readonly ProjectColumn[];
  onChange: (projects: ProjectColumn[]) => void;
  compare: boolean;
  disabled: boolean;
  zh: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const selectedKeys = new Set(selection.map((project) => project.key));
  const filtered = projects.filter(
    (project) =>
      project.name.toLocaleLowerCase().includes(needle) ||
      project.cwd.toLocaleLowerCase().includes(needle),
  );
  const label = compare
    ? zh
      ? `比较项目 · ${selection.length}`
      : `Compare projects · ${selection.length}`
    : (selection[0]?.name ?? (zh ? "选择项目" : "Select project"));
  const searchLabel = zh ? "搜索项目" : "Search projects";

  return (
    <Combobox<ProjectColumn, boolean>
      items={projects}
      filteredItems={filtered}
      filter={null}
      multiple={compare}
      value={compare ? [...selection] : (selection[0] ?? null)}
      itemToStringLabel={(project) => project.name}
      isItemEqualToValue={(project, selected) => project.key === selected.key}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      onValueChange={(next) => {
        const values = Array.isArray(next) ? next : next ? [next] : [];
        if (values.length <= MAX_COMPARISON_PROJECTS) onChange(values);
      }}
      disabled={disabled}
    >
      <ComboboxTrigger
        aria-label={
          compare
            ? zh
              ? "选择比较项目"
              : "Select projects to compare"
            : zh
              ? "切换项目"
              : "Switch project"
        }
        className="min-w-0 max-w-60"
        render={<Button ref={trigger} size="sm" variant="outline" />}
      >
        {!compare && selection[0] && (
          <ProjectFavicon project={selection[0].member} className="size-3.5 shrink-0" />
        )}
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDownIcon className="-me-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </ComboboxTrigger>
      <ComboboxPopup anchor={trigger} className="w-72">
        <ComboboxSearchInput
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <ComboboxEmpty>{zh ? "没有匹配的项目。" : "No matching projects."}</ComboboxEmpty>
        <ComboboxList>
          {(project: ProjectColumn) => {
            const selected = selectedKeys.has(project.key);
            return (
              <ComboboxItem
                key={project.key}
                value={project}
                disabled={compare && !selected && selection.length >= MAX_COMPARISON_PROJECTS}
              >
                <ProjectFavicon project={project.member} className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                {selected && <CheckIcon className="size-3.5 shrink-0" aria-hidden />}
              </ComboboxItem>
            );
          }}
        </ComboboxList>
        {compare && (
          <ComboboxStatus>
            {zh
              ? `可并排查看最多 ${MAX_COMPARISON_PROJECTS} 个项目`
              : `Compare up to ${MAX_COMPARISON_PROJECTS} projects`}
          </ComboboxStatus>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}

export function ProjectResourceMatrix({ category }: { category: ResourceCategory }) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const { groups, environment, scope } = useSettingsScope();
  const environmentId = environment?.environmentId;
  if (!environmentId) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          {scope.kind === "unavailable"
            ? scope.message
            : zh
              ? "连接所选环境后即可管理项目资源。"
              : "Connect the selected environment to manage project resources."}
        </p>
      </SettingsPageContainer>
    );
  }
  const columns = groups
    .filter((group) => !group.archived)
    .flatMap((group): ProjectColumn[] => {
      const members = group.memberProjects.filter(
        (member) => member.environmentId === environmentId,
      );
      return members.map((member) => ({
        environmentId,
        key: member.physicalProjectKey,
        cwd: member.workspaceRoot,
        name:
          members.length > 1
            ? `${group.displayName} · ${member.workspaceRoot.split(/[\\/]/u).at(-1)}`
            : group.displayName,
        member,
      }));
    });
  const selectedColumns =
    scope.kind === "project" || scope.kind === "checkout"
      ? columns.filter((column) =>
          scope.members.some((member) => member.physicalProjectKey === column.key),
        )
      : columns;
  return (
    <ProjectResourceMatrixContent
      key={`${category}:${environmentId}`}
      category={category}
      environmentId={environmentId}
      columns={columns}
      selectedColumns={selectedColumns}
    />
  );
}

function ProjectResourceMatrixContent({
  category,
  environmentId,
  columns,
  selectedColumns,
}: {
  category: ResourceCategory;
  environmentId: EnvironmentId;
  columns: readonly ProjectColumn[];
  selectedColumns: readonly ProjectColumn[];
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const registry = useContext(RegistryContext);
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const permitWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const supportsSafeWrites = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.projectAgentResourceSafeWrites === true,
  );
  const canWrite = permitWrite && supportsSafeWrites;
  const canAssignSkills = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.projectAgentSkillAssignments === true,
  );
  const assignSkill = useAtomCommand(projectEnvironment.assignSkill, { reportFailure: false });
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const sources = projectResourceSources[category];
  const [selection, setSelection] = useState({ source: sources[0]! });
  const { source } = selection;
  const [projectView, setProjectView] = useState<ProjectView>();
  const [editProject, setEditProject] = useState<string>();
  const [comparisonKeys, setComparisonKeys] = useState<ReadonlySet<string>>();
  const [showOtherSkills, setShowOtherSkills] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedSkills, setSelectedSkills] = useState<ReadonlySet<string>>(() => new Set());
  const [data, setData] = useState<MatrixData | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [editor, setEditor] = useState<{
    project: ProjectColumn;
    add: boolean;
    file?: string;
  } | null>(null);
  const focusedProject =
    selectedColumns.find((column) => column.key === editProject) ?? selectedColumns[0];
  const defaultComparison =
    selectedColumns.length <= MAX_COMPARISON_PROJECTS
      ? selectedColumns
      : selectedColumns
          .filter((project) => project === focusedProject)
          .concat(selectedColumns.filter((project) => project !== focusedProject).slice(0, 1));
  const view =
    selectedColumns.length <= 1
      ? "project"
      : (projectView ?? (selectedColumns.length > MAX_COMPARISON_PROJECTS ? "project" : "compare"));
  const comparison = comparisonKeys
    ? selectedColumns.filter((column) => comparisonKeys.has(column.key))
    : defaultComparison;
  const visibleColumns = view === "compare" ? comparison : focusedProject ? [focusedProject] : [];
  const editorProject =
    visibleColumns.find((column) => column.key === editProject) ?? visibleColumns[0];
  const browseOtherSkills = category === "Skills" && showOtherSkills && visibleColumns.length > 0;
  const visibleKeys = new Set(visibleColumns.map((column) => column.key));
  const inventoryColumns = browseOtherSkills
    ? [...visibleColumns, ...columns.filter((column) => !visibleKeys.has(column.key))]
    : visibleColumns;
  const targetsKey = JSON.stringify(inventoryColumns.map(({ key, cwd }) => [key, cwd] as const));
  const dataKey = `${source.path}:${targetsKey}`;
  const inventory = data?.key === dataKey ? data.inventory : undefined;
  const entryMap = new Map<string, ResourceRow>();
  for (const column of inventoryColumns) {
    const item = inventory?.get(column.key);
    if (item?.status !== "ready") continue;
    for (const resource of item.entries) {
      const row = entryMap.get(resource.key) ?? {
        resource,
        members: new Map<string, MatrixResource>(),
      };
      if (!row.resource.detail && resource.detail) row.resource = resource;
      row.members.set(column.key, resource);
      entryMap.set(resource.key, row);
    }
  }
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const rows = [...entryMap.values()]
    .filter(
      (row) =>
        (browseOtherSkills || visibleColumns.some((column) => row.members.has(column.key))) &&
        [row.resource.name, row.resource.detail, row.resource.key].some((value) =>
          value?.toLocaleLowerCase().includes(normalizedQuery),
        ),
    )
    .sort((left, right) => left.resource.name.localeCompare(right.resource.name));
  const selectedRows = rows.filter((row) => selectedSkills.has(row.resource.key));
  const allSelected = rows.length > 0 && selectedRows.length === rows.length;
  const loading = canRead && visibleColumns.some((column) => !inventory?.has(column.key));
  const loadingOtherSkills =
    canRead && browseOtherSkills && (inventory?.size ?? 0) < inventoryColumns.length;
  const { zh: zhTitle, icon: Icon, add } = pageDetails[category];
  const title = zh ? zhTitle : category;
  const hasSkillAssignment = category !== "Skills" || canAssignSkills;
  const labelForSource = (item: ResourceSource) =>
    category === "Skills" && projectSkillSource(item) === "shared"
      ? zh
        ? "项目共享"
        : "Shared project skills"
      : item.label;
  const canSetSkill = (target: ProjectColumn, row: ResourceRow, enabled: boolean) => {
    return (
      inventory?.get(target.key)?.status === "ready" &&
      (row.members.get(target.key)?.enabled ?? false) !== enabled
    );
  };

  const readAll = useStableCallback(
    async (key: string, targetKey: string, config: ResourceSource, signal: AbortSignal) => {
      const targets = JSON.parse(targetKey) as Array<[string, string]>;
      for (let index = 0; index < targets.length && !signal.aborted; index += 3) {
        const batch = await Promise.all(
          targets.slice(index, index + 3).map(async ([id, cwd]) => {
            const result = await loadProjectResourceInventory(
              registry,
              { cwd, environmentId },
              category,
              config,
              signal,
            );
            return [id, result] as const;
          }),
        );
        if (signal.aborted) return;
        setData((previous) => {
          const results = new Map(previous?.key === key ? previous.inventory : undefined);
          for (const [id, result] of batch) results.set(id, result);
          return { key, inventory: results };
        });
      }
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Inventory is read from the connected checkout whenever its source changes.
  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    const { source: config } = selection;
    void readAll(dataKey, targetsKey, config, controller.signal);
    return () => controller.abort();
  }, [canRead, dataKey, targetsKey, selection, readAll]);

  const refresh = () => {
    setData(null);
    setError("");
    setSelection({ source });
  };
  const read = (target: ProjectColumn, relativePath: string) =>
    readProjectResource(registry, target, relativePath);
  const save = async (
    target: ProjectColumn,
    relativePath: string,
    contents: string,
    original: string | null,
  ) => {
    if (contents === original) return;
    const result = await write({
      environmentId,
      input: { cwd: target.cwd, relativePath, contents, expectedContents: original },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  };

  const persistEnabled = async (target: ProjectColumn, row: ResourceRow, enabled: boolean) => {
    const entry = row.members.get(target.key);
    if (category === "Skills") {
      const kind = projectSkillSource(source);
      if (!kind || !canAssignSkills) return;
      const template = columns.find(
        (column) => column.key !== target.key && row.members.has(column.key),
      );
      const result = await assignSkill({
        environmentId,
        input: {
          cwd: target.cwd,
          source: kind,
          folder: row.resource.key,
          enabled,
          ...(template && !entry ? { originCwd: template.cwd } : {}),
        },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    } else if (category === "Prompts" && source.instructions && entry?.path) {
      const original = await read(target, source.instructions);
      if (!enabled && activeProjectPrompt(original) !== entry.name) return;
      const body = enabled ? await read(target, entry.path) : null;
      if (enabled && body === null)
        throw new Error(zh ? "提示词文件已移除。" : "The prompt file was removed.");
      await save(
        target,
        source.instructions,
        applyProjectPrompt(original, body === null ? null : { name: entry.name, contents: body }),
        original,
      );
    } else if ((category === "MCP" || category === "Plugins") && entry) {
      const configPath = entry.marketplacePluginId ? ".codex/config.toml" : source.path;
      const original = await read(target, configPath);
      const name = entry.marketplacePluginId ?? entry.name;
      if (
        category === "MCP" &&
        !projectConfigEntries(category, configPath, original).some((item) => item.name === name)
      ) {
        throw new Error(
          zh ? "服务已移除，请刷新列表。" : "The server was removed. Refresh the list.",
        );
      }
      await save(
        target,
        configPath,
        setProjectConfigEnabled(category, configPath, original, name, enabled),
        original,
      );
    }
  };
  const setEnabled = async (
    target: ProjectColumn,
    chosen: readonly ResourceRow[],
    enabled: boolean,
  ) => {
    if (pending !== null || loading || !chosen.length) return;
    setPending(target.key);
    setError("");
    await (async () => {
      for (const row of chosen) {
        if (category !== "Skills" || canSetSkill(target, row, enabled))
          await persistEnabled(target, row, enabled);
      }
    })()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .then(async () => {
        const updated = await loadProjectResourceInventory(
          registry,
          target,
          category,
          source,
          new AbortController().signal,
        );
        setData((previous) => {
          if (previous?.key !== dataKey) return previous;
          const next = new Map(previous.inventory);
          next.set(target.key, updated);
          return { key: dataKey, inventory: next };
        });
      })
      .finally(() => setPending(null));
  };

  return (
    <SettingsPageContainer width="expanded" className="gap-5">
      <SettingsSection
        title={title}
        localizeTitle={false}
        icon={<Icon className="size-4 text-muted-foreground" aria-hidden />}
        headerAction={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              disabled={!canRead || loading || pending !== null}
              onClick={refresh}
            >
              <RefreshIcon refreshing={loading} />
              {zh ? "刷新列表" : "Refresh"}
            </Button>
            {category === "MCP" && (
              <Button
                size="sm"
                variant="outline"
                disabled={!canWrite || !editorProject}
                onClick={() => editorProject && setEditor({ project: editorProject, add: false })}
              >
                {zh ? "导入配置" : "Import configuration"}
              </Button>
            )}
            <Button
              size="sm"
              disabled={!canWrite || !editorProject || pending !== null}
              onClick={() => editorProject && setEditor({ project: editorProject, add: true })}
            >
              <PlusIcon aria-hidden />
              {zh ? add : `Add ${category === "Skills" ? "skill" : category.toLowerCase()}`}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 px-3 pt-3 sm:px-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2 [&_[data-slot=select-trigger]]:w-auto">
              <Select
                value={source.path}
                onValueChange={(value) => {
                  const next = sources.find((item) => item.path === value);
                  if (next) {
                    setData(null);
                    setError("");
                    setSelectedSkills(new Set());
                    setSelection({ source: next });
                  }
                }}
              >
                <SelectTrigger size="sm" aria-label={zh ? "配置来源" : "Configuration source"}>
                  <SelectValue>{labelForSource(source)}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {sources.map((item) => (
                    <SelectItem key={item.path} value={item.path}>
                      {labelForSource(item)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              {selectedColumns.length > 1 && (
                <>
                  <ToggleGroup
                    aria-label={zh ? "项目视图" : "Project view"}
                    variant="segmented"
                    value={[view]}
                    disabled={pending !== null}
                    onValueChange={([next]) => {
                      if ((next !== "project" && next !== "compare") || next === view) return;
                      if (next === "compare" && !comparisonKeys)
                        setComparisonKeys(new Set(defaultComparison.map((column) => column.key)));
                      setProjectView(next);
                      setSelectedSkills(new Set());
                    }}
                  >
                    <Toggle value="project">{zh ? "按项目" : "By project"}</Toggle>
                    <Toggle value="compare">{zh ? "并排比较" : "Compare"}</Toggle>
                  </ToggleGroup>
                  <ResourceProjectPicker
                    key={view}
                    projects={selectedColumns}
                    selection={visibleColumns}
                    compare={view === "compare"}
                    disabled={pending !== null}
                    zh={zh}
                    onChange={(next) => {
                      if (view === "compare") {
                        setComparisonKeys(new Set(next.map((column) => column.key)));
                      } else if (next[0]) {
                        setEditProject(next[0].key);
                      }
                      setSelectedSkills(new Set());
                    }}
                  />
                </>
              )}
              {view === "compare" && visibleColumns.length > 1 && (
                <Select
                  value={editorProject?.key ?? null}
                  onValueChange={(value) => {
                    setEditProject(value ?? undefined);
                    setSelectedSkills(new Set());
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    disabled={pending !== null}
                    aria-label={zh ? "目标项目" : "Target project"}
                  >
                    <SelectValue>
                      <span className="block max-w-48 truncate">
                        {zh ? "目标项目" : "Target"} · {editorProject?.name}
                      </span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {visibleColumns.map((item) => (
                      <SelectItem key={item.key} value={item.key}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              )}
            </div>
            <div className="flex min-w-52 flex-1 items-center gap-2 rounded-lg border border-input px-3 sm:max-w-88">
              <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <Input
                unstyled
                aria-label={zh ? "搜索资源" : "Search resources"}
                placeholder={zh ? "搜索名称或描述" : "Search name or description"}
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            </div>
          </div>
          {category === "Skills" &&
            visibleColumns.length > 0 &&
            columns.length > visibleColumns.length && (
              <label className="inline-flex min-h-7 w-fit items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={showOtherSkills}
                  disabled={!canRead || pending !== null}
                  onCheckedChange={(checked) => {
                    setShowOtherSkills(checked);
                    setSelectedSkills(new Set());
                  }}
                />
                {zh ? "显示其他项目的技能" : "Show skills from other projects"}
              </label>
            )}
          {category === "Skills" && selectedRows.length > 0 && editorProject && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>
                {zh
                  ? `已选 ${selectedRows.length} 项 · ${editorProject.name}`
                  : `${selectedRows.length} selected · ${editorProject.name}`}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={
                  !canWrite ||
                  !canAssignSkills ||
                  loading ||
                  pending !== null ||
                  !selectedRows.some((row) => canSetSkill(editorProject, row, true))
                }
                onClick={() => void setEnabled(editorProject, selectedRows, true)}
              >
                {zh ? "启用所选" : "Enable selected"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={
                  !canWrite ||
                  !canAssignSkills ||
                  loading ||
                  pending !== null ||
                  !selectedRows.some((row) => canSetSkill(editorProject, row, false))
                }
                onClick={() => void setEnabled(editorProject, selectedRows, false)}
              >
                {zh ? "停用所选" : "Disable selected"}
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {loading && (
            <p role="status" className="text-sm text-muted-foreground">
              {zh ? "正在读取项目资源…" : "Reading project resources…"}
            </p>
          )}
          {!loading && loadingOtherSkills && (
            <p role="status" className="text-xs text-muted-foreground">
              {zh ? "正在查找其他项目的技能…" : "Finding skills from other projects…"}
            </p>
          )}
          {canRead && !hasSkillAssignment && (
            <p className="text-sm text-muted-foreground">
              {zh
                ? "请更新该环境后使用项目技能勾选。"
                : "Update this environment to assign skills to projects."}
            </p>
          )}
          {permitWrite && !supportsSafeWrites && (
            <p className="text-sm text-muted-foreground">
              {zh
                ? "更新此环境后即可编辑项目资源。"
                : "Update this environment to edit project resources."}
            </p>
          )}
        </div>
        <div className="mt-3 overflow-x-auto border-t border-border/70">
          <table
            className={cn("w-full border-collapse text-left", view === "compare" && "table-fixed")}
            style={
              view === "compare" ? { minWidth: `${15 + visibleColumns.length * 6}rem` } : undefined
            }
          >
            <thead className="border-b border-border/70 bg-muted/40 text-muted-foreground">
              <tr>
                <th
                  scope="col"
                  className={cn(
                    "min-w-44 px-4 py-2.5 text-xs font-medium",
                    view === "compare" && "sticky start-0 z-10 bg-card",
                  )}
                >
                  <div className="flex items-center gap-3">
                    {category === "Skills" && (
                      <Checkbox
                        aria-label={zh ? "选择全部可见技能" : "Select all visible skills"}
                        checked={allSelected}
                        indeterminate={selectedRows.length > 0 && !allSelected}
                        disabled={!rows.length || loading || pending !== null}
                        onCheckedChange={(checked) =>
                          setSelectedSkills((previous) => {
                            const selection = new Set(previous);
                            for (const row of rows) {
                              if (checked) selection.add(row.resource.key);
                              else selection.delete(row.resource.key);
                            }
                            return selection;
                          })
                        }
                      />
                    )}
                    {zh ? "名称" : "Name"}
                  </div>
                </th>
                {visibleColumns.map((project) => {
                  const status = inventory?.get(project.key);
                  const count =
                    status?.status === "ready"
                      ? status.entries.filter((entry) => entry.enabled !== false).length
                      : null;
                  return (
                    <th
                      key={project.key}
                      scope="col"
                      className={cn(
                        "w-24 min-w-21 px-2.5 py-2 text-center",
                        view === "compare" && "xl:w-30",
                      )}
                    >
                      {view === "project" ? (
                        <span className="text-xs font-medium">{zh ? "启用" : "Enabled"}</span>
                      ) : (
                        <div className="flex w-full min-w-0 flex-col items-center gap-1">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <span className="flex min-w-0 max-w-full items-center gap-1.5 text-left text-xs leading-tight font-medium text-foreground" />
                              }
                            >
                              <ProjectFavicon
                                project={project.member}
                                className="size-3.5 shrink-0"
                              />
                              <span className="line-clamp-2 min-w-0 wrap-anywhere">
                                {project.name}
                              </span>
                            </TooltipTrigger>
                            <TooltipPopup>{project.name}</TooltipPopup>
                          </Tooltip>
                          <span className="text-xs font-normal">
                            {status?.status === "error"
                              ? zh
                                ? "读取失败"
                                : "Unavailable"
                              : (count ?? "…")}
                          </span>
                        </div>
                      )}
                    </th>
                  );
                })}
                <th scope="col" className="w-16">
                  <span className="sr-only">{zh ? "操作" : "Actions"}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.map((row) => {
                const canEdit = (column: ProjectColumn) => {
                  const item = row.members.get(column.key);
                  return item && (category !== "Skills" || item.path);
                };
                const project =
                  editorProject && canEdit(editorProject)
                    ? editorProject
                    : visibleColumns.find(canEdit);
                return (
                  <tr key={row.resource.key} className="h-13 hover:bg-muted/35">
                    <td className={cn("px-4", view === "compare" && "sticky start-0 z-10 bg-card")}>
                      <div className="flex items-center gap-3">
                        {category === "Skills" && (
                          <Checkbox
                            aria-label={`${zh ? "选择" : "Select"} ${row.resource.name}`}
                            checked={selectedSkills.has(row.resource.key)}
                            disabled={loading || pending !== null}
                            onCheckedChange={(checked) =>
                              setSelectedSkills((previous) => {
                                const selection = new Set(previous);
                                if (checked) selection.add(row.resource.key);
                                else selection.delete(row.resource.key);
                                return selection;
                              })
                            }
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium wrap-anywhere whitespace-normal">
                            {row.resource.name}
                          </p>
                          {row.resource.detail && (
                            <p className="max-w-128 truncate text-xs text-muted-foreground">
                              {row.resource.detail}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    {visibleColumns.map((column) => {
                      const state = inventory?.get(column.key);
                      const item = row.members.get(column.key);
                      const ready = state?.status === "ready";
                      const canToggle =
                        ready && (category === "Skills" || item?.enabled !== undefined);
                      return (
                        <td key={column.key} className="text-center">
                          {canToggle ? (
                            <Checkbox
                              aria-label={`${row.resource.name} · ${column.name}`}
                              checked={item?.enabled ?? false}
                              disabled={
                                !canWrite || !hasSkillAssignment || loading || pending !== null
                              }
                              onCheckedChange={(checked) =>
                                void setEnabled(column, [row], checked === true)
                              }
                            />
                          ) : item || state?.status === "error" ? (
                            <span className="text-xs text-muted-foreground">
                              {item ? (zh ? "已配置" : "Configured") : "·"}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">·</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="text-center">
                      {project && (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`${canWrite ? (zh ? "编辑" : "Edit") : zh ? "查看" : "View"} ${row.resource.name} · ${project.name}`}
                          disabled={pending !== null}
                          onClick={() =>
                            setEditor({
                              project,
                              add: false,
                              file: row.members.get(project.key)?.path ?? source.path,
                            })
                          }
                        >
                          {canWrite ? <PencilIcon /> : <EllipsisIcon />}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!rows.length && !loading && !loadingOtherSkills && (
                <tr>
                  <td
                    colSpan={visibleColumns.length + 2}
                    className="h-28 text-center text-sm text-muted-foreground"
                  >
                    {!canRead
                      ? zh
                        ? "此连接没有读取项目文件的权限。"
                        : "This connection cannot read project files."
                      : visibleColumns.length === 0
                        ? selectedColumns.length
                          ? zh
                            ? "选择要比较的项目。"
                            : "Select the projects you want to compare."
                          : zh
                            ? "这个环境还没有项目。"
                            : "This environment has no projects yet."
                        : normalizedQuery
                          ? zh
                            ? "没有匹配的资源。"
                            : "No matching resources."
                          : visibleColumns.some(
                                (column) => inventory?.get(column.key)?.status === "error",
                              )
                            ? zh
                              ? "部分项目资源读取失败。"
                              : "Some project resources could not be read."
                            : zh
                              ? "暂无资源。"
                              : "No resources yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </SettingsSection>
      {editor && (
        <ResourceDialog
          key={`${editor.project.key}:${editor.add}:${editor.file ?? ""}`}
          environmentId={environmentId}
          cwd={editor.project.cwd}
          category={category}
          initialSource={source}
          startAdding={editor.add}
          {...(editor.file ? { initialFile: editor.file } : {})}
          close={() => {
            setEditor(null);
            refresh();
          }}
        />
      )}
    </SettingsPageContainer>
  );
}
