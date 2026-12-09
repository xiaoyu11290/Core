import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import {
  makeDesktopSafeStorageKeyBridge,
  resolveDesktopSecretMasterKeyHex,
} from "./DesktopSafeStorageKeyBridge.ts";

function mockSafeStorage(options?: {
  readonly available?: boolean;
}): ElectronSafeStorage.ElectronSafeStorage["Service"] {
  const available = options?.available ?? true;
  return {
    isEncryptionAvailable: Effect.succeed(available),
    encryptString: (value) =>
      Effect.succeed(Uint8Array.from(Buffer.from(`wrapped:${value}`, "utf8"))),
    decryptString: (bytes) => {
      const raw = Buffer.from(bytes).toString("utf8");
      if (!raw.startsWith("wrapped:")) {
        return Effect.fail(
          new ElectronSafeStorage.ElectronSafeStorageDecryptError({
            cause: new Error("invalid ciphertext"),
          }),
        );
      }
      return Effect.succeed(raw.slice("wrapped:".length));
    },
    selectedStorageBackend: Effect.succeedNone,
  };
}

describe("DesktopSafeStorageKeyBridge", () => {
  it.effect("generates, wraps with SSW\\x01 prefix, persists, and unwraps the 32-byte key", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "core-safe-storage-bridge-" });
      const bridge = makeDesktopSafeStorageKeyBridge(mockSafeStorage());

      const first = yield* resolveDesktopSecretMasterKeyHex({ baseDir, bridge });
      if (!Option.isSome(first)) {
        assert.fail("Expected a resolved master key");
      }
      assert.match(first.value, /^[0-9a-f]{64}$/);

      const keyPath = path.join(baseDir, "keyring", "master.key");
      const rawFile = yield* fs.readFile(keyPath);
      assert.deepEqual(Array.from(rawFile.subarray(0, 4)), [0x53, 0x53, 0x57, 0x01]);
      assert.isFalse(Buffer.from(rawFile).toString("utf8").includes("sk-mock"));

      const second = yield* resolveDesktopSecretMasterKeyHex({ baseDir, bridge });
      assert.deepEqual(second, first);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.succeed(HostProcess.Environment, {}),
        ),
      ),
    ),
  );

  it.effect("preserves an existing legacy raw 32-byte master.key without overwriting it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "core-safe-storage-legacy-" });
      const keyringDir = path.join(baseDir, "keyring");
      const keyPath = path.join(keyringDir, "master.key");
      const legacyBytes = Uint8Array.from(Array.from({ length: 32 }, (_, index) => index + 1));
      yield* fs.makeDirectory(keyringDir, { recursive: true });
      yield* fs.writeFile(keyPath, legacyBytes);

      const bridge = makeDesktopSafeStorageKeyBridge(mockSafeStorage());
      const resolved = yield* resolveDesktopSecretMasterKeyHex({ baseDir, bridge });
      if (!Option.isSome(resolved)) {
        assert.fail("Expected legacy master key to be resolved");
      }
      assert.equal(resolved.value, Buffer.from(legacyBytes).toString("hex"));

      const afterBytes = yield* fs.readFile(keyPath);
      assert.deepEqual(Array.from(afterBytes), Array.from(legacyBytes));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.succeed(HostProcess.Environment, {}),
        ),
      ),
    ),
  );

  it.effect("falls back to Option.none() when Electron safeStorage is unavailable", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "core-safe-storage-unavail-" });
      const bridge = makeDesktopSafeStorageKeyBridge(mockSafeStorage({ available: false }));

      const resolved = yield* resolveDesktopSecretMasterKeyHex({ baseDir, bridge });
      assert.isTrue(Option.isNone(resolved));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.succeed(HostProcess.Environment, {}),
        ),
      ),
    ),
  );

  it.effect("adopts a second initializer's winning key without replacing it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "core-safe-storage-race-" });
      const dir = path.join(baseDir, "keyring");
      const keyPath = path.join(dir, "master.key");
      const winner = Uint8Array.from({ length: 32 }, () => 2);
      const original = makeDesktopSafeStorageKeyBridge(mockSafeStorage());
      const first = yield* resolveDesktopSecretMasterKeyHex({
        baseDir,
        bridge: {
          ...original,
          wrapMasterKey: (key) =>
            Effect.gen(function* () {
              // A second process publishes its complete key after our initial miss.
              yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orDie);
              yield* fs.writeFile(keyPath, winner, { flag: "wx", mode: 0o600 }).pipe(Effect.orDie);
              return yield* original.wrapMasterKey(key);
            }),
        },
      });
      assert.deepEqual(first, Option.some(Buffer.from(winner).toString("hex")));
      assert.deepEqual(Array.from(yield* fs.readFile(keyPath)), Array.from(winner));
      assert.deepEqual(yield* fs.readDirectory(dir), ["master.key"]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.succeed(HostProcess.Environment, {}),
        ),
      ),
    ),
  );
});
