// @effect-diagnostics nodeBuiltinImport:off - SHA-256 secret reference hashing uses node:crypto.
import * as NodeCrypto from "node:crypto";
import {
  ProviderAccountError,
  type ProviderAccount,
  type ProviderAccountId,
  type ProviderDriverKind,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";

export const ProviderAccountSecretPayload = Schema.Struct({
  apiKey: Schema.optional(Schema.String),
  tokenSnapshotJson: Schema.optional(Schema.String),
  managedClientId: Schema.optional(Schema.String),
  nativeActivationId: Schema.optional(Schema.String),
});
export type ProviderAccountSecretPayload = typeof ProviderAccountSecretPayload.Type;

const decodePayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ProviderAccountSecretPayload),
);

export function makeProviderAccountSecretRef(
  driverKind: ProviderDriverKind,
  accountId: ProviderAccountId,
  revision: number,
): string {
  const hash = NodeCrypto.createHash("sha256")
    .update(`provider-account:${driverKind}:${accountId}:v${revision}`)
    .digest("hex");
  return `provider-account-${hash}`;
}

export const readAccountSecret = Effect.fn("ProviderAccountSecretVault.readAccountSecret")(
  function* (
    secretRef: string,
    account: Pick<ProviderAccount, "id" | "driverKind" | "credentialRevision">,
  ) {
    const accountId = account.id;
    if (
      secretRef !==
      makeProviderAccountSecretRef(account.driverKind, accountId, account.credentialRevision)
    ) {
      return yield* new ProviderAccountError({
        code: "secret-error",
        accountId,
        detail:
          "Stored credentials do not match the selected account revision. Reconnect the original account.",
      });
    }
    const store = yield* ServerSecretStore.ServerSecretStore;
    if (!store.getEncrypted) {
      return yield* new ProviderAccountError({
        code: "secret-error",
        accountId,
        detail: "Encrypted at-rest secret storage is not enabled on ServerSecretStore.",
      });
    }
    const bytes = yield* store.getEncrypted(secretRef).pipe(
      Effect.mapError(
        () =>
          new ProviderAccountError({
            code: "secret-error",
            accountId,
            detail: "Failed to decrypt stored account credentials.",
          }),
      ),
    );
    if (Option.isNone(bytes)) return Option.none<ProviderAccountSecretPayload>();
    const decoded = yield* decodePayload(new TextDecoder().decode(bytes.value)).pipe(
      Effect.mapError(
        () =>
          new ProviderAccountError({
            code: "secret-error",
            accountId,
            detail: "Stored account credential payload could not be decoded.",
          }),
      ),
    );
    return Option.some(decoded);
  },
);
