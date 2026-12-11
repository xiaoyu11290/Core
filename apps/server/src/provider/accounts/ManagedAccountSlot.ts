// @effect-diagnostics nodeBuiltinImport:off - Symlink inspection and realpath checks use node:fs/promises directly for cross-platform safety.
import * as NodeFSP from "node:fs/promises";
import * as NodeCrypto from "node:crypto";
import {
  ProviderAccountError,
  type ProviderAccountId,
  type ProviderAccountProviderKind,
  type ProviderDriverKind,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

export const MANAGED_ACCOUNT_SENTINEL_FILENAME = ".core-managed-account";

export const ManagedAccountSentinel = Schema.Struct({
  version: Schema.Literal(1),
  accountId: Schema.String,
  driverKind: Schema.String,
  providerKind: Schema.String,
  createdAt: Schema.String,
});
export type ManagedAccountSentinel = typeof ManagedAccountSentinel.Type;

const decodeSentinel = Schema.decodeUnknownEffect(Schema.fromJsonString(ManagedAccountSentinel));
const decodeSentinelSync = Schema.decodeUnknownSync(Schema.fromJsonString(ManagedAccountSentinel));
const encodeSentinel = Schema.encodeSync(Schema.fromJsonString(ManagedAccountSentinel));

const SAFE_SEGMENT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

/** Entries that MUST NEVER be shared or symlinked across Claude accounts. */
export const CLAUDE_ISOLATED_BLACKLIST = new Set([
  ".credentials.json",
  ".claude.json",
  "statsig",
  "cache",
  "debug",
  "todos",
  "session-env",
  "file-history",
  ".locks",
  MANAGED_ACCOUNT_SENTINEL_FILENAME,
]);

/** Non-credential Claude continuity entries safely shared across Core-managed accounts. */
const CLAUDE_SHARED_CONTINUITY_ENTRIES = [
  { name: "projects", kind: "directory" as const },
  { name: "skills", kind: "directory" as const },
  { name: "history.jsonl", kind: "file" as const },
] as const;

const FORBIDDEN_GLOBAL_SUBDIRS = [
  ".cc-switch",
  ".codex",
  ".claude",
  ".gemini",
  ".dsh",
  ".orca",
  ".config/opencode",
  ".local/share/opencode",
  ".config/github-copilot",
  ".config/gh",
];

function slotViolation(detail: string, accountId?: ProviderAccountId): ProviderAccountError {
  return new ProviderAccountError({
    code: "slot-security-violation",
    detail,
    ...(accountId === undefined ? {} : { accountId }),
  });
}

function isPathInside(parent: string, child: string, path: Path.Path): boolean {
  const rel = path.relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Ensures a path is never the user's home directory, filesystem root, or any global
 * CLI login directory (`~/.codex`, `~/.claude`, `~/.gemini`, `~/.dsh`, `~/.orca`, etc.).
 */
export const assertNotGlobalUserConfigPath = Effect.fn(
  "ManagedAccountSlot.assertNotGlobalUserConfigPath",
)(function* (candidatePath: string, accountId?: ProviderAccountId) {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedHome = path.resolve(home);
  const realHome = yield* Effect.tryPromise({
    try: () => NodeFSP.realpath(resolvedHome),
    catch: () => slotViolation(`Failed to resolve realpath of '${resolvedHome}'.`, accountId),
  }).pipe(Effect.orElseSucceed(() => resolvedHome));
  const realCandidate = yield* Effect.tryPromise({
    try: () => NodeFSP.realpath(resolvedCandidate),
    catch: () => slotViolation(`Failed to resolve realpath of '${resolvedCandidate}'.`, accountId),
  }).pipe(Effect.orElseSucceed(() => resolvedCandidate));

  for (const target of [resolvedCandidate, realCandidate]) {
    if (target === path.parse(target).root || target === resolvedHome || target === realHome) {
      return yield* slotViolation(
        `Refusing to use root or home directory '${candidatePath}' as an account slot.`,
        accountId,
      );
    }
    for (const baseHome of new Set([resolvedHome, realHome])) {
      for (const subdir of FORBIDDEN_GLOBAL_SUBDIRS) {
        const forbidden = path.resolve(baseHome, subdir);
        if (target === forbidden || isPathInside(forbidden, target, path)) {
          return yield* slotViolation(
            `Refusing to access global user credential directory '${forbidden}'.`,
            accountId,
          );
        }
      }
    }
  }
});

const managedAccountsRootDir = Effect.fn("ManagedAccountSlot.managedAccountsRootDir")(function* (
  stateDir: string,
  driverKind: ProviderDriverKind,
) {
  const path = yield* Path.Path;
  if (!SAFE_SEGMENT_PATTERN.test(driverKind)) {
    return yield* slotViolation(`Invalid driver segment '${driverKind}'.`);
  }
  return path.resolve(stateDir, "providers", driverKind, "accounts");
});

export const managedAccountSlotPath = Effect.fn("ManagedAccountSlot.managedAccountSlotPath")(
  function* (stateDir: string, driverKind: ProviderDriverKind, accountId: ProviderAccountId) {
    const path = yield* Path.Path;
    if (!SAFE_SEGMENT_PATTERN.test(accountId)) {
      return yield* slotViolation(`Invalid accountId '${accountId}'.`, accountId);
    }
    const root = yield* managedAccountsRootDir(stateDir, driverKind);
    const slot = path.resolve(root, accountId);
    if (!isPathInside(root, slot, path)) {
      return yield* slotViolation(
        `Account slot '${slot}' escapes managed root '${root}'.`,
        accountId,
      );
    }
    yield* assertNotGlobalUserConfigPath(slot, accountId);
    return { root, slot };
  },
);

/**
 * Verifies via `realpath` that `slotPath` is strictly inside the managed accounts root
 * and holds a matching `.core-managed-account` sentinel for `expectedAccountId`.
 */
export const verifyManagedAccountSlot = Effect.fn("ManagedAccountSlot.verifyManagedAccountSlot")(
  function* (input: {
    readonly stateDir: string;
    readonly driverKind: ProviderDriverKind;
    readonly accountId: ProviderAccountId;
    readonly slotPath: string;
  }) {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    yield* assertNotGlobalUserConfigPath(input.slotPath, input.accountId);
    const root = yield* managedAccountsRootDir(input.stateDir, input.driverKind);
    const realRoot = yield* Effect.tryPromise({
      try: () => NodeFSP.realpath(root),
      catch: () =>
        slotViolation(`Managed accounts root '${root}' does not exist.`, input.accountId),
    });
    const realSlot = yield* Effect.tryPromise({
      try: () => NodeFSP.realpath(input.slotPath),
      catch: () =>
        slotViolation(`Managed account slot '${input.slotPath}' does not exist.`, input.accountId),
    });
    if (!isPathInside(realRoot, realSlot, path)) {
      return yield* slotViolation(
        `Resolved slot '${realSlot}' escapes managed root '${realRoot}'.`,
        input.accountId,
      );
    }
    const sentinelPath = path.join(realSlot, MANAGED_ACCOUNT_SENTINEL_FILENAME);
    const rawSentinel = yield* fs
      .readFileString(sentinelPath)
      .pipe(
        Effect.mapError(() =>
          slotViolation(
            `Missing or unreadable sentinel '${MANAGED_ACCOUNT_SENTINEL_FILENAME}' in slot '${realSlot}'.`,
            input.accountId,
          ),
        ),
      );
    const sentinel = yield* decodeSentinel(rawSentinel).pipe(
      Effect.mapError(() =>
        slotViolation(`Invalid sentinel metadata in slot '${realSlot}'.`, input.accountId),
      ),
    );
    if (sentinel.accountId !== input.accountId) {
      return yield* slotViolation(
        `Sentinel accountId mismatch: expected '${input.accountId}', found '${sentinel.accountId}'.`,
        input.accountId,
      );
    }
    return { realRoot, realSlot, sentinel };
  },
);

export const verifyAccountProfile = Effect.fn("ManagedAccountSlot.verifyAccountProfile")(
  function* (account: {
    readonly id: ProviderAccountId;
    readonly providerKind: string;
    readonly driverKind: string;
    readonly authMethod: string;
    readonly profilePath: string;
  }) {
    const path = yield* Path.Path;
    yield* assertNotGlobalUserConfigPath(account.profilePath, account.id);
    const fail = () =>
      slotViolation(
        "The selected account profile is missing or does not belong to this account.",
        account.id,
      );
    yield* Effect.tryPromise({
      try: async () => {
        const original = account.profilePath;
        const real = await NodeFSP.realpath(original);
        if (!path.isAbsolute(original) || !(await NodeFSP.stat(real)).isDirectory()) throw fail();
        if (account.authMethod === "profile-dir") return;
        const parent = await NodeFSP.realpath(path.dirname(original));
        if (real !== path.join(parent, account.id) || path.basename(original) !== account.id)
          throw fail();
        const marker = path.join(real, MANAGED_ACCOUNT_SENTINEL_FILENAME);
        if (!(await NodeFSP.lstat(marker)).isFile()) throw fail();
        const owner = decodeSentinelSync(await NodeFSP.readFile(marker, "utf8"));
        if (
          owner.accountId !== account.id ||
          owner.driverKind !== account.driverKind ||
          owner.providerKind !== account.providerKind
        )
          throw fail();
      },
      catch: fail,
    });
  },
);

/** Creates an isolated `0o700` managed account slot with a `0o600` sentinel file. */
export const ensureManagedAccountSlot = Effect.fn("ManagedAccountSlot.ensureManagedAccountSlot")(
  function* (input: {
    readonly stateDir: string;
    readonly driverKind: ProviderDriverKind;
    readonly providerKind: ProviderAccountProviderKind;
    readonly accountId: ProviderAccountId;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { root, slot } = yield* managedAccountSlotPath(
      input.stateDir,
      input.driverKind,
      input.accountId,
    );
    yield* fs
      .makeDirectory(root, { recursive: true })
      .pipe(
        Effect.mapError(() =>
          slotViolation(`Could not create managed root '${root}'.`, input.accountId),
        ),
      );
    yield* fs.chmod(root, 0o700).pipe(Effect.ignore);
    yield* fs
      .makeDirectory(slot, { recursive: true })
      .pipe(
        Effect.mapError(() =>
          slotViolation(`Could not create account slot '${slot}'.`, input.accountId),
        ),
      );
    yield* fs.chmod(slot, 0o700).pipe(Effect.ignore);

    const sentinelPath = path.join(slot, MANAGED_ACCOUNT_SENTINEL_FILENAME);
    const exists = yield* fs.exists(sentinelPath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      const sentinel: ManagedAccountSentinel = {
        version: 1,
        accountId: input.accountId,
        driverKind: input.driverKind,
        providerKind: input.providerKind,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      };
      const tmp = `${sentinelPath}.${NodeCrypto.randomUUID()}.tmp`;
      yield* Effect.gen(function* () {
        yield* fs.writeFileString(tmp, `${encodeSentinel(sentinel)}\n`);
        yield* fs.chmod(tmp, 0o600);
        yield* fs.rename(tmp, sentinelPath);
        yield* fs.chmod(sentinelPath, 0o600);
      }).pipe(
        Effect.catch(() =>
          fs
            .remove(tmp)
            .pipe(
              Effect.ignore,
              Effect.andThen(
                Effect.fail(
                  slotViolation(`Could not write sentinel file in '${slot}'.`, input.accountId),
                ),
              ),
            ),
        ),
      );
    }

    const verified = yield* verifyManagedAccountSlot({
      stateDir: input.stateDir,
      driverKind: input.driverKind,
      accountId: input.accountId,
      slotPath: slot,
    });
    return verified.realSlot;
  },
);

/** Writes a `0o600` file inside a verified managed account slot via atomic temp + rename. */
export const writeManagedSlotFile = Effect.fn("ManagedAccountSlot.writeManagedSlotFile")(
  function* (input: {
    readonly stateDir: string;
    readonly driverKind: ProviderDriverKind;
    readonly accountId: ProviderAccountId;
    readonly slotPath: string;
    readonly relativePath: string;
    readonly content: string | Uint8Array;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { realSlot } = yield* verifyManagedAccountSlot(input);
    const targetPath = path.resolve(realSlot, input.relativePath);
    if (!isPathInside(realSlot, targetPath, path)) {
      return yield* slotViolation(
        `Refusing to write '${input.relativePath}' outside managed slot '${realSlot}'.`,
        input.accountId,
      );
    }
    const parentDir = path.dirname(targetPath);
    yield* fs
      .makeDirectory(parentDir, { recursive: true })
      .pipe(
        Effect.mapError(() =>
          slotViolation(`Failed to create directory '${parentDir}' in slot.`, input.accountId),
        ),
      );
    yield* fs.chmod(parentDir, 0o700).pipe(Effect.ignore);
    const tmp = `${targetPath}.${NodeCrypto.randomUUID()}.tmp`;
    yield* Effect.gen(function* () {
      if (typeof input.content === "string") {
        yield* fs.writeFileString(tmp, input.content);
      } else {
        yield* fs.writeFile(tmp, input.content);
      }
      yield* fs.chmod(tmp, 0o600);
      yield* fs.rename(tmp, targetPath);
      yield* fs.chmod(targetPath, 0o600);
    }).pipe(
      Effect.catch(() =>
        fs
          .remove(tmp)
          .pipe(
            Effect.ignore,
            Effect.andThen(
              Effect.fail(
                slotViolation(
                  `Failed to write file '${input.relativePath}' in slot.`,
                  input.accountId,
                ),
              ),
            ),
          ),
      ),
    );
    return targetPath;
  },
);

/** Safely deletes a managed account slot after verifying realpath and sentinel ownership. */
export const removeManagedAccountSlot = Effect.fn("ManagedAccountSlot.removeManagedAccountSlot")(
  function* (input: {
    readonly stateDir: string;
    readonly driverKind: ProviderDriverKind;
    readonly accountId: ProviderAccountId;
    readonly slotPath: string;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(input.slotPath)
      .pipe(
        Effect.mapError(() =>
          slotViolation("Could not inspect managed account slot before cleanup.", input.accountId),
        ),
      );
    if (!exists) return;
    const { realSlot } = yield* verifyManagedAccountSlot(input);
    yield* fs
      .remove(realSlot, { recursive: true, force: true })
      .pipe(
        Effect.mapError(() =>
          slotViolation(`Failed to remove managed slot '${realSlot}'.`, input.accountId),
        ),
      );
  },
);

/**
 * Sets up safe cross-account continuity symlinks (`projects/`, `skills/`, `history.jsonl`)
 * inside a Core-managed Claude `CLAUDE_CONFIG_DIR` slot while strictly isolating all
 * blacklisted auth/runtime entries (`.credentials.json`, `.claude.json`, `statsig`, etc.).
 */
export const ensureClaudeSlotContinuity = Effect.fn(
  "ManagedAccountSlot.ensureClaudeSlotContinuity",
)(function* (input: {
  readonly stateDir: string;
  readonly driverKind: ProviderDriverKind;
  readonly accountId: ProviderAccountId;
  readonly slotPath: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { realSlot } = yield* verifyManagedAccountSlot(input);
  const sharedRoot = path.resolve(
    input.stateDir,
    "providers",
    input.driverKind,
    "shared-continuity",
  );
  yield* assertNotGlobalUserConfigPath(sharedRoot, input.accountId);
  yield* fs
    .makeDirectory(sharedRoot, { recursive: true })
    .pipe(
      Effect.mapError(() =>
        slotViolation(
          `Could not prepare Claude continuity directory '${sharedRoot}'.`,
          input.accountId,
        ),
      ),
    );
  yield* fs.chmod(sharedRoot, 0o700).pipe(Effect.ignore);

  for (const entry of CLAUDE_SHARED_CONTINUITY_ENTRIES) {
    if (CLAUDE_ISOLATED_BLACKLIST.has(entry.name)) continue;
    const sharedTarget = path.join(sharedRoot, entry.name);
    if (entry.kind === "directory") {
      yield* fs.makeDirectory(sharedTarget, { recursive: true }).pipe(Effect.ignore);
    } else {
      const targetExists = yield* fs.exists(sharedTarget).pipe(Effect.orElseSucceed(() => false));
      if (!targetExists) {
        yield* fs.writeFileString(sharedTarget, "").pipe(Effect.ignore);
        yield* fs.chmod(sharedTarget, 0o600).pipe(Effect.ignore);
      }
    }

    const linkPath = path.join(realSlot, entry.name);
    const stat = yield* Effect.tryPromise({
      try: () => NodeFSP.lstat(linkPath),
      catch: () => slotViolation(`Could not inspect '${linkPath}'.`, input.accountId),
    }).pipe(Effect.orElseSucceed(() => null));
    if (stat !== null) {
      if (stat.isSymbolicLink()) {
        const currentTarget = yield* Effect.tryPromise({
          try: () => NodeFSP.readlink(linkPath),
          catch: () => slotViolation(`Could not read symlink '${linkPath}'.`, input.accountId),
        }).pipe(Effect.orElseSucceed(() => ""));
        if (path.resolve(realSlot, currentTarget) === path.resolve(sharedTarget)) {
          continue;
        }
        yield* Effect.tryPromise({
          try: () => NodeFSP.unlink(linkPath),
          catch: () => slotViolation(`Could not unlink '${linkPath}'.`, input.accountId),
        }).pipe(Effect.ignore);
      } else {
        // Never overwrite a non-symlink user/local file or directory silently.
        continue;
      }
    }
    yield* Effect.tryPromise({
      try: () =>
        NodeFSP.symlink(sharedTarget, linkPath, entry.kind === "directory" ? "dir" : "file"),
      catch: () => slotViolation(`Could not create symlink '${linkPath}'.`, input.accountId),
    }).pipe(Effect.ignore);
  }

  return sharedRoot;
});
