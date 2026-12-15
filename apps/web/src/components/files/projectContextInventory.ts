import { useAtomValue } from "@effect/atom-react";
import {
  CORE_PROJECT_ARTIFACTS_DIRECTORY,
  type EnvironmentId,
  type ProjectEntry,
} from "@t3tools/contracts";
import { isWorkspaceImagePreviewPath } from "@t3tools/shared/filePreview";
import {
  fileBasename,
  normalizeProjectPathForComparison,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { projectEnvironment } from "~/state/projects";
import { PROJECT_PATH_SEARCH_DEBOUNCE_MS, useDebouncedValue } from "~/state/queries";
import { revisionedQuery } from "~/state/revisionedQuery";
import { joinHostPath } from "./filePath";

export type ContextFileFilter = "all" | "images" | "documents" | "artifacts" | "links";
export type ContextFileSort = "name" | "modified";
type FileCategory = "images" | "documents" | "links";

export interface ContextFile {
  readonly cwd: string;
  readonly path: string;
  readonly label: string;
  readonly absolutePath: string;
  readonly generated: boolean;
  readonly category: FileCategory | null;
  readonly modifiedAt?: number | undefined;
}

function categoryForFile(path: string): FileCategory | null {
  if (isWorkspaceImagePreviewPath(path)) return "images";
  if (/\.(url|webloc|website)$/i.test(path)) return "links";
  if (
    /\.(pdf|docx?|docm|xlsx?|xlsm|pptx?|pptm|od[tsp]|rtf|epub|md|markdown|mdx|txt|csv|tsv|tex|ipynb|html?)$/i.test(
      path,
    )
  )
    return "documents";
  return null;
}

function contextFile(cwd: string, entry: ProjectEntry, generated: boolean): ContextFile {
  return {
    cwd,
    path: entry.path,
    label: fileBasename(entry.path),
    absolutePath: joinHostPath(cwd, entry.path),
    generated,
    category: categoryForFile(entry.path),
    modifiedAt: entry.modifiedAt,
  };
}

type SortableEntry = Pick<ContextFile, "label" | "path" | "modifiedAt">;
export function contextFileOrder(sort: ContextFileSort, locale: string) {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  return (left: SortableEntry, right: SortableEntry) =>
    (sort === "modified" ? (right.modifiedAt ?? -Infinity) - (left.modifiedAt ?? -Infinity) : 0) ||
    collator.compare(left.label, right.label) ||
    collator.compare(left.path, right.path);
}

interface InventoryScope {
  readonly environmentId: EnvironmentId;
  readonly sources: readonly string[];
  readonly checkouts: readonly string[];
  readonly revision?: string | null | undefined;
  readonly includeModifiedAt: boolean;
}

const emptyCounts = { images: 0, documents: 0, artifacts: 0, links: 0 };
const emptyInventory = {
  files: [] as ContextFile[],
  counts: emptyCounts,
  pending: false,
  partial: false,
  truncatedSources: [] as string[],
  errors: [] as string[],
};
const idleInventory = Atom.make(emptyInventory);

const inventoryAtom = Atom.family((key: string) => {
  const scope = JSON.parse(key) as InventoryScope;
  const outputs = scope.checkouts.map((cwd) => joinHostPath(cwd, CORE_PROJECT_ARTIFACTS_DIRECTORY));
  return Atom.make((get) => {
    const files = new Map<string, ContextFile>();
    const counts = { ...emptyCounts };
    const errors = new Set<string>();
    const truncatedSources: string[] = [];
    let pendingReads = 0;
    let partial = false;

    function list(cwd: string, directoryPath?: string) {
      const result = get(
        revisionedQuery(
          projectEnvironment.listEntries({
            environmentId: scope.environmentId,
            input: {
              cwd,
              ...(directoryPath !== undefined
                ? { directoryPath, includeGitIgnoreStatus: false }
                : {}),
              ...(scope.includeModifiedAt ? { includeModifiedAt: true } : {}),
            },
          }),
          scope.revision,
        ),
      );
      const value = Option.getOrNull(AsyncResult.value(result));
      if (AsyncResult.isFailure(result)) {
        const cause = Cause.squash(result.cause);
        errors.add(cause instanceof Error ? cause.message : String(cause));
        partial = true;
      } else if (!value) pendingReads++;
      if (value?.truncated) partial = true;
      return value;
    }

    function add(cwd: string, entry: ProjectEntry, generated: boolean) {
      if (entry.kind !== "file") return;
      const file = contextFile(cwd, entry, generated);
      if (
        !generated &&
        outputs.some((root) => workspaceRelativeFilePath(file.absolutePath, root) !== null)
      )
        return;
      const key = normalizeProjectPathForComparison(file.absolutePath);
      if (files.has(key)) return;
      files.set(key, file);
      if (file.category) counts[file.category]++;
      if (generated) counts.artifacts++;
    }

    for (const source of scope.sources) {
      // A visible root can contain local files omitted by its Git-aware index.
      for (const entry of list(source, "")?.entries ?? []) add(source, entry, false);
      const index = list(source);
      if (index?.truncated) truncatedSources.push(source);
      for (const entry of index?.entries ?? []) add(source, entry, false);
    }

    // Outputs can be gitignored. Walk just the real artifacts directories through the same
    // bounded, symlink-checked directory reads used by the expanded file tree.
    const directories: Array<{ cwd: string; path: string }> = [];
    for (const cwd of scope.checkouts) {
      const outputKey = normalizeProjectPathForComparison(
        joinHostPath(cwd, CORE_PROJECT_ARTIFACTS_DIRECTORY),
      );
      const output = list(cwd, "")?.entries.find(
        (entry) =>
          entry.kind === "directory" &&
          normalizeProjectPathForComparison(joinHostPath(cwd, entry.path)) === outputKey,
      );
      if (output) directories.push({ cwd, path: output.path });
    }
    let outstanding = 0;
    for (let i = 0; i < directories.length && outstanding < 8; i++) {
      const dir = directories[i]!;
      const previousPending = pendingReads;
      const listing = list(dir.cwd, dir.path);
      if (!listing) {
        outstanding += pendingReads - previousPending;
        continue;
      }
      for (const entry of listing.entries) {
        if (entry.path.slice(0, entry.path.lastIndexOf("/")) !== dir.path) continue;
        if (entry.kind === "file") add(dir.cwd, entry, true);
        else directories.push({ cwd: dir.cwd, path: entry.path });
      }
    }
    return {
      files: [...files.values()],
      counts,
      pending: pendingReads > 0,
      partial,
      truncatedSources,
      errors: [...errors],
    };
  });
});

interface SearchScope {
  readonly environmentId: EnvironmentId;
  readonly roots: readonly string[];
  readonly query: string;
  readonly revision?: string | null | undefined;
  readonly includeModifiedAt: boolean;
}
const idleMatches = Atom.make({
  files: [] as ContextFile[],
  pending: false,
  errors: [] as string[],
});
const moreMatchesAtom = Atom.family((key: string) => {
  const { environmentId, roots, query, revision, includeModifiedAt } = JSON.parse(
    key,
  ) as SearchScope;
  return Atom.make((get) => {
    const files: ContextFile[] = [];
    const errors = new Set<string>();
    let pending = false;
    for (const cwd of roots) {
      const result = get(
        revisionedQuery(
          projectEnvironment.searchEntries({
            environmentId,
            input: {
              cwd,
              query,
              kind: "file",
              limit: 200,
              ...(includeModifiedAt ? { includeModifiedAt: true } : {}),
            },
          }),
          revision,
        ),
      );
      const value = Option.getOrNull(AsyncResult.value(result));
      if (AsyncResult.isFailure(result)) {
        const cause = Cause.squash(result.cause);
        errors.add(cause instanceof Error ? cause.message : String(cause));
      } else if (!value) pending = true;
      for (const entry of value?.entries ?? []) files.push(contextFile(cwd, entry, false));
    }
    return { files, pending, errors: [...errors] };
  });
});

export function useContextInventory(scope: InventoryScope, enabled: boolean, input: string) {
  const inventory = useAtomValue(enabled ? inventoryAtom(JSON.stringify(scope)) : idleInventory);
  const wanted = inventory.truncatedSources.length
    ? input
        .trim()
        .slice(0, 256)
        .replace(/[\uD800-\uDBFF]$/, "")
    : "";
  const query = useDebouncedValue(wanted, PROJECT_PATH_SEARCH_DEBOUNCE_MS);
  const more = useAtomValue(
    wanted && query
      ? moreMatchesAtom(
          JSON.stringify({
            environmentId: scope.environmentId,
            roots: inventory.truncatedSources,
            query,
            revision: scope.revision,
            includeModifiedAt: scope.includeModifiedAt,
          }),
        )
      : idleMatches,
  );
  return {
    inventory,
    more,
    pending: inventory.pending || more.pending || (wanted !== "" && wanted !== query),
  };
}

export function matchContextFiles(
  files: readonly ContextFile[],
  more: readonly ContextFile[],
  outputRoots: readonly string[],
  input: string,
  filter: ContextFileFilter,
  sort: ContextFileSort,
  locale: string,
) {
  const needle = input.trim().normalize("NFC").toLocaleLowerCase(locale);
  const matches = (file: ContextFile) =>
    (filter === "all" || (filter === "artifacts" ? file.generated : filter === file.category)) &&
    (!needle || file.path.normalize("NFC").toLocaleLowerCase(locale).includes(needle));
  const found = files.filter(matches);
  if (more.length) {
    const seen = new Set(found.map((file) => normalizeProjectPathForComparison(file.absolutePath)));
    for (const file of more) {
      const key = normalizeProjectPathForComparison(file.absolutePath);
      if (
        seen.has(key) ||
        !matches(file) ||
        outputRoots.some((root) => workspaceRelativeFilePath(file.absolutePath, root) !== null)
      )
        continue;
      found.push(file);
      seen.add(key);
    }
  }
  const sorted = found.sort(contextFileOrder(sort, locale));
  return {
    sources: sorted.filter((file) => !file.generated),
    outputs: sorted.filter((file) => file.generated),
  };
}
