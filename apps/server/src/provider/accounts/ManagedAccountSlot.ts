// @effect-diagnostics nodeBuiltinImport:off - Compare canonical native profile paths without creating or modifying them.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { ProviderAccountError, type ProviderAccount } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const sentinelName = ".core-managed-account";
const decodeOwner = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.Literal(1),
      accountId: Schema.String,
      driverKind: Schema.String,
      providerKind: Schema.String,
      createdAt: Schema.String,
    }),
  ),
);
const forbiddenGlobalDirs = [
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
function isInside(parent: string, target: string): boolean {
  const relative = NodePath.relative(parent, target);
  return (
    relative === "" ||
    (!relative.startsWith(".." + NodePath.sep) &&
      relative !== ".." &&
      !NodePath.isAbsolute(relative))
  );
}

/** Already-selected managed slots carry ownership metadata; imported profile directories never did. */
export const verifyLegacyAccountProfile = Effect.fn(
  "ManagedAccountSlot.verifyLegacyAccountProfile",
)(function* (account: ProviderAccount) {
  const home = yield* HostProcess.HomeDirectory;
  const failure = () =>
    new ProviderAccountError({
      code: "slot-security-violation",
      accountId: account.id,
      detail:
        "The selected isolated profile is unavailable. Reconnect the original account or add a separate Agent connection.",
    });
  return yield* Effect.tryPromise({
    try: async () => {
      if (!account.profilePath || !NodePath.isAbsolute(account.profilePath)) throw failure();
      const original = NodePath.resolve(account.profilePath);
      const real = await NodeFSP.realpath(original);
      const realHome = await NodeFSP.realpath(home).catch(() => NodePath.resolve(home));
      for (const location of [original, real]) {
        if (location === NodePath.parse(location).root) throw failure();
        for (const h of [NodePath.resolve(home), realHome]) {
          if (
            location === h ||
            forbiddenGlobalDirs.some((dir) => isInside(NodePath.resolve(h, dir), location))
          )
            throw failure();
        }
      }
      if (!(await NodeFSP.stat(real)).isDirectory()) throw failure();
      if (account.authMethod !== "profile-dir") {
        if (original !== real) throw failure();
        const marker = NodePath.join(real, sentinelName);
        if (!(await NodeFSP.lstat(marker)).isFile()) throw failure();
        const owner = decodeOwner(await NodeFSP.readFile(marker, "utf8"));
        if (
          Option.isNone(owner) ||
          owner.value.accountId !== account.id ||
          owner.value.driverKind !== account.driverKind ||
          owner.value.providerKind !== account.providerKind
        )
          throw failure();
      }
      // An imported path can be an alias: preserve the profile string the native CLI originally used.
      return original;
    },
    catch: failure,
  });
});
