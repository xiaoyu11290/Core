// @effect-diagnostics nodeBuiltinImport:off - Token activation uses same-directory atomic rename and canonical path checks.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import { ProviderAccountError, type ProviderAccount } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import {
  MANAGED_ACCOUNT_SENTINEL_FILENAME,
  verifyManagedAccountSlot,
} from "./ManagedAccountSlot.ts";

const decodeNativeAntigravityToken = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      token: Schema.Struct({
        access_token: Schema.NonEmptyString,
        refresh_token: Schema.NonEmptyString,
      }),
    }),
  ),
);

export const isNativeAntigravityToken = (text: string) =>
  Option.isSome(decodeNativeAntigravityToken(text));
export const antigravityTokenFilename = (text: string) =>
  isNativeAntigravityToken(text) ? "antigravity-oauth-token" : "acp_token.json";
const names = {
  codex: "auth.json",
  claude: ".credentials.json",
  antigravity: "antigravity-acp/acp_token.json",
  opencode: "data/opencode/auth.json",
} as const;
const lock = Semaphore.makeUnsafe(1);
const missing = (e: unknown) => !!e && typeof e === "object" && "code" in e && e.code === "ENOENT";
const failure = (account: ProviderAccount) =>
  new ProviderAccountError({
    accountId: account.id,
    code: "slot-security-violation",
    detail: "Could not safely activate the committed provider account credentials.",
  });
const tokenPath = (account: ProviderAccount) => names[account.providerKind as keyof typeof names];
const isUuid = (value: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
async function paths(account: ProviderAccount, id: string, text?: string) {
  if (
    !isUuid(id) ||
    !account.profilePath ||
    account.authMethod === "profile-dir" ||
    !tokenPath(account)
  )
    throw failure(account);
  const root = await NodeFSP.realpath(account.profilePath);
  if (NodePath.resolve(account.profilePath) !== root) throw failure(account);
  const sentinel = JSON.parse(
    await NodeFSP.readFile(NodePath.join(root, MANAGED_ACCOUNT_SENTINEL_FILENAME), "utf8"),
  );
  if (
    sentinel.accountId !== account.id ||
    sentinel.driverKind !== account.driverKind ||
    sentinel.providerKind !== account.providerKind
  )
    throw failure(account);
  const dest =
    text && account.providerKind === "antigravity"
      ? NodePath.join(root, "antigravity-acp", antigravityTokenFilename(text))
      : NodePath.join(root, tokenPath(account));
  const parent = NodePath.dirname(dest);
  let current = root;
  for (const segment of NodePath.relative(root, parent).split(NodePath.sep).filter(Boolean)) {
    current = NodePath.join(current, segment);
    await NodeFSP.mkdir(current, { mode: 0o700 }).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EEXIST") throw e;
    });
    if ((await NodeFSP.realpath(current)) !== current) throw failure(account);
  }
  return {
    dest,
    staged: NodePath.join(parent, ".core-token-" + id),
    applied: NodePath.join(root, ".core-token-applied"),
  };
}

// Stage the secret only in its encrypted envelope. Preflight write access without putting
// the new credential in the running CLI home before the metadata transaction commits.
export const prepareTokenFile = Effect.fn("providerAccounts.prepareTokenFile")(function* (
  stateDir: string,
  account: ProviderAccount,
) {
  if (!tokenPath(account)) return;
  if (!account.profilePath || account.authMethod === "profile-dir") return yield* failure(account);
  yield* verifyManagedAccountSlot({
    stateDir,
    driverKind: account.driverKind,
    accountId: account.id,
    slotPath: account.profilePath,
  });
  const id = NodeCrypto.randomUUID();
  return yield* Effect.tryPromise({
    try: async () => {
      const { staged } = await paths(account, id);
      await NodeFSP.writeFile(staged, "", { flag: "wx", mode: 0o600 });
      await NodeFSP.unlink(staged);
      return id;
    },
    catch: () => failure(account),
  });
});

// A crash after SQL commit (including after renaming the token but before the receipt) is
// repaired on the *next* read of that committed envelope. Once acknowledged, never replay
// the snapshot: the CLI may already have refreshed its own token.
export const activateCommittedToken = (account: ProviderAccount, id: string, text: string) =>
  lock.withPermit(
    Effect.tryPromise({
      try: async () => {
        const { dest, staged, applied } = await paths(account, id, text);
        const current = await NodeFSP.readFile(applied, "utf8").catch((e) => {
          if (!missing(e)) throw e;
          return null;
        });
        const nextReceipt = `${account.credentialRevision}:${id}`;
        if (current === nextReceipt) {
          const token = await NodeFSP.lstat(dest);
          if (!token.isFile() || !token.size) throw failure(account);
          return;
        }
        if (current !== null) {
          const [revision, activation] = current.split(":");
          if (
            !activation ||
            !isUuid(activation) ||
            !revision ||
            !/^[1-9]\d*$/.test(revision) ||
            Number(revision) >= account.credentialRevision
          )
            throw failure(account);
        }
        const tmp = applied + "." + NodeCrypto.randomUUID();
        try {
          // Prepare the receipt before touching the CLI file, but publish it only *after* the rename.
          await NodeFSP.writeFile(tmp, nextReceipt, {
            flag: "wx",
            mode: 0o600,
          });
          const materialized = staged + "." + NodeCrypto.randomUUID();
          try {
            await NodeFSP.writeFile(materialized, text, { flag: "wx", mode: 0o600 });
            await NodeFSP.rename(materialized, dest);
            if (account.providerKind === "antigravity") {
              const alternate =
                NodePath.basename(dest) === "acp_token.json"
                  ? "antigravity-oauth-token"
                  : "acp_token.json";
              await NodeFSP.rm(NodePath.join(NodePath.dirname(dest), alternate), { force: true });
            }
          } finally {
            await NodeFSP.rm(materialized, { force: true });
          }
          await NodeFSP.rename(tmp, applied);
        } finally {
          await NodeFSP.rm(tmp, { force: true });
        }
      },
      catch: () => failure(account),
    }),
  );
