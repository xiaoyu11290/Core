// @effect-diagnostics nodeBuiltinImport:off - SHA-256 secret reference hashing uses node:crypto.
import * as NodeCrypto from "node:crypto";
import {
  ProviderAccountError,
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
const encodePayload = Schema.encodeSync(Schema.fromJsonString(ProviderAccountSecretPayload));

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

export const writeAccountSecret = Effect.fn("ProviderAccountSecretVault.writeAccountSecret")(
  function* (input: {
    readonly driverKind: ProviderDriverKind;
    readonly accountId: ProviderAccountId;
    readonly revision: number;
    readonly payload: ProviderAccountSecretPayload;
  }) {
    const store = yield* ServerSecretStore.ServerSecretStore;
    if (!store.setEncrypted) {
      return yield* new ProviderAccountError({
        code: "secret-error",
        accountId: input.accountId,
        detail: "Encrypted at-rest secret storage is not enabled on ServerSecretStore.",
      });
    }
    const secretRef = makeProviderAccountSecretRef(
      input.driverKind,
      input.accountId,
      input.revision,
    );
    const encoded = new TextEncoder().encode(encodePayload(input.payload));
    yield* store.setEncrypted(secretRef, encoded).pipe(
      Effect.mapError(
        () =>
          new ProviderAccountError({
            code: "secret-error",
            accountId: input.accountId,
            detail: `Failed to store encrypted credentials for account '${input.accountId}'.`,
          }),
      ),
    );
    return secretRef;
  },
);

export const readAccountSecret = Effect.fn("ProviderAccountSecretVault.readAccountSecret")(
  function* (secretRef: string, accountId?: ProviderAccountId) {
    const store = yield* ServerSecretStore.ServerSecretStore;
    if (!store.getEncrypted) {
      return yield* new ProviderAccountError({
        code: "secret-error",
        ...(accountId === undefined ? {} : { accountId }),
        detail: "Encrypted at-rest secret storage is not enabled on ServerSecretStore.",
      });
    }
    const bytes = yield* store.getEncrypted(secretRef).pipe(
      Effect.mapError(
        () =>
          new ProviderAccountError({
            code: "secret-error",
            ...(accountId === undefined ? {} : { accountId }),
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
            ...(accountId === undefined ? {} : { accountId }),
            detail: "Stored account credential payload could not be decoded.",
          }),
      ),
    );
    return Option.some(decoded);
  },
);

export const removeAccountSecret = Effect.fn("ProviderAccountSecretVault.removeAccountSecret")(
  function* (secretRef: string) {
    const store = yield* ServerSecretStore.ServerSecretStore;
    yield* store.remove(secretRef).pipe(Effect.ignore);
  },
);
