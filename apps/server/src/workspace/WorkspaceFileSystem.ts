// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

import type { AgentDataTransferInput, AgentDataTransferResult } from "@t3tools/contracts";
import { AgentResourceError } from "@t3tools/contracts";
import { transferNativeData } from "./nativeAgentData.ts";
import { ServerConfig } from "../config.ts";
import type {
  FilesystemEntryMetadata,
  FilesystemGetMetadataInput,
  FilesystemGetMetadataResult,
  ProjectMcpProbeInput,
  ProjectMcpProbeResult,
  ProjectModifyFolderInput,
  ProjectReadFileInput,
  ProjectReadFileResult,
  ProjectSkillAssignmentInput,
  ProjectWriteFileInput,
  ProjectWriteOfficeFileInput,
  ProjectWriteFileResult,
} from "@t3tools/contracts";
import { PROJECT_SKILL_DIRECTORIES, ProjectSkillAssignmentError } from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as CoreVersionsStore from "../orchestration-v2/CoreVersionsStore.ts";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { makeIsServerInternalPath } from "../auth/serverInternalPaths.ts";
import * as KnownWorkspaces from "./KnownWorkspaces.ts";
import * as WorkspaceEntries from "./WorkspaceEntries.ts";
import * as WorkspacePaths from "./WorkspacePaths.ts";
import { replaceOfficeTextPackage } from "./officeTextPackage.ts";
import { fileHeaderMimeType } from "./fileHeaderMimeType.ts";
import { toWslDrivePath } from "./wslDrivePath.ts";
import { probeWorkspaceMcp } from "./workspaceMcpProbe.ts";

const PROJECT_READ_FILE_MAX_BYTES = 1024 * 1024;

// NTFS reaches .git through trailing dots/spaces, stream suffixes and GIT~1; compare uppercased names.
const isGitMetadataName = (segment: string) => {
  const name = (segment.split(":")[0] ?? "").replace(/[. ]+$/, "").toUpperCase();
  return name === ".GIT" || name === "GIT~1";
};

export class WorkspaceFileSystemOperationError extends Schema.TaggedError<WorkspaceFileSystemOperationError>()(
  "WorkspaceFileSystemOperationError",
  {
    workspaceRoot: Schema.String,
    relativePath: Schema.String,
    resolvedPath: Schema.String,
    operationPath: Schema.String,
    operation: Schema.Literals([
      "realpath-workspace-root",
      "realpath-target",
      "open",
      "stat",
      "read",
      "close",
      "make-directory",
      "remove-directory",
      "write-file",
    ]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Workspace file operation '${this.operation}' failed at '${this.operationPath}' for resolved path '${this.resolvedPath}' (requested as '${this.relativePath}' in '${this.workspaceRoot}').`;
  }
}

export class WorkspaceFilePathEscapeError extends Schema.TaggedError<WorkspaceFilePathEscapeError>()(
  "WorkspaceFilePathEscapeError",
  {
    workspaceRoot: Schema.String,
    relativePath: Schema.String,
    resolvedWorkspaceRoot: Schema.String,
    resolvedPath: Schema.String,
  },
) {
  override get message(): string {
    return `Workspace file '${this.relativePath}' resolves outside workspace root '${this.workspaceRoot}': ${this.resolvedPath}`;
  }
}

export class WorkspacePathNotFileError extends Schema.TaggedError<WorkspacePathNotFileError>()(
  "WorkspacePathNotFileError",
  {
    workspaceRoot: Schema.String,
    relativePath: Schema.String,
    resolvedPath: Schema.String,
  },
) {
  override get message(): string {
    return `Workspace path '${this.relativePath}' in '${this.workspaceRoot}' is not a file: ${this.resolvedPath}`;
  }
}

export class WorkspaceBinaryFileError extends Schema.TaggedError<WorkspaceBinaryFileError>()(
  "WorkspaceBinaryFileError",
  {
    workspaceRoot: Schema.String,
    relativePath: Schema.String,
    resolvedPath: Schema.String,
  },
) {
  override get message(): string {
    return `Workspace file '${this.relativePath}' in '${this.workspaceRoot}' is binary and cannot be previewed as text.`;
  }
}

export class WorkspaceResourceWriteError extends Schema.TaggedError<WorkspaceResourceWriteError>()(
  "WorkspaceResourceWriteError",
  { reason: Schema.Literals(["changed", "external-path"]) },
) {
  override get message(): string {
    return this.reason === "changed"
      ? "The project file changed elsewhere. Refresh and try again."
      : "Project resources cannot replace linked files or user-level settings.";
  }
}

export const WorkspaceFileSystemError = Schema.Union([
  WorkspaceFileSystemOperationError,
  WorkspaceFilePathEscapeError,
  WorkspacePathNotFileError,
  WorkspaceBinaryFileError,
]);
export type WorkspaceFileSystemError = typeof WorkspaceFileSystemError.Type;

export class WorkspaceFileSystem extends Context.Service<
  WorkspaceFileSystem,
  {
    readonly getMetadata: (
      input: FilesystemGetMetadataInput,
    ) => Effect.Effect<FilesystemGetMetadataResult>;

    readonly readFile: (
      input: ProjectReadFileInput,
    ) => Effect.Effect<
      ProjectReadFileResult,
      WorkspaceFileSystemError | WorkspacePaths.WorkspacePathOutsideRootError
    >;
    readonly probeMcp: (input: ProjectMcpProbeInput) => Effect.Effect<ProjectMcpProbeResult>;
    readonly assignSkill: (
      input: ProjectSkillAssignmentInput,
    ) => Effect.Effect<void, ProjectSkillAssignmentError>;
    readonly transferAgentData: (
      input: AgentDataTransferInput,
    ) => Effect.Effect<AgentDataTransferResult, AgentResourceError>;
    /** Writes inside a known workspace only. */
    readonly writeFile: (
      input: ProjectWriteFileInput,
    ) => Effect.Effect<
      ProjectWriteFileResult,
      | WorkspaceFileSystemError
      | WorkspaceResourceWriteError
      | WorkspacePaths.WorkspacePathOutsideRootError
      | KnownWorkspaces.UnknownWorkspaceError
    >;
    readonly writeOfficeFile: (
      input: ProjectWriteOfficeFileInput,
    ) => Effect.Effect<
      ProjectWriteFileResult,
      | WorkspaceFileSystemError
      | WorkspaceResourceWriteError
      | WorkspacePaths.WorkspacePathOutsideRootError
      | KnownWorkspaces.UnknownWorkspaceError
    >;
    readonly modifyFolder: (
      input: ProjectModifyFolderInput,
    ) => Effect.Effect<
      ProjectWriteFileResult,
      | WorkspaceFileSystemError
      | WorkspacePaths.WorkspacePathOutsideRootError
      | KnownWorkspaces.UnknownWorkspaceError
    >;
  }
>()("t3/workspace/WorkspaceFileSystem") {}

const UTF8_BOM = "\uFEFF";

async function startsWithUtf8Bom(filePath: string): Promise<boolean> {
  const handle = await NodeFSP.open(
    filePath,
    // O_NONBLOCK keeps a FIFO with no writer from hanging the save.
    NodeFS.constants.O_RDONLY |
      (NodeFS.constants.O_NOFOLLOW ?? 0) |
      (NodeFS.constants.O_NONBLOCK ?? 0),
  ).catch(() => null);
  if (!handle) return false;
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(3), 0, 3, 0);
    return bytesRead === 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspacePaths = yield* WorkspacePaths.WorkspacePaths;
  const knownWorkspaces = yield* KnownWorkspaces.KnownWorkspaces;
  const workspaceEntries = yield* WorkspaceEntries.WorkspaceEntries;
  const isServerInternalPath = yield* makeIsServerInternalPath;
  const versions = Option.getOrUndefined(
    yield* Effect.serviceOption(CoreVersionsStore.CoreVersionsStore),
  );
  const withVersions = <A, E, R>(
    input: Pick<ProjectWriteFileInput, "cwd" | "relativePath">,
    edit: Effect.Effect<A, E, R>,
  ) =>
    versions
      ? versions.protectEdit(
          input.cwd,
          path.normalize(input.relativePath).split(path.sep).join("/"),
          edit,
        )
      : edit;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const toHostPath = (requestedPath: string) =>
    toWslDrivePath(requestedPath).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );

  const metadataForPath = Effect.fnUntraced(function* (requestedPath: string) {
    const expandedPath = expandHomePath(
      yield* toHostPath(requestedPath),
      yield* HostProcess.HomeDirectory,
    );
    // Chips ask as soon as an agent's message renders, and touching a network
    // path makes Windows sign in to its host with the user's NTLM credentials.
    if (!path.isAbsolute(expandedPath) || isNetworkPath(expandedPath)) return null;
    const stat = yield* fileSystem.stat(expandedPath).pipe(Effect.option);
    // Server state files answer like missing paths, as readFile refuses them.
    if (stat._tag === "None" || (yield* isServerInternalPath(expandedPath))) return null;
    if (stat.value.type === "Directory") return { kind: "directory" } as const;
    if (stat.value.type !== "File") return { kind: "other" } as const;
    let mimeType: string | undefined;
    if (path.extname(expandedPath) === "" && stat.value.size > 0) {
      mimeType = yield* Effect.tryPromise({
        try: async () => {
          const handle = await NodeFSP.open(
            expandedPath,
            NodeFS.constants.O_RDONLY | NodeFS.constants.O_NONBLOCK,
          );
          try {
            if (!(await handle.stat()).isFile()) return undefined;
            const buffer = Buffer.alloc(512);
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
            return fileHeaderMimeType(buffer.subarray(0, bytesRead));
          } finally {
            await handle.close();
          }
        },
        catch: () => undefined,
      }).pipe(Effect.orElseSucceed(() => undefined));
    }
    return {
      kind: "file",
      byteLength: Number(stat.value.size),
      ...(mimeType === undefined ? {} : { mimeType }),
    } satisfies FilesystemEntryMetadata;
  });

  const getMetadata: WorkspaceFileSystem["Service"]["getMetadata"] = Effect.fn(
    "WorkspaceFileSystem.getMetadata",
  )(function* (input) {
    const paths = [...new Set(input.paths)];
    const entries = yield* Effect.forEach(paths, metadataForPath, { concurrency: 8 });
    const byPath = new Map(paths.map((value, index) => [value, entries[index] ?? null]));
    return { entries: input.paths.map((value) => byPath.get(value) ?? null) };
  });

  /** Both paths must already be real paths. */
  const isInsideRealRoot = (realWorkspaceRoot: string, realPath: string) => {
    const relative = path.relative(realWorkspaceRoot, realPath);
    return !(
      relative.startsWith(`..${path.sep}`) ||
      relative === ".." ||
      path.isAbsolute(relative)
    );
  };

  // Reject Git folders, including renamed bare repos whose config/hooks can execute; paths must be normalized.
  // Stop at linked worktrees' .git files since worktrees can sit inside bare repos.
  const isInGitFolder = async (absolutePath: string) => {
    if (absolutePath.split(path.sep).some(isGitMetadataName)) return true;
    for (let folder = path.dirname(absolutePath); ; folder = path.dirname(folder)) {
      const [head, commondir, objects, refs, dotGit] = await Promise.all(
        ["HEAD", "commondir", "objects", "refs", ".git"].map((name) =>
          NodeFSP.lstat(path.join(folder, name)).catch((error: NodeJS.ErrnoException) => {
            // Any other failure leaves the folder unknown, so the write is refused.
            if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
            throw error;
          }),
        ),
      );
      // Git recognizes HEAD with commondir or objects/refs as a repository.
      if (head && (commondir || (objects && refs))) return true;
      if (dotGit?.isFile() || path.dirname(folder) === folder) return false;
    }
  };

  /**
   * Workspace-relative paths must stay inside the root, symlinks included. An
   * absolute or `~/` path reads a host file in place, such as a report an agent
   * wrote to a temp directory; it gets no root check. A network path does, since
   * Windows signs in to its host with the user's NTLM credentials.
   */
  const resolveReadTarget = Effect.fn("WorkspaceFileSystem.resolveReadTarget")(function* (
    input: ProjectReadFileInput,
  ) {
    const requestedPath = input.relativePath;
    const hostPath =
      requestedPath.startsWith("~/") || requestedPath.startsWith("~\\")
        ? expandHomePath(requestedPath, yield* HostProcess.HomeDirectory)
        : yield* toHostPath(requestedPath);
    if (
      isNetworkPath(hostPath) &&
      !KnownWorkspaces.isWithinRoot(path, path.resolve(hostPath), path.resolve(input.cwd))
    ) {
      return yield* new WorkspacePaths.WorkspacePathOutsideRootError({
        workspaceRoot: input.cwd,
        relativePath: input.relativePath,
      });
    }
    if (path.isAbsolute(hostPath)) {
      // Native realpath hands Windows a `\\?\` path as written, `..` included,
      // so a network path must be the resolved one the check above approved.
      // Others keep POSIX `link/..` semantics, which resolving first would change.
      const absolutePath = isNetworkPath(hostPath) ? path.resolve(hostPath) : hostPath;
      const realTargetPath = yield* Effect.tryPromise({
        try: () => NodeFSP.realpath(absolutePath),
        catch: (cause) =>
          new WorkspaceFileSystemOperationError({
            workspaceRoot: input.cwd,
            relativePath: input.relativePath,
            resolvedPath: absolutePath,
            operationPath: absolutePath,
            operation: "realpath-target",
            cause,
          }),
      }).pipe(
        Effect.catchIf(
          (error) =>
            input.allowMissing === true && (error.cause as NodeJS.ErrnoException).code === "ENOENT",
          () => Effect.succeed(null),
        ),
      );
      return { relativePath: requestedPath, realTargetPath };
    }

    const target = yield* workspacePaths.resolveRelativePathWithinRoot({
      workspaceRoot: input.cwd,
      relativePath: input.relativePath,
    });

    const realWorkspaceRoot = yield* Effect.tryPromise({
      try: () => NodeFSP.realpath(path.resolve(input.cwd)),
      catch: (cause) =>
        new WorkspaceFileSystemOperationError({
          workspaceRoot: input.cwd,
          relativePath: input.relativePath,
          resolvedPath: target.absolutePath,
          operationPath: input.cwd,
          operation: "realpath-workspace-root",
          cause,
        }),
    });
    const resolved = yield* Effect.tryPromise({
      try: async () => {
        let candidate = target.absolutePath;
        for (;;) {
          try {
            return {
              realTargetPath: path.join(
                await NodeFSP.realpath(candidate),
                path.relative(candidate, target.absolutePath),
              ),
              exists: candidate === target.absolutePath,
            };
          } catch (error) {
            if (!input.allowMissing || (error as NodeJS.ErrnoException).code !== "ENOENT") {
              throw error;
            }
            // Like writes, missing reads must check the nearest existing ancestor.
            // An existing entry that cannot resolve is a dangling link, not absence.
            const exists = await NodeFSP.lstat(candidate).then(
              () => true,
              (cause: NodeJS.ErrnoException) => {
                if (cause.code !== "ENOENT") throw cause;
                return false;
              },
            );
            if (exists || path.dirname(candidate) === candidate) throw error;
            candidate = path.dirname(candidate);
          }
        }
      },
      catch: (cause) =>
        new WorkspaceFileSystemOperationError({
          workspaceRoot: input.cwd,
          relativePath: input.relativePath,
          resolvedPath: target.absolutePath,
          operationPath: target.absolutePath,
          operation: "realpath-target",
          cause,
        }),
    });
    if (!isInsideRealRoot(realWorkspaceRoot, resolved.realTargetPath)) {
      return yield* new WorkspaceFilePathEscapeError({
        workspaceRoot: input.cwd,
        relativePath: input.relativePath,
        resolvedWorkspaceRoot: realWorkspaceRoot,
        resolvedPath: resolved.realTargetPath,
      });
    }
    return {
      relativePath: target.relativePath,
      realTargetPath: resolved.exists ? resolved.realTargetPath : null,
    };
  });

  const readFile: WorkspaceFileSystem["Service"]["readFile"] = Effect.fn(
    "WorkspaceFileSystem.readFile",
  )(function* (input) {
    const target = yield* resolveReadTarget(input);
    const absentResult = {
      relativePath: target.relativePath,
      contents: "",
      byteLength: 0,
      truncated: false,
      exists: false,
    };
    const realTargetPath = target.realTargetPath;
    if (realTargetPath === null) return absentResult;
    if (yield* isServerInternalPath(realTargetPath)) {
      return yield* new WorkspacePaths.WorkspacePathOutsideRootError({
        workspaceRoot: input.cwd,
        relativePath: input.relativePath,
      });
    }

    return yield* Effect.acquireUseRelease(
      Effect.tryPromise({
        // Non-blocking opens prevent FIFO hangs before stat rejects them; Windows lacks the flag.
        try: () =>
          NodeFSP.open(
            realTargetPath,
            NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NONBLOCK ?? 0),
          ),
        catch: (cause) =>
          new WorkspaceFileSystemOperationError({
            workspaceRoot: input.cwd,
            relativePath: input.relativePath,
            resolvedPath: realTargetPath,
            operationPath: realTargetPath,
            operation: "open",
            cause,
          }),
      }).pipe(
        Effect.catchIf(
          (error) =>
            input.allowMissing === true && (error.cause as NodeJS.ErrnoException).code === "ENOENT",
          () => Effect.succeed(null),
        ),
      ),
      (handle) =>
        Effect.gen(function* () {
          if (handle === null) return absentResult;
          const stat = yield* Effect.tryPromise({
            try: () => handle.stat(),
            catch: (cause) =>
              new WorkspaceFileSystemOperationError({
                workspaceRoot: input.cwd,
                relativePath: input.relativePath,
                resolvedPath: realTargetPath,
                operationPath: realTargetPath,
                operation: "stat",
                cause,
              }),
          });
          if (!stat.isFile()) {
            return yield* new WorkspacePathNotFileError({
              workspaceRoot: input.cwd,
              relativePath: input.relativePath,
              resolvedPath: realTargetPath,
            });
          }

          const bytesToRead = Math.min(stat.size, PROJECT_READ_FILE_MAX_BYTES);
          const buffer = Buffer.alloc(bytesToRead);
          let offset = 0;
          while (offset < bytesToRead) {
            const { bytesRead } = yield* Effect.tryPromise({
              try: () => handle.read(buffer, offset, bytesToRead - offset, offset),
              catch: (cause) =>
                new WorkspaceFileSystemOperationError({
                  workspaceRoot: input.cwd,
                  relativePath: input.relativePath,
                  resolvedPath: realTargetPath,
                  operationPath: realTargetPath,
                  operation: "read",
                  cause,
                }),
            });
            if (bytesRead <= 0) break;
            offset += bytesRead;
          }
          const fileBytes = buffer.subarray(0, offset);
          const truncated = stat.size > PROJECT_READ_FILE_MAX_BYTES;
          const binaryFileError = () =>
            new WorkspaceBinaryFileError({
              workspaceRoot: input.cwd,
              relativePath: input.relativePath,
              resolvedPath: realTargetPath,
            });
          if (fileBytes.includes(0)) return yield* binaryFileError();
          // Fatal decoding rejects invalid UTF-8, since U+FFFD contents would corrupt the file on save.
          // Streaming decode drops a character the byte limit split, instead of rejecting it.
          const contents = yield* Effect.try({
            try: () =>
              new TextDecoder("utf-8", { fatal: true }).decode(fileBytes, { stream: truncated }),
            catch: binaryFileError,
          });
          return { relativePath: target.relativePath, contents, byteLength: stat.size, truncated };
        }),
      (handle) =>
        handle === null
          ? Effect.void
          : Effect.tryPromise({
              try: () => handle.close(),
              catch: (cause) =>
                new WorkspaceFileSystemOperationError({
                  workspaceRoot: input.cwd,
                  relativePath: input.relativePath,
                  resolvedPath: realTargetPath,
                  operationPath: realTargetPath,
                  operation: "close",
                  cause,
                }),
            }),
    );
  });

  // Resolve existing ancestors and reject dangling links so creation cannot follow symlinks outside root.
  const resolveWriteTarget = Effect.fn("WorkspaceFileSystem.resolveWriteTarget")(function* (
    input: Pick<ProjectWriteFileInput, "cwd" | "relativePath">,
  ) {
    const target = yield* workspacePaths.resolveRelativePathWithinRoot({
      workspaceRoot: input.cwd,
      relativePath: input.relativePath,
    });
    const realWorkspaceRoot = yield* Effect.tryPromise({
      // Resolve `..` in cwd the way the relative path was resolved, before following links.
      try: () => NodeFSP.realpath(path.resolve(input.cwd)),
      catch: (cause) =>
        new WorkspaceFileSystemOperationError({
          workspaceRoot: input.cwd,
          relativePath: input.relativePath,
          resolvedPath: target.absolutePath,
          operationPath: input.cwd,
          operation: "realpath-workspace-root",
          cause,
        }),
    });

    // Split the host path, not the display relativePath: on POSIX `\` is a file name character.
    const segments = path.relative(input.cwd, target.absolutePath).split(path.sep);
    const realTargetPath = yield* Effect.tryPromise({
      try: async () => {
        for (let depth = segments.length; depth > 0; depth--) {
          const candidate = path.join(realWorkspaceRoot, ...segments.slice(0, depth));
          try {
            return path.join(await NodeFSP.realpath(candidate), ...segments.slice(depth));
          } catch (error) {
            // Only a missing entry is skipped; one that exists but cannot resolve is a dangling link.
            const exists = await NodeFSP.lstat(candidate).then(
              () => true,
              () => false,
            );
            if ((error as NodeJS.ErrnoException).code !== "ENOENT" || exists) throw error;
          }
        }
        return path.join(realWorkspaceRoot, ...segments);
      },
      catch: (cause) =>
        new WorkspaceFileSystemOperationError({
          workspaceRoot: input.cwd,
          relativePath: input.relativePath,
          resolvedPath: target.absolutePath,
          operationPath: target.absolutePath,
          operation: "realpath-target",
          cause,
        }),
    });
    // The path as named is checked too: a `.git/config` symlink resolves away the `.git`.
    const namedTargetPath = path.join(realWorkspaceRoot, ...segments);
    const inGitFolder = Effect.fn("WorkspaceFileSystem.inGitFolder")((checkedPath: string) =>
      Effect.tryPromise({
        try: () => isInGitFolder(checkedPath),
        catch: (cause) =>
          new WorkspaceFileSystemOperationError({
            workspaceRoot: input.cwd,
            relativePath: input.relativePath,
            resolvedPath: realTargetPath,
            operationPath: checkedPath,
            operation: "stat",
            cause,
          }),
      }),
    );
    if (
      !isInsideRealRoot(realWorkspaceRoot, realTargetPath) ||
      (yield* inGitFolder(realTargetPath)) ||
      (yield* inGitFolder(namedTargetPath))
    ) {
      return yield* new WorkspaceFilePathEscapeError({
        workspaceRoot: input.cwd,
        relativePath: input.relativePath,
        resolvedWorkspaceRoot: realWorkspaceRoot,
        resolvedPath: realTargetPath,
      });
    }
    return {
      relativePath: target.relativePath,
      realTargetPath,
      namedTargetPath,
      realWorkspaceRoot,
    };
  });

  const edits = yield* Semaphore.make(1);
  const isUserConfiguration = Effect.fn("WorkspaceFileSystem.isUserConfiguration")(function* (
    root: string,
    target: string,
  ) {
    const configuredHome = yield* HostProcess.HomeDirectory;
    const home = yield* Effect.promise(() =>
      NodeFSP.realpath(configuredHome).catch(() => path.resolve(configuredHome)),
    );
    const env = yield* HostProcess.Environment;
    const providerHomes = yield* Effect.promise(() =>
      Promise.all(
        [env.CODEX_HOME, env.CLAUDE_CONFIG_DIR, env.XDG_CONFIG_HOME]
          .filter((directory): directory is string => !!directory && path.isAbsolute(directory))
          .map((directory) => NodeFSP.realpath(directory).catch(() => path.resolve(directory))),
      ),
    );
    return (
      isInsideRealRoot(root, home) ||
      providerHomes.some((directory) => isInsideRealRoot(directory, target)) ||
      [
        ".cc-switch",
        ".config",
        ".codex",
        ".claude",
        ".agents",
        ".gemini",
        ".opencode",
        ".cursor",
      ].some((directory) => isInsideRealRoot(path.join(home, directory), target))
    );
  });

  const saveFile = Effect.fn("WorkspaceFileSystem.saveFile")(function* (
    input: ProjectWriteFileInput,
  ) {
    const target = yield* resolveWriteTarget(input);
    const realTargetPath = target.realTargetPath;
    const expected = input.expectedContents;
    if (
      (yield* isServerInternalPath(realTargetPath)) ||
      (expected !== undefined &&
        (realTargetPath !== target.namedTargetPath ||
          (yield* isUserConfiguration(target.realWorkspaceRoot, realTargetPath))))
    ) {
      return yield* new WorkspaceResourceWriteError({ reason: "external-path" });
    }
    const replacesFile =
      expected === undefined
        ? yield* fileSystem.exists(realTargetPath).pipe(Effect.orElseSucceed(() => false))
        : expected !== null;
    // readFile decodes the BOM away, so an editor save would otherwise drop it from the file.
    const keepsBom =
      expected === undefined &&
      replacesFile &&
      !input.contents.startsWith(UTF8_BOM) &&
      (yield* Effect.promise(() => startsWithUtf8Bom(realTargetPath)));
    const contents = keepsBom ? UTF8_BOM + input.contents : input.contents;

    yield* fileSystem.makeDirectory(path.dirname(realTargetPath), { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new WorkspaceFileSystemOperationError({
            workspaceRoot: input.cwd,
            relativePath: input.relativePath,
            resolvedPath: realTargetPath,
            operationPath: path.dirname(realTargetPath),
            operation: "make-directory",
            cause,
          }),
      ),
    );
    const failure = yield* Effect.tryPromise({
      // A symlink swapped in after the check is not followed. Windows lacks O_NOFOLLOW.
      try: async () => {
        if (expected === undefined) {
          await NodeFSP.writeFile(realTargetPath, contents, {
            flag:
              NodeFS.constants.O_WRONLY |
              NodeFS.constants.O_CREAT |
              NodeFS.constants.O_TRUNC |
              (NodeFS.constants.O_NOFOLLOW ?? 0),
          });
          return null;
        }
        const parent = path.dirname(realTargetPath);
        if ((await NodeFSP.realpath(parent)) !== parent) return "external-path" as const;
        if (expected === null) {
          return NodeFSP.writeFile(realTargetPath, contents, { flag: "wx" }).then(
            () => null,
            (error: NodeJS.ErrnoException) => {
              if (error.code === "EEXIST") return "changed" as const;
              throw error;
            },
          );
        }
        const status = await NodeFSP.lstat(realTargetPath).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
        if (!status) return "changed" as const;
        if (!status.isFile() || status.nlink !== 1) return "external-path" as const;
        if (status.size > PROJECT_READ_FILE_MAX_BYTES) return "changed" as const;
        const staging = await NodeFSP.mkdtemp(path.join(parent, ".core-resource-"));
        try {
          const next = path.join(staging, "next");
          await NodeFSP.writeFile(next, contents, { mode: status.mode });
          await NodeFSP.chmod(next, status.mode);
          const current = await NodeFSP.lstat(realTargetPath).catch(
            (error: NodeJS.ErrnoException) => {
              if (error.code === "ENOENT") return null;
              throw error;
            },
          );
          if (
            !current ||
            current.ino !== status.ino ||
            current.dev !== status.dev ||
            current.size !== status.size ||
            current.mtimeMs !== status.mtimeMs
          )
            return "changed" as const;
          if (!current.isFile() || current.nlink !== 1) return "external-path" as const;
          const bytes = await NodeFSP.readFile(realTargetPath);
          const text = bytes.toString("utf8");
          if (text.replace(/^\uFEFF/u, "") !== expected) return "changed" as const;
          if (text.startsWith(UTF8_BOM) && !contents.startsWith(UTF8_BOM)) {
            await NodeFSP.writeFile(next, UTF8_BOM + contents);
            const sameFile = await NodeFSP.readFile(realTargetPath);
            if (!sameFile.equals(bytes)) return "changed" as const;
          }
          await NodeFSP.rename(next, realTargetPath);
          return null;
        } finally {
          await NodeFSP.rm(staging, { recursive: true, force: true });
        }
      },
      catch: (cause) =>
        new WorkspaceFileSystemOperationError({
          workspaceRoot: input.cwd,
          relativePath: input.relativePath,
          resolvedPath: realTargetPath,
          operationPath: realTargetPath,
          operation: "write-file",
          cause,
        }),
    });
    if (failure) return yield* new WorkspaceResourceWriteError({ reason: failure });
    return { relativePath: target.relativePath, replacesFile };
  });

  const writeFile: WorkspaceFileSystem["Service"]["writeFile"] = Effect.fn(
    "WorkspaceFileSystem.writeFile",
  )(function* (input) {
    yield* knownWorkspaces.assertContains(input.cwd);
    const { relativePath, replacesFile } = yield* edits.withPermit(
      withVersions(input, saveFile(input)),
    );
    // Editor autosave overwrites existing files, which leaves the indexed paths unchanged, and
    // fff's watcher applies the new contents on its own. A forced rescan re-walks the whole
    // workspace, and the save would wait for it.
    if (!replacesFile) {
      yield* workspaceEntries.refresh(input.cwd);
    }
    return { relativePath };
  });

  const writeOfficeFile: WorkspaceFileSystem["Service"]["writeOfficeFile"] = Effect.fn(
    "WorkspaceFileSystem.writeOfficeFile",
  )(function* (input) {
    yield* knownWorkspaces.assertContains(input.cwd);
    return yield* edits.withPermit(
      withVersions(
        input,
        Effect.gen(function* () {
          const target = yield* resolveWriteTarget(input);
          if (
            target.realTargetPath !== target.namedTargetPath ||
            (yield* isUserConfiguration(target.realWorkspaceRoot, target.realTargetPath)) ||
            (yield* isServerInternalPath(target.realTargetPath))
          )
            return yield* new WorkspaceResourceWriteError({ reason: "external-path" });
          const failure = yield* Effect.tryPromise({
            try: () =>
              replaceOfficeTextPackage(
                target.realTargetPath,
                input.contentsBase64,
                input.expectedSha256,
              ),
            catch: (cause) =>
              new WorkspaceFileSystemOperationError({
                workspaceRoot: input.cwd,
                relativePath: input.relativePath,
                resolvedPath: target.realTargetPath,
                operationPath: target.realTargetPath,
                operation: "write-file",
                cause,
              }),
          });
          if (failure) return yield* new WorkspaceResourceWriteError({ reason: failure });
          return { relativePath: target.relativePath };
        }),
      ),
    );
  });

  const modifyFolder: WorkspaceFileSystem["Service"]["modifyFolder"] = Effect.fn(
    "WorkspaceFileSystem.modifyFolder",
  )(function* (input) {
    yield* knownWorkspaces.assertContains(input.cwd);
    const target = yield* resolveWriteTarget(input);
    if (
      target.realTargetPath === target.realWorkspaceRoot ||
      target.realTargetPath !== target.namedTargetPath ||
      (yield* isServerInternalPath(target.realTargetPath))
    ) {
      return yield* new WorkspacePaths.WorkspacePathOutsideRootError({
        workspaceRoot: input.cwd,
        relativePath: input.relativePath,
      });
    }
    const operation = input.action === "create" ? "make-directory" : "remove-directory";
    yield* Effect.tryPromise({
      try: () =>
        input.action === "create"
          ? NodeFSP.mkdir(target.realTargetPath)
          : NodeFSP.rmdir(target.realTargetPath),
      catch: (cause) =>
        new WorkspaceFileSystemOperationError({
          workspaceRoot: input.cwd,
          relativePath: input.relativePath,
          resolvedPath: target.realTargetPath,
          operationPath: target.realTargetPath,
          operation,
          cause,
        }),
    });
    yield* workspaceEntries.refresh(input.cwd);
    return { relativePath: target.relativePath };
  });

  const probeMcp: WorkspaceFileSystem["Service"]["probeMcp"] = Effect.fn(
    "WorkspaceFileSystem.probeMcp",
  )(function* (input) {
    const known = yield* knownWorkspaces.assertContains(input.cwd).pipe(Effect.result);
    if (known._tag === "Failure") return { status: "unreachable" };
    return yield* probeWorkspaceMcp(spawner, input);
  });

  const skillAssignmentPath = Effect.fn("WorkspaceFileSystem.skillAssignmentPath")(function* (
    cwd: string,
    relativePath: string,
  ) {
    yield* knownWorkspaces
      .assertContains(cwd)
      .pipe(
        Effect.mapError(
          (cause) => new ProjectSkillAssignmentError({ reason: "invalid-path", cause }),
        ),
      );
    const parts = relativePath.split("/");
    const folder = parts.pop()!;
    const parent = yield* resolveWriteTarget({ cwd, relativePath: parts.join("/") }).pipe(
      Effect.mapError(
        (cause) => new ProjectSkillAssignmentError({ reason: "invalid-path", cause }),
      ),
    );
    const target = path.join(parent.realTargetPath, folder);
    if (
      parent.realTargetPath !== parent.namedTargetPath ||
      (yield* isUserConfiguration(parent.realWorkspaceRoot, target)) ||
      (yield* isServerInternalPath(target))
    ) {
      return yield* new ProjectSkillAssignmentError({ reason: "invalid-path" });
    }
    return target;
  });

  const assignSkill: WorkspaceFileSystem["Service"]["assignSkill"] = Effect.fn(
    "WorkspaceFileSystem.assignSkill",
  )(function* ({ cwd, originCwd, source, folder, enabled, document }) {
    if (
      !/^[a-z0-9][a-z0-9._-]{0,127}$/iu.test(folder) ||
      folder.endsWith(".") ||
      /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(folder) ||
      (document !== undefined && (!enabled || originCwd !== undefined))
    ) {
      return yield* new ProjectSkillAssignmentError({ reason: "invalid-path" });
    }
    const relativePath = `${PROJECT_SKILL_DIRECTORIES[source]}/${folder}`;
    const savedPath = `.core/disabled-skills/${source}/${folder}`;
    const platform = yield* HostProcess.Platform;
    const changed = yield* edits.withPermit(
      Effect.gen(function* () {
        const active = yield* skillAssignmentPath(cwd, relativePath);
        const saved = yield* skillAssignmentPath(cwd, savedPath);
        const origin =
          enabled && originCwd && originCwd !== cwd
            ? yield* skillAssignmentPath(originCwd, relativePath)
            : undefined;
        const savedOrigin =
          origin && originCwd ? yield* skillAssignmentPath(originCwd, savedPath) : undefined;
        const change = yield* Effect.tryPromise({
          try: async () => {
            const status = (target: string) =>
              NodeFSP.lstat(target).catch((error: NodeJS.ErrnoException) => {
                if (error.code === "ENOENT") return null;
                throw error;
              });
            const [activeStatus, savedStatus] = await Promise.all([status(active), status(saved)]);
            const isSkillEntry = (entry: NodeFS.Stats) =>
              entry.isDirectory() || entry.isSymbolicLink();
            if (
              (activeStatus && !isSkillEntry(activeStatus)) ||
              (savedStatus && !isSkillEntry(savedStatus)) ||
              (document !== undefined && (activeStatus || savedStatus))
            )
              return "conflict";
            if (activeStatus && savedStatus) {
              if (
                !activeStatus.isSymbolicLink() ||
                !savedStatus.isSymbolicLink() ||
                (await NodeFSP.readlink(active)) !== (await NodeFSP.readlink(saved))
              )
                return "conflict";
              await NodeFSP.unlink(enabled ? saved : active);
              return "changed";
            }
            if ((enabled && activeStatus) || (!enabled && !activeStatus)) return null;
            const donor = origin && (await status(origin)) ? origin : savedOrigin;
            const from = enabled ? (savedStatus ? saved : donor) : active;
            const fromStatus = from ? await status(from) : null;
            if (
              document === undefined &&
              (!from ||
                !fromStatus ||
                (!fromStatus.isSymbolicLink() &&
                  (!fromStatus.isDirectory() ||
                    !(await status(path.join(from, "SKILL.md")))?.isFile())))
            )
              return "missing";
            const to = enabled ? active : saved;
            await NodeFSP.mkdir(path.dirname(to), { recursive: true });
            if (from && from === donor && fromStatus?.isSymbolicLink() && origin) {
              const link = path.resolve(path.dirname(origin), await NodeFSP.readlink(from));
              const skill = await NodeFSP.stat(path.join(link, "SKILL.md")).catch(
                (error: NodeJS.ErrnoException) => {
                  if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
                  throw error;
                },
              );
              if (!skill?.isFile()) return "missing";
              await NodeFSP.symlink(link, to, platform === "win32" ? "junction" : "dir");
            } else if (document !== undefined || (from && from === donor)) {
              const staging = await NodeFSP.mkdtemp(path.join(path.dirname(to), ".core-skill-"));
              const copy = path.join(staging, "skill");
              try {
                if (document !== undefined) {
                  await NodeFSP.mkdir(copy);
                  await NodeFSP.writeFile(path.join(copy, "SKILL.md"), document);
                } else if (from)
                  await NodeFSP.cp(from, copy, {
                    recursive: true,
                    errorOnExist: true,
                    force: false,
                    filter: async (file) => {
                      const entry = await NodeFSP.lstat(file);
                      if (!entry.isDirectory() && !entry.isFile())
                        throw new Error("Skill includes an unsupported file type");
                      return ![".git", ".core-skill-assignment"].includes(
                        path.basename(file).toLowerCase(),
                      );
                    },
                  });
                if (await status(to)) return "conflict";
                await NodeFSP.rename(copy, to);
              } finally {
                await NodeFSP.rm(staging, { recursive: true, force: true });
              }
            } else if (from) {
              if (await status(to)) return "conflict";
              await NodeFSP.rename(from, to);
            }
            return "changed";
          },
          catch: (cause) => new ProjectSkillAssignmentError({ reason: "operation-failed", cause }),
        });
        if (change === "conflict" || change === "missing")
          return yield* new ProjectSkillAssignmentError({ reason: change });
        return change === "changed";
      }),
    );
    if (changed) yield* workspaceEntries.refresh(cwd);
  });

  const dataTransferLock = yield* Semaphore.make(1);
  const { stateDir } = yield* ServerConfig;
  const transferAgentData = Effect.fn("WorkspaceFileSystem.transferAgentData")(function* (
    input: AgentDataTransferInput,
  ) {
    const home = yield* HostProcess.HomeDirectory;
    const env = yield* HostProcess.Environment;
    return yield* Effect.tryPromise({
      try: () => transferNativeData(home, stateDir, env, input),
      catch: () => new AgentResourceError({ reason: "unavailable" }),
    }).pipe(dataTransferLock.withPermits(1));
  });
  return WorkspaceFileSystem.of({
    getMetadata,
    readFile,
    writeFile,
    modifyFolder,
    probeMcp,
    assignSkill,
    transferAgentData,
    writeOfficeFile,
  });
});

export const layer = Layer.effect(WorkspaceFileSystem, make);
