import { cliReleaseIndexPageUrl, CLI_RELEASES_PAGE_URL } from "@t3tools/shared/cliRelease";
import { CORE_DESKTOP_MIRROR } from "@t3tools/shared/releaseResource";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { GenericProvider } from "electron-updater/out/providers/GenericProvider.js";
import { parseUpdateInfo } from "electron-updater/out/providers/Provider.js";

export class CoreFeedError extends Schema.TaggedError<CoreFeedError>()("CoreFeedError", {}) {
  override get message() {
    return "Could not verify a Core installer manifest for this platform.";
  }
}
type ReadFeed = (url: string) => Effect.Effect<string, CoreFeedError>;
type Manifest = ReturnType<typeof parseUpdateInfo>;
type Platform = "darwin" | "win32";
type Arch = "arm64" | "x64";

const releaseIndex = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        tag_name: Schema.String,
        draft: Schema.Boolean,
        prerelease: Schema.Boolean,
        assets: Schema.Array(Schema.Struct({ name: Schema.String })),
      }),
    ),
  ),
);
const stable = (version: string) =>
  typeof version === "string" &&
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version) &&
  version !== "4.0.0";

const invalidFeed = () => new CoreFeedError();
const installer = (platform: Platform, arch: Arch, version: string) =>
  `Core-${version}-${arch}.${platform === "darwin" ? "dmg" : "exe"}`;

function readManifest(
  read: ReadFeed,
  platform: Platform,
  arch: Arch,
  base: string,
  expectedVersion?: string,
) {
  const name = platform === "darwin" ? "latest-mac.yml" : "latest.yml";
  const url = new URL(name, base);
  return read(url.href).pipe(
    Effect.flatMap((text) =>
      Effect.try({
        try: () => {
          const info = parseUpdateInfo(text, name, url);
          const version = info?.version;
          const file = info?.files?.find((item) => item.url === installer(platform, arch, version));
          const topLevelPairIsTrusted =
            (info.path == null && info.sha512 == null) ||
            (typeof info.path === "string" &&
              typeof info.sha512 === "string" &&
              info.files?.some((item) => item.url === info.path && item.sha512 === info.sha512));
          if (
            !stable(version) ||
            (expectedVersion !== undefined && version !== expectedVersion) ||
            !file ||
            typeof file.sha512 !== "string" ||
            !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) ||
            !Number.isSafeInteger(file.size) ||
            (file.size ?? 0) <= 0 ||
            !topLevelPairIsTrusted
          ) {
            throw invalidFeed();
          }
          // Keep the updater's rollout and minimum OS checks, but never resolve extra packages or URLs.
          return {
            ...info,
            files: [file],
            path: file.url,
            sha512: file.sha512,
            packages: undefined,
            releaseDate: typeof info.releaseDate === "string" ? info.releaseDate : "",
            releaseName: typeof info.releaseName === "string" ? info.releaseName : null,
          };
        },
        catch: invalidFeed,
      }),
    ),
  );
}

// GitHub's latest release may only ship the other platform. Consult public assets, not tag order.
const readGitHub = Effect.fn("coreUpdates.readGitHub")(function* (
  read: ReadFeed,
  platform: Platform,
  arch: Arch,
) {
  const name = platform === "darwin" ? "latest-mac.yml" : "latest.yml";
  const latest = yield* readManifest(
    read,
    platform,
    arch,
    `${CLI_RELEASES_PAGE_URL}/latest/download/`,
  ).pipe(Effect.option);
  if (latest._tag === "Some") return latest.value;
  const releases: Array<{
    readonly tag_name: string;
    readonly draft: boolean;
    readonly prerelease: boolean;
    readonly assets: ReadonlyArray<{ readonly name: string }>;
  }> = [];
  // Release history can be crowded by nightly builds. Keep the fallback bounded while paging
  // until a complete page is exhausted, so an older stable release is still discoverable.
  for (let page = 1; page <= 5; page += 1) {
    const batch = yield* read(cliReleaseIndexPageUrl(page)).pipe(Effect.flatMap(releaseIndex));
    releases.push(...batch);
    const hasCompatibleRelease = batch.some(
      (r) =>
        !r.draft &&
        !r.prerelease &&
        r.tag_name.startsWith("v") &&
        stable(r.tag_name.slice(1)) &&
        r.assets.some((asset) => asset.name === name) &&
        r.assets.some((asset) => asset.name === installer(platform, arch, r.tag_name.slice(1))),
    );
    if (batch.length < 100 || hasCompatibleRelease) break;
  }
  const version = releases
    .filter(
      (r) =>
        !r.draft &&
        !r.prerelease &&
        r.tag_name.startsWith("v") &&
        r.assets.some((asset) => asset.name === name) &&
        r.assets.some((asset) => asset.name === installer(platform, arch, r.tag_name.slice(1))),
    )
    .map((r) => r.tag_name.slice(1))
    .filter(stable)
    .sort((a, b) => compareSemverVersions(b, a))[0];
  if (!version) return yield* invalidFeed();
  return yield* readManifest(read, platform, arch, githubBase(version), version);
});

const githubBase = (version: string) => `${CLI_RELEASES_PAGE_URL}/download/v${version}/`;

// Bind the validated manifest to the download. A second network read here could switch versions
// after the one-off migration decision, and two real checks would emit conflicting UI events.
function pinnedFeed(info: Manifest, url: string) {
  return {
    provider: "custom" as const,
    updateProvider: class extends GenericProvider {
      constructor(
        _options: unknown,
        updater: ConstructorParameters<typeof GenericProvider>[1],
        runtime: ConstructorParameters<typeof GenericProvider>[2],
      ) {
        super({ provider: "generic", url }, updater, {
          ...runtime,
          isUseMultipleRangeRequest: false,
        });
      }
      override getLatestVersion() {
        return Promise.resolve(info);
      }
    },
  };
}

export const resolveCoreFeed = Effect.fn("coreUpdates.resolve")(function* (
  request: ReadFeed,
  platform: Platform,
  useMirror: boolean,
  currentVersion: string,
  arch: Arch = platform === "darwin" ? "arm64" : "x64",
) {
  const read: ReadFeed = (url) =>
    request(url).pipe(
      Effect.timeoutOrElse({
        duration: "8 seconds",
        orElse: () => Effect.fail(invalidFeed()),
      }),
    );
  const [mirror, github] = yield* Effect.all(
    [
      useMirror
        ? readManifest(read, platform, arch, CORE_DESKTOP_MIRROR.url).pipe(
            Effect.orElseSucceed(() => null),
          )
        : Effect.succeed(null),
      readGitHub(read, platform, arch).pipe(Effect.orElseSucceed(() => null)),
    ],
    { concurrency: "unbounded" },
  );
  const info = github ?? mirror;
  if (!info || (!github && compareSemverVersions(info.version, currentVersion) <= 0)) {
    return yield* invalidFeed();
  }
  const mirrored =
    mirror?.version === info.version &&
    mirror.files[0]?.sha512 === info.files[0]?.sha512 &&
    mirror.files[0]?.size === info.files[0]?.size;
  return {
    source: mirrored ? ("mirror" as const) : ("github" as const),
    version: info.version,
    feed: pinnedFeed(info, mirrored ? CORE_DESKTOP_MIRROR.url : githubBase(info.version)),
    // Only a GitHub-confirmed stable patch after the original 0.4.0 may correct its bad label.
    migrate: currentVersion === "4.0.0" && github !== null && /^0\.4\.[1-9]\d*$/.test(info.version),
  };
});
