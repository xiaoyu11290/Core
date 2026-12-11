// @effect-diagnostics nodeBuiltinImport:off - Open only regular files in verified, isolated CLI slots.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Crypto from "@effect/platform-node/NodeCrypto";
import { ProviderAccountError, type ProviderAccount } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Jws from "effect/jose/Jws";
import * as Jwt from "effect/jose/Jwt";
import * as Jwks from "effect/jose/Jwks";
import { hashAccountIdentifier } from "../../auth/SecretEnvelopeCipher.ts";
import { verifyManagedAccountSlot } from "./ManagedAccountSlot.ts";

const issuer = "https://auth.openai.com";
// Public OAuth client used by the Codex CLI, not an API key.
const audience = "app_EMoamEEZ73f0CkXaXp7hrann";
const identityClaims = Schema.Struct({
  iss: Schema.Literal(issuer),
  aud: Schema.Union([Schema.Literal(audience), Schema.Array(Schema.NonEmptyString)]),
  azp: Schema.optionalKey(Schema.NonEmptyString),
  sub: Schema.NonEmptyString,
  exp: Schema.Finite,
  "https://api.openai.com/auth": Schema.Struct({ chatgpt_account_id: Schema.NonEmptyString }),
});
const decodeHistorical = Schema.decodeUnknownOption(Schema.fromJsonString(identityClaims));
const authFile = Schema.Struct({ tokens: Schema.Struct({ id_token: Schema.NonEmptyString }) });
const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(authFile));

export const makeCodexIdentityVerifier = Effect.gen(function* () {
  // Fixed trusted endpoint; never discover keys from the submitted token.
  const keys = yield* Jwks.makeRemote({ url: issuer + "/.well-known/jwks.json" }).pipe(
    Effect.orDie,
  );
  return (token: string, historical: boolean, observedWorkspaceHash?: string) => {
    const compact = Redacted.make(token);
    const claims = historical
      ? // An expired token may identify the OLD slot only. It never authenticates a session.
        Jws.verifyWithKeySet(compact, { algorithms: ["RS256"] }).pipe(
          Effect.map(({ payload }) =>
            Option.getOrUndefined(decodeHistorical(new TextDecoder().decode(payload))),
          ),
          Effect.orElseSucceed(() => undefined),
        )
      : Jwt.verifyWithKeySet(identityClaims, compact, {
          issuer,
          audience,
          algorithms: ["RS256"],
          requiredClaims: ["exp", "sub"],
        }).pipe(
          Effect.map(({ claims }): typeof identityClaims.Type | undefined => claims),
          Effect.orElseSucceed(() => undefined),
        );
    return claims.pipe(
      Effect.map((verified) => {
        if (!verified) return undefined;
        const audiences = typeof verified.aud === "string" ? [verified.aud] : verified.aud;
        if (
          !audiences.includes(audience) ||
          (audiences.length > 1 && !verified.azp) ||
          (verified.azp && verified.azp !== audience)
        )
          return undefined;
        if (
          observedWorkspaceHash &&
          hashAccountIdentifier(
            "codex-account",
            verified["https://api.openai.com/auth"].chatgpt_account_id,
          ) !== observedWorkspaceHash
        )
          return undefined;
        return hashAccountIdentifier(
          "codex-verified-identity-v1",
          JSON.stringify([
            verified.iss,
            audience,
            verified.sub,
            verified["https://api.openai.com/auth"].chatgpt_account_id,
          ]),
        );
      }),
      Effect.provideService(Jwks.Jwks, keys),
      Effect.provide(Crypto.layerSignature),
      Effect.orElseSucceed(() => undefined),
    );
  };
});

export function managedCodexOAuth(account: ProviderAccount) {
  return (
    account.providerKind === "codex" &&
    !account.isDefaultMigrated &&
    !!account.profilePath &&
    !account.secretRef &&
    (account.authMethod === "oauth" || account.authMethod === "device-code")
  );
}

// Do not use the global Codex profile, keychain, a client identity hint or a masked email.
export const readManagedCodexFile = Effect.fn("readManagedCodexFile")(function* (
  stateDir: string,
  account: ProviderAccount,
) {
  const { realSlot } = yield* verifyManagedAccountSlot({
    stateDir,
    driverKind: account.driverKind,
    accountId: account.id,
    slotPath: account.profilePath!,
  });
  return yield* Effect.tryPromise({
    try: async () => {
      let handle;
      try {
        const filename = NodePath.join(realSlot, "auth.json");
        const before = await NodeFSP.lstat(filename);
        if (!before.isFile()) throw new Error("Invalid credential file");
        handle = await NodeFSP.open(
          filename,
          NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 512 * 1024) throw new Error("Invalid credential file");
        return await handle.readFile({ encoding: "utf8" });
      } finally {
        await handle.close();
      }
    },
    catch: () =>
      new ProviderAccountError({
        code: "invalid-input",
        detail: "Could not read the managed Codex credential file safely.",
      }),
  });
});

export function managedCodexIdToken(contents: string | undefined) {
  if (!contents) return undefined;
  const parsed = decodeFile(contents);
  return Option.isSome(parsed) ? parsed.value.tokens.id_token : undefined;
}
