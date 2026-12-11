// @effect-diagnostics nodeBuiltinImport:off - Inspect existing CLI file metadata without reading or rewriting tokens.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { ProviderAccountError, type ProviderAccount } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

const names = {
  codex: "auth.json",
  claude: ".credentials.json",
  antigravity: "antigravity-acp/acp_token.json",
  opencode: "data/opencode/auth.json",
} as const;
const isUuid = (value: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

/** A sealed envelope is not permission to install a token. Trust only an existing matching activation. */
export const verifyAppliedToken = (account: ProviderAccount, slotPath: string, id?: string) => {
  const failure = () =>
    new ProviderAccountError({
      accountId: account.id,
      code: "slot-security-violation",
      detail:
        "The selected credential revision is not active in its isolated profile. Reconnect the original account or add a separate Agent connection.",
    });
  return Effect.tryPromise({
    try: async () => {
      const relative = names[account.providerKind as keyof typeof names];
      if (!relative || !slotPath || account.authMethod === "profile-dir") throw failure();
      const dest = NodePath.join(slotPath, relative);
      // Do not create missing directories or follow a substitute token file.
      if ((await NodeFSP.realpath(dest)) !== dest) throw failure();
      const token = await NodeFSP.lstat(dest);
      if (!token.isFile() || !token.size) throw failure();
      if (id === undefined) return;
      if (!isUuid(id)) throw failure();
      const receipt = NodePath.join(slotPath, ".core-token-applied");
      if (!(await NodeFSP.lstat(receipt)).isFile()) throw failure();
      if ((await NodeFSP.readFile(receipt, "utf8")) !== account.credentialRevision + ":" + id)
        throw failure();
      // A provider can refresh its token in place. Do not compare or replay the old snapshot.
    },
    catch: failure,
  });
};
