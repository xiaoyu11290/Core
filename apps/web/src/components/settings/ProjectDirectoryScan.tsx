import { RegistryContext } from "@effect/atom-react";
import { useContext, useState } from "react";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  FILESYSTEM_METADATA_BATCH_LIMIT,
  type EnvironmentId,
} from "@t3tools/contracts";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  findProjectByPath,
  inferProjectTitleFromPath,
} from "@t3tools/client-runtime/state/projects";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import { useI18n } from "~/i18n/WebI18nContext";
import { newProjectId } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { filesystemEnvironment } from "~/state/filesystem";
import { agentSessionScan } from "~/state/agentSessions";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SettingsRow } from "./settingsLayout";

const markers = [
  ".git",
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "CMakeLists.txt",
  "AGENTS.md",
  "t3.json",
];
type Candidate = { path: string; usable: boolean };

export function ProjectDirectoryScan({
  environmentId,
  label,
  base,
}: {
  environmentId: EnvironmentId;
  label: string;
  base: string;
}) {
  const registry = useContext(RegistryContext);
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const projects = useProjects().filter((item) => item.environmentId === environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canAdd = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const create = useAtomCommand(projectEnvironment.create);
  const [folder, setFolder] = useState<string | null>(null);
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const browse = async (path: string) => {
    const result = await executeAtomQuery(
      registry,
      filesystemEnvironment.browse({
        environmentId,
        input: { partialPath: path.replace(/[\\/]?$/, "/"), requireReadable: true },
      }),
      { refresh: true, reportFailure: false },
    );
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return result.value;
  };
  const scan = async () => {
    setBusy(true);
    setFound(null);
    setMessage("");
    try {
      const [directory, history] = await Promise.all([
        browse(folder?.trim() || base || "~/"),
        executeAtomQuery(registry, agentSessionScan({ environmentId, input: {} }), {
          refresh: true,
          reportFailure: false,
        }),
      ]);
      const paths = new Map<string, string>();
      const add = (path: string) => paths.set(normalizeProjectPathForComparison(path), path);
      const folders = [
        directory.parentPath,
        ...directory.entries
          .filter((entry) => !entry.name.startsWith("."))
          .map((entry) => entry.fullPath),
      ];
      for (let i = 0; i < folders.length; i += FILESYSTEM_METADATA_BATCH_LIMIT / markers.length) {
        const batch = folders.slice(i, i + FILESYSTEM_METADATA_BATCH_LIMIT / markers.length);
        const result = await executeAtomQuery(
          registry,
          filesystemEnvironment.getMetadata({
            environmentId,
            input: {
              paths: batch.flatMap((path) =>
                markers.map((marker) => path.replace(/[\\/]$/, "") + "/" + marker),
              ),
            },
          }),
          { refresh: true, reportFailure: false },
        );
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        for (const [index, path] of batch.entries())
          if (
            result.value.entries
              .slice(index * markers.length, (index + 1) * markers.length)
              .some(Boolean)
          )
            add(path);
      }
      if (history._tag === "Success") {
        for (const item of history.value.candidates) add(item.path);
        if (history.value.truncated)
          setMessage(
            zh ? "历史项目列表已达到扫描上限。" : "Project history reached the scan limit.",
          );
      } else
        setMessage(
          zh
            ? "Agent 历史不可读取，已扫描选定目录。"
            : "Agent history was unavailable. The selected directory was scanned.",
        );
      const results: Candidate[] = [];
      const ordered = [...paths.values()];
      for (let i = 0; i < ordered.length; i += 6)
        results.push(
          ...(await Promise.all(
            ordered.slice(i, i + 6).map(async (path) => {
              try {
                const verified = await browse(path);
                return {
                  path,
                  usable:
                    normalizeProjectPathForComparison(verified.parentPath) ===
                    normalizeProjectPathForComparison(path),
                };
              } catch {
                return { path, usable: false };
              }
            }),
          )),
        );
      setFound(results);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SettingsRow
        title={label}
        description={
          zh
            ? "查找所选目录及其直接子目录中的项目，以及 Agent 历史中的项目，并检查目录能否打开。"
            : "Find projects in this folder, its immediate children and agent history, and check directory access."
        }
        control={
          <div className="flex min-w-0 flex-wrap gap-2">
            <Input
              size="sm"
              value={folder ?? base}
              placeholder="~/"
              aria-label={zh ? "扫描目录" : "Directory to scan"}
              disabled={busy}
              onChange={(event) => {
                setFolder(event.currentTarget.value);
                setFound(null);
                setMessage("");
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !canRead}
              onClick={() => void scan()}
            >
              {busy ? (zh ? "正在处理…" : "Working…") : zh ? "扫描项目" : "Scan projects"}
            </Button>
          </div>
        }
      />
      {message && (
        <p role="status" className="px-4 py-2 text-sm text-muted-foreground">
          {message}
        </p>
      )}
      {found?.length === 0 && (
        <p role="status" className="px-4 py-2 text-sm text-muted-foreground">
          {zh ? "没有发现项目。" : "No projects found."}
        </p>
      )}
      {found?.map(({ path, usable }) => {
        const added = !!findProjectByPath(projects, path);
        return (
          <SettingsRow
            key={path}
            title={inferProjectTitleFromPath(path)}
            description={path}
            control={
              <div className="flex items-center gap-2 text-xs">
                <span>
                  {usable ? (zh ? "目录可读" : "Readable") : zh ? "目录不可用" : "Unavailable"}
                </span>
                {added ? (
                  <span>{zh ? "已添加" : "Added"}</span>
                ) : (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canAdd || !usable || busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const result = await create({
                          environmentId,
                          input: {
                            projectId: newProjectId(),
                            title: inferProjectTitleFromPath(path),
                            workspaceRoot: path,
                            createWorkspaceRootIfMissing: false,
                            defaultModelSelection: null,
                          },
                        });
                        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                      } catch (error) {
                        setMessage(error instanceof Error ? error.message : String(error));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {zh ? "添加" : "Add"}
                  </Button>
                )}
              </div>
            }
          />
        );
      })}
    </>
  );
}
