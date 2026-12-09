// @effect-diagnostics nodeBuiltinImport:off - Inspects file permissions and raw ciphertext bytes on disk in tests.
import * as NodeFSP from "node:fs/promises";
import * as NodeCrypto from "node:crypto";
import * as NodeCryptoLayer from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import {
  hashAccountIdentifier,
  isEncryptedSecretEnvelope,
  makeMasterKeyResolver,
  maskEmailAddress,
  openSecretEnvelope,
  redactSecretsFromText,
  redactSecretsInRecord,
  SafeStorageKeyBridge,
  sealSecretEnvelope,
} from "./SecretEnvelopeCipher.ts";

const makeTestLayer = (bridgeLayer?: Layer.Layer<SafeStorageKeyBridge>) => {
  const configLayer = ServerConfig.layerTest(process.cwd(), {
    prefix: "t3-aead-secret-test-",
  });
  const baseStore = bridgeLayer
    ? ServerSecretStore.layer.pipe(Layer.provide(bridgeLayer), Layer.provideMerge(configLayer))
    : ServerSecretStore.layer.pipe(Layer.provideMerge(configLayer));
  return baseStore.pipe(
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCryptoLayer.layer)),
  );
};

describe("SecretEnvelopeCipher and AEAD ServerSecretStore", () => {
  it.effect(
    "encrypts secrets at rest with separated master key, 0o600 permissions, and AAD binding",
    () =>
      Effect.gen(function* () {
        const store = yield* ServerSecretStore.ServerSecretStore;
        const config = yield* ServerConfig.ServerConfig;
        const path = yield* Path.Path;

        const secretName = "provider-account-codex-a";
        const plaintext = new TextEncoder().encode("sk-test-mock-secret-value-1234567890");
        yield* store.setEncrypted!(secretName, plaintext);

        // Verify raw disk bytes are AEAD-encrypted and do NOT contain plaintext.
        const secretFilePath = path.join(config.secretsDir, `${secretName}.bin`);
        const rawDiskBytes = Uint8Array.from(
          yield* Effect.promise(() => NodeFSP.readFile(secretFilePath)),
        );
        assert.isTrue(isEncryptedSecretEnvelope(rawDiskBytes));
        assert.notInclude(Buffer.from(rawDiskBytes).toString("utf8"), "sk-test-mock-secret-value");

        const platform = yield* HostProcess.Platform;
        if (platform !== "win32") {
          const dirStat = yield* Effect.promise(() => NodeFSP.stat(config.secretsDir));
          const fileStat = yield* Effect.promise(() => NodeFSP.stat(secretFilePath));
          assert.strictEqual(dirStat.mode & 0o777, 0o700);
          assert.strictEqual(fileStat.mode & 0o777, 0o600);
        }

        // Master key lives under <baseDir>/keyring/master.key (separated from <stateDir>).
        const keyFilePath = path.join(config.baseDir, "keyring", "master.key");
        assert.isFalse(keyFilePath.startsWith(config.stateDir));
        const keyStat = yield* Effect.promise(() => NodeFSP.stat(keyFilePath));
        if (platform !== "win32") {
          assert.strictEqual(keyStat.mode & 0o777, 0o600);
        }

        // Round-trip decryption succeeds.
        const decrypted = yield* store.getEncrypted!(secretName);
        assert.isTrue(Option.isSome(decrypted));
        assert.strictEqual(
          new TextDecoder().decode(Option.getOrThrow(decrypted)),
          "sk-test-mock-secret-value-1234567890",
        );

        // Copying ciphertext to another secret name must fail AAD authentication.
        const swappedName = "provider-account-codex-b";
        yield* store.set(swappedName, rawDiskBytes);
        const swappedExit = yield* Effect.exit(store.getEncrypted!(swappedName));
        assert.isTrue(Exit.isFailure(swappedExit));

        // Tampering with ciphertext bytes must fail authentication.
        const tampered = Uint8Array.from(rawDiskBytes);
        tampered[tampered.length - 1] = (tampered[tampered.length - 1]! ^ 0xff) & 0xff;
        yield* store.set(secretName, tampered);
        const tamperedExit = yield* Effect.exit(store.getEncrypted!(secretName));
        assert.isTrue(Exit.isFailure(tamperedExit));
      }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect(
    "wraps and unwraps master key via SafeStorageKeyBridge without persisting raw key bytes",
    () => {
      const xorMask = 0x5a;
      let wrappedKeyBytes: Uint8Array | null = null;
      const mockBridge = Layer.succeed(SafeStorageKeyBridge, {
        isAvailable: Effect.succeed(true),
        wrapMasterKey: (raw) =>
          Effect.sync(() => {
            wrappedKeyBytes = Uint8Array.from(raw.map((b) => b ^ xorMask));
            return wrappedKeyBytes;
          }),
        unwrapMasterKey: (wrapped) =>
          Effect.sync(() => Uint8Array.from(wrapped.map((b) => b ^ xorMask))),
      });

      return Effect.gen(function* () {
        const store = yield* ServerSecretStore.ServerSecretStore;
        const config = yield* ServerConfig.ServerConfig;
        const path = yield* Path.Path;

        const payload = new TextEncoder().encode("mock-oauth-refresh-token-xyz");
        yield* store.setEncrypted!("provider-account-antigravity-1", payload);

        const keyFilePath = path.join(config.baseDir, "keyring", "master.key");
        const persisted = Uint8Array.from(
          yield* Effect.promise(() => NodeFSP.readFile(keyFilePath)),
        );
        // Starts with SSW\x01 wrapped prefix rather than raw 32-byte key.
        assert.strictEqual(Buffer.from(persisted.subarray(0, 3)).toString("ascii"), "SSW");
        assert.strictEqual(persisted[3], 1);
        assert.isNotNull(wrappedKeyBytes);

        const roundTripped = yield* store.getEncrypted!("provider-account-antigravity-1");
        assert.strictEqual(
          new TextDecoder().decode(Option.getOrThrow(roundTripped)),
          "mock-oauth-refresh-token-xyz",
        );
      }).pipe(Effect.provide(makeTestLayer(mockBridge)));
    },
  );

  it.effect("uses the private startup key without generating or replacing a file key", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      const bytes = Uint8Array.from({ length: 32 }, () => 3);
      const resolver = yield* makeMasterKeyResolver().pipe(
        Effect.provideService(ServerConfig.ServerConfig, {
          ...config,
          secretMasterKeyHex: Redacted.make(Buffer.from(bytes).toString("hex")),
        }),
      );
      assert.deepEqual(yield* resolver.getMasterKey, bytes);
      assert.isFalse(
        yield* Effect.promise(() =>
          NodeFSP.access(path.join(config.baseDir, "keyring", "master.key")).then(
            () => true,
            () => false,
          ),
        ),
      );
    }).pipe(Effect.provide(makeTestLayer())),
  );
  it.effect("a racing key publisher is never overwritten or replaced in memory", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      const keyPath = path.join(config.baseDir, "keyring", "master.key");
      const winner = Uint8Array.from({ length: 32 }, () => 7);
      const resolver = yield* makeMasterKeyResolver({
        bridge: {
          isAvailable: Effect.succeed(true),
          wrapMasterKey: (key) =>
            Effect.promise(async () => {
              // Another process wins after this resolver's initial miss.
              await NodeFSP.writeFile(keyPath, winner, { flag: "wx", mode: 0o600 });
              return key;
            }),
          unwrapMasterKey: (key) => Effect.succeed(key),
        },
      });
      assert.deepEqual(Array.from(yield* resolver.getMasterKey), Array.from(winner));
      assert.deepEqual(
        Array.from(yield* Effect.promise(() => NodeFSP.readFile(keyPath))),
        Array.from(winner),
      );
    }).pipe(Effect.provide(makeTestLayer())),
  );
  it("rejects opening an envelope with the wrong master key", () => {
    const keyA = Uint8Array.from(NodeCrypto.randomBytes(32));
    const keyB = Uint8Array.from(NodeCrypto.randomBytes(32));
    const sealed = sealSecretEnvelope(keyA, "acc-1", new TextEncoder().encode("top-secret"));
    assert.throws(() => openSecretEnvelope(keyB, "acc-1", sealed));
  });

  it("redacts tokens, API keys, and sensitive fields from logs and masks account identities", () => {
    const rawLog =
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.mocktoken123456 " +
      "ANTHROPIC_AUTH_TOKEN=sk-ant-mockkey1234567890 " +
      "DEEPSEEK_API_KEY=sk-deepseekmock1234567890 " +
      "GH_TOKEN=ghp_1234567890abcdef1234567890 " +
      'refresh_token="mock-refresh-secret"';
    const cleaned = redactSecretsFromText(rawLog);
    assert.notInclude(cleaned, "mocktoken123456");
    assert.notInclude(cleaned, "sk-ant-mockkey1234567890");
    assert.notInclude(cleaned, "sk-deepseekmock1234567890");
    assert.notInclude(cleaned, "ghp_1234567890abcdef1234567890");
    assert.notInclude(cleaned, "mock-refresh-secret");
    assert.include(cleaned, "[REDACTED]");

    const scrubbedObj = redactSecretsInRecord({
      accountId: "acc-1",
      apiKey: "sk-live-secret-9999999999",
      nested: {
        refresh_token: "rt-123456789",
        note: "Bearer abcdefghijklmnop",
      },
    }) as { accountId: string; apiKey: string; nested: { refresh_token: string; note: string } };
    assert.strictEqual(scrubbedObj.accountId, "acc-1");
    assert.strictEqual(scrubbedObj.apiKey, "[REDACTED]");
    assert.strictEqual(scrubbedObj.nested.refresh_token, "[REDACTED]");
    assert.strictEqual(scrubbedObj.nested.note, "Bearer [REDACTED]");

    assert.strictEqual(maskEmailAddress("alice@example.com"), "a***e@example.com");
    assert.strictEqual(maskEmailAddress("ab@example.com"), "a***@example.com");
    assert.strictEqual(
      hashAccountIdentifier("google-account", "12345"),
      hashAccountIdentifier("google-account", "12345"),
    );
    assert.notStrictEqual(
      hashAccountIdentifier("google-account", "12345"),
      hashAccountIdentifier("google-account", "67890"),
    );
  });
});
