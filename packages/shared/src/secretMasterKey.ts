import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";

/** Capture the operator override once, before any server/desktop child inherits the environment. */
export function takeMasterKeyOverride(environment: NodeJS.ProcessEnv) {
  const key = environment.CORE_SECRET_MASTER_KEY_HEX?.trim();
  delete environment.CORE_SECRET_MASTER_KEY_HEX;
  return key ? Redacted.make(key) : undefined;
}

/** Publish complete, private bytes without clobbering a concurrently initialized keyring.
 * link(2) is atomic and fails on collision, unlike rename; scoped staging removes the loser.
 */
export const publishMasterKey = Effect.fn("publishMasterKey")(function* (
  fileSystem: FileSystem.FileSystem,
  keyringDir: string,
  keyPath: string,
  bytes: Uint8Array,
) {
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const staging = yield* fileSystem.makeTempFileScoped({
        directory: keyringDir,
        prefix: ".master-",
      });
      yield* fileSystem.chmod(staging, 0o600);
      yield* fileSystem.writeFile(staging, bytes);
      return yield* fileSystem.link(staging, keyPath).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.succeed(false),
        ),
      );
    }),
  );
});
