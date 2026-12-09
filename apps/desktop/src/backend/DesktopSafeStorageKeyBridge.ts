import { publishMasterKey } from "@t3tools/shared/secretMasterKey";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";

/** Matches the server's `SecretEnvelopeCipher.ts` safeStorage wrapped prefix (`SSW\x01`). */
const SAFE_STORAGE_WRAPPED_PREFIX = Uint8Array.from([0x53, 0x53, 0x57, 0x01]);
const MASTER_KEY_BYTES = 32;
const MASTER_KEY_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

export class DesktopSafeStorageKeyBridgeError extends Schema.TaggedError<DesktopSafeStorageKeyBridgeError>()(
  "DesktopSafeStorageKeyBridgeError",
  {
    operation: Schema.Literals(["availability", "wrap", "unwrap", "persist"]),
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export interface DesktopSafeStorageKeyBridge {
  readonly isAvailable: Effect.Effect<boolean>;
  readonly wrapMasterKey: (
    rawKey: Uint8Array,
  ) => Effect.Effect<Uint8Array, DesktopSafeStorageKeyBridgeError>;
  readonly unwrapMasterKey: (
    wrappedKey: Uint8Array,
  ) => Effect.Effect<Uint8Array, DesktopSafeStorageKeyBridgeError>;
}

function hasWrappedPrefix(bytes: Uint8Array): boolean {
  if (bytes.byteLength <= SAFE_STORAGE_WRAPPED_PREFIX.byteLength) return false;
  for (let i = 0; i < SAFE_STORAGE_WRAPPED_PREFIX.byteLength; i++) {
    if (bytes[i] !== SAFE_STORAGE_WRAPPED_PREFIX[i]) return false;
  }
  return true;
}

/**
 * Adapts `ElectronSafeStorage` to the server `SafeStorageKeyBridge` contract,
 * encoding the 32-byte master key as 64 hex characters for Electron's string API.
 */
export function makeDesktopSafeStorageKeyBridge(
  safeStorage: ElectronSafeStorage.ElectronSafeStorage["Service"],
): DesktopSafeStorageKeyBridge {
  return {
    isAvailable: safeStorage.isEncryptionAvailable.pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Electron safeStorage availability check failed.", { cause }).pipe(
          Effect.as(false),
        ),
      ),
    ),
    wrapMasterKey: (rawKey) => {
      if (rawKey.byteLength !== MASTER_KEY_BYTES) {
        return Effect.fail(
          new DesktopSafeStorageKeyBridgeError({
            operation: "wrap",
            detail: `Master key must be ${MASTER_KEY_BYTES} bytes.`,
          }),
        );
      }
      return safeStorage.encryptString(Hex.encode(rawKey)).pipe(
        Effect.map((encrypted) => Uint8Array.from(encrypted)),
        Effect.mapError(
          (cause) =>
            new DesktopSafeStorageKeyBridgeError({
              operation: "wrap",
              detail: "Failed to wrap secret master key with Electron safeStorage.",
              cause,
            }),
        ),
      );
    },
    unwrapMasterKey: (wrappedKey) =>
      safeStorage.decryptString(wrappedKey).pipe(
        Effect.mapError(
          (cause) =>
            new DesktopSafeStorageKeyBridgeError({
              operation: "unwrap",
              detail: "Failed to unwrap secret master key with Electron safeStorage.",
              cause,
            }),
        ),
        Effect.flatMap((decodedHex) => {
          const trimmed = decodedHex.trim();
          if (!MASTER_KEY_HEX_PATTERN.test(trimmed)) {
            return Effect.fail(
              new DesktopSafeStorageKeyBridgeError({
                operation: "unwrap",
                detail: "Unwrapped secret master key did not decode to 64 hex characters.",
              }),
            );
          }
          return Effect.succeed(Uint8Array.from(Buffer.from(trimmed, "hex")));
        }),
      ),
  };
}

/**
 * Resolves or creates the 32-byte AEAD master key at `<baseDir>/keyring/master.key`
 * wrapped via Electron `safeStorage`, preserving legacy raw keys. An explicit startup override bypasses this bridge.
 */
export const resolveDesktopSecretMasterKeyHex = Effect.fn(
  "desktop.safeStorageKeyBridge.resolveMasterKeyHex",
)(function* (input: {
  readonly baseDir: string;
  readonly bridge: DesktopSafeStorageKeyBridge;
}): Effect.fn.Return<
  Option.Option<string>,
  never,
  FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom
> {
  const available = yield* input.bridge.isAvailable;
  if (!available) {
    return Option.none();
  }

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const keyringDir = path.join(input.baseDir, "keyring");
  const keyFilePath = path.join(keyringDir, "master.key");

  const decode = Effect.fn("desktop.safeStorageKeyBridge.decode")(function* (existing: Uint8Array) {
    if (hasWrappedPrefix(existing)) {
      const unwrapped = yield* input.bridge.unwrapMasterKey(
        existing.subarray(SAFE_STORAGE_WRAPPED_PREFIX.byteLength),
      );
      return Option.some(Hex.encode(unwrapped));
    }
    if (existing.byteLength === MASTER_KEY_BYTES) {
      return Option.some(Hex.encode(existing));
    }
    yield* Effect.logWarning(
      "Ignoring unexpected master.key byte length in desktop safeStorage bridge.",
      { byteLength: existing.byteLength },
    );
    return Option.none<string>();
  });
  return yield* Effect.gen(function* () {
    const existing = yield* fileSystem.readFile(keyFilePath).pipe(
      Effect.map((bytes) => Uint8Array.from(bytes)),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
    );

    if (existing !== null) return yield* decode(existing);

    const generated = Uint8Array.from(yield* random.randomBytes(MASTER_KEY_BYTES));
    const wrapped = yield* input.bridge.wrapMasterKey(generated);
    const persisted = new Uint8Array(SAFE_STORAGE_WRAPPED_PREFIX.byteLength + wrapped.byteLength);
    persisted.set(SAFE_STORAGE_WRAPPED_PREFIX, 0);
    persisted.set(wrapped, SAFE_STORAGE_WRAPPED_PREFIX.byteLength);

    yield* fileSystem.makeDirectory(keyringDir, { recursive: true });
    yield* fileSystem.chmod(keyringDir, 0o700).pipe(Effect.ignore);

    const installed = yield* publishMasterKey(fileSystem, keyringDir, keyFilePath, persisted);
    if (!installed) return yield* decode(yield* fileSystem.readFile(keyFilePath));
    return Option.some(Hex.encode(generated));
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning(
        "Could not resolve desktop safeStorage secret master key; falling back to server keyring.",
        { cause },
      ).pipe(Effect.as(Option.none<string>())),
    ),
  );
});
