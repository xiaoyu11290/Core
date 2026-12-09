import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

/** The caller creates the artifact directory. Never overwrite an artifact if generated IDs collide. */
export function publishPreviewArtifact(
  fs: Pick<FileSystem.FileSystem, "makeTempDirectory" | "writeFile" | "remove" | "link">,
  path: Pick<Path.Path, "dirname" | "join">,
  destination: string,
  bytes: Uint8Array,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const staging = yield* Effect.acquireRelease(
        fs.makeTempDirectory({ directory: path.dirname(destination), prefix: ".core-preview-" }),
        (directory) =>
          fs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore({ log: true })),
      );
      const staged = path.join(staging, "artifact");
      // Wait for the file writer to close before cancellation removes its private directory.
      yield* Effect.uninterruptible(fs.writeFile(staged, bytes, { flag: "wx" }));
      // Both names are on the same volume; a completed link publishes all bytes in one step.
      // A filesystem without hard-link support must fail closed rather than expose a partial copy.
      yield* Effect.uninterruptible(fs.link(staged, destination));
    }),
  );
}
