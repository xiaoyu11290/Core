import type { EnvironmentId, ProjectSkillAssignmentInput } from "@t3tools/contracts";
import { PROJECT_SKILL_DIRECTORIES } from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { projectEnvironment } from "~/state/projects";
import {
  activeProjectPrompt,
  projectConfigEntries,
  projectSkillMetadata,
  type ProjectConfigEntry,
  type ResourceCategory,
  type ResourceSource,
} from "./ProjectAgentResources.logic";

export type ProjectResourceTarget = { environmentId: EnvironmentId; cwd: string };

export interface MatrixResource extends ProjectConfigEntry {
  readonly key: string;
  readonly path?: string;
}

export type ResourceProjectInventory =
  | { readonly status: "ready"; readonly entries: readonly MatrixResource[] }
  | { readonly status: "error"; readonly message: string };

export function projectSkillSource(
  source: ResourceSource,
): ProjectSkillAssignmentInput["source"] | undefined {
  return (
    Object.keys(PROJECT_SKILL_DIRECTORIES) as Array<ProjectSkillAssignmentInput["source"]>
  ).find((name) => PROJECT_SKILL_DIRECTORIES[name] === source.path);
}

export async function readProjectResource(
  registry: AtomRegistry.AtomRegistry,
  target: ProjectResourceTarget,
  relativePath: string,
  signal?: AbortSignal,
) {
  const { environmentId, cwd } = target;
  const result = await executeAtomQuery(
    registry,
    projectEnvironment.readFile({
      environmentId,
      input: { cwd, relativePath, allowMissing: true },
    }),
    { refresh: true, reportFailure: false, ...(signal ? { signal } : {}) },
  );
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  if (result.value.truncated) throw new Error("Configuration exceeds the editor size limit.");
  return result.value.exists === false ? null : result.value.contents;
}

async function listProjectResourceDirectory(
  registry: AtomRegistry.AtomRegistry,
  { environmentId, cwd }: ProjectResourceTarget,
  directoryPath: string,
  signal?: AbortSignal,
  includeSymbolicLinks = false,
) {
  const result = await executeAtomQuery(
    registry,
    projectEnvironment.listEntries({
      environmentId,
      input: { cwd, directoryPath, ...(includeSymbolicLinks ? { includeSymbolicLinks } : {}) },
    }),
    { refresh: true, reportFailure: false, ...(signal ? { signal } : {}) },
  );
  if (result._tag === "Failure") {
    const error = squashAtomCommandFailure(result);
    if (
      typeof error === "object" &&
      error !== null &&
      "pathMissing" in error &&
      error.pathMissing === true
    )
      return [];
    if (directoryPath) {
      const parent = directoryPath.split("/").slice(0, -1).join("/");
      const siblings = await listProjectResourceDirectory(
        registry,
        { environmentId, cwd },
        parent,
        signal,
      );
      if (!siblings.some((entry) => entry.kind === "directory" && entry.path === directoryPath))
        return [];
    }
    throw error;
  }
  if (result.value.truncated) throw new Error("The directory listing is incomplete.");
  return result.value.entries;
}

export async function loadProjectResourceInventory(
  registry: AtomRegistry.AtomRegistry,
  target: ProjectResourceTarget,
  category: ResourceCategory,
  source: ResourceSource,
  signal: AbortSignal,
): Promise<ResourceProjectInventory> {
  try {
    const read = (path: string) => readProjectResource(registry, target, path, signal);
    const list = (path: string) => listProjectResourceDirectory(registry, target, path, signal);
    if (category === "Skills") {
      const kind = projectSkillSource(source);
      if (!kind) return { status: "ready", entries: [] };
      const [active, parked] = await Promise.all([
        listProjectResourceDirectory(registry, target, source.path, signal, true),
        listProjectResourceDirectory(
          registry,
          target,
          `.core/disabled-skills/${kind}`,
          signal,
          true,
        ),
      ]);
      const files = [
        ...active.map((entry) => ({ ...entry, parked: false })),
        ...parked.map((entry) => ({ ...entry, parked: true })),
      ].filter((entry) => entry.kind === "directory");
      const entries = new Map<string, MatrixResource>();
      for (let index = 0; index < files.length; index += 6) {
        const batch = await Promise.all(
          files.slice(index, index + 6).map(async (entry): Promise<MatrixResource | null> => {
            const key = entry.path.slice(entry.path.lastIndexOf("/") + 1);
            if (entry.symbolicLink) return { key, name: key, enabled: !entry.parked };
            const path = `${entry.path}/SKILL.md`;
            const text = await read(path);
            if (text === null) return null;
            const info = projectSkillMetadata(text);
            const name = info.name || key;
            return {
              key,
              name,
              path,
              enabled: !entry.parked,
              ...(info.description ? { detail: info.description } : {}),
            };
          }),
        );
        for (const entry of batch) {
          if (entry && !entries.has(entry.key)) entries.set(entry.key, entry);
        }
      }
      return { status: "ready", entries: [...entries.values()] };
    }
    if (category === "Prompts") {
      const active = source.instructions
        ? activeProjectPrompt(await read(source.instructions))
        : undefined;
      const entries = (await list(source.path)).flatMap((entry): MatrixResource[] => {
        if (entry.kind !== "file" || !entry.path.endsWith(".md")) return [];
        const name = entry.path.slice(source.path.length + 1, -3);
        return [
          {
            key: name,
            name,
            path: entry.path,
            ...(source.instructions ? { enabled: name === active } : {}),
          },
        ];
      });
      return { status: "ready", entries };
    }
    const content = await read(source.path);
    const resources = projectConfigEntries(category, source.path, content);
    const marketplaceRules =
      category === "Plugins" && source.path.endsWith("/marketplace.json") && resources.length
        ? projectConfigEntries("Plugins", ".codex/config.toml", await read(".codex/config.toml"))
        : [];
    return {
      status: "ready",
      entries: resources.map((entry) => ({
        ...entry,
        key: entry.name,
        ...(entry.marketplacePluginId
          ? {
              enabled: marketplaceRules.some(
                (rule) => rule.name === entry.marketplacePluginId && rule.enabled,
              ),
            }
          : {}),
      })),
    };
  } catch (cause) {
    return { status: "error", message: cause instanceof Error ? cause.message : String(cause) };
  }
}
