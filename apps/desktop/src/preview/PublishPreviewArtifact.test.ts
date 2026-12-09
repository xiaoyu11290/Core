import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import { expect } from "vite-plus/test";

import { publishPreviewArtifact } from "./PublishPreviewArtifact.ts";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "core-artifact-test-" });
  const final = path.join(directory, "capture.png");
  return { fs, path, directory, final };
});

effectIt.layer(NodeServices.layer)("publishPreviewArtifact", (it) => {
  it.effect("publishes complete bytes without replacing an existing artifact", () =>
    Effect.gen(function* () {
      const { fs, path, directory, final } = yield* fixture;
      const first = Uint8Array.of(1, 2, 3);
      yield* publishPreviewArtifact(fs, path, final, first);
      const duplicate = yield* Effect.exit(
        publishPreviewArtifact(fs, path, final, Uint8Array.of(9)),
      );
      expect(Exit.isFailure(duplicate)).toBe(true);
      expect(Array.from(yield* fs.readFile(final))).toEqual([1, 2, 3]);
      expect(yield* fs.readDirectory(directory)).toEqual(["capture.png"]);
    }),
  );

  it.effect(
    "removes partial staging after a simulated write failure, leaving other files alone",
    () =>
      Effect.gen(function* () {
        const { fs, path, directory, final } = yield* fixture;
        yield* fs.writeFileString(path.join(directory, "keep.txt"), "unrelated");
        const result = yield* Effect.exit(
          publishPreviewArtifact(
            {
              ...fs,
              writeFile: (staged, data) =>
                fs.writeFile(staged, data.slice(0, 1)).pipe(
                  Effect.andThen(
                    Effect.fail(
                      PlatformError.systemError({
                        _tag: "Unknown",
                        module: "FileSystem",
                        method: "writeFile",
                        pathOrDescriptor: staged,
                        cause: new Error("injected ENOSPC"),
                      }),
                    ),
                  ),
                ),
            },
            path,
            final,
            Uint8Array.of(1, 2, 3),
          ),
        );
        expect(Exit.isFailure(result)).toBe(true);
        expect(yield* fs.readDirectory(directory)).toEqual(["keep.txt"]);
      }),
  );

  it.effect("interrupting an in-flight write cleans private staging without publishing", () =>
    Effect.gen(function* () {
      const { fs, path, directory, final } = yield* fixture;
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const saving = yield* publishPreviewArtifact(
        {
          ...fs,
          writeFile: (staged, bytes) =>
            fs
              .writeFile(staged, bytes.slice(0, 1))
              .pipe(
                Effect.andThen(Deferred.succeed(started, undefined)),
                Effect.andThen(Deferred.await(release)),
              ),
        },
        path,
        final,
        Uint8Array.of(1, 2, 3),
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(started);
      const cancellation = yield* Fiber.interrupt(saving).pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      expect(yield* fs.exists(final)).toBe(false);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(cancellation);
      expect(yield* fs.readDirectory(directory)).toEqual([]);
    }),
  );
});
