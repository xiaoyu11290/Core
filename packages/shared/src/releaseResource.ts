import { type CliReleaseChannel, cliReleaseChannelOf } from "./cliRelease.ts";

export type ReleaseChannel = "dev" | CliReleaseChannel;

export const CORE_DESKTOP_MIRROR = {
  provider: "generic",
  url: "https://34.96.185.80/updates/",
  channel: "latest",
} as const;

// The IP can be reassigned when the mirror is decommissioned. Check on every poll.
export const CORE_MIRROR_RETIREMENT = Date.parse("2027-03-14T00:00:00+08:00");

export const isDesktopDevVersion = (version: string) =>
  /^\d+\.\d+\.\d+-dev\.\d{8}\.\d+$/.test(version);

// Desktop PR preview builds are stamped `X.Y.Z-pr.<number>.<run>`; the CLI updater must not see them as preview.
export const releaseChannelOf = (version: string): ReleaseChannel =>
  isDesktopDevVersion(version)
    ? "dev"
    : /-pr\.\d+\.\d+$/.test(version)
      ? "preview"
      : cliReleaseChannelOf(version);

// Effect lets code attributes beat OTEL_RESOURCE_ATTRIBUTES, so the operator value is applied here.
export const releaseResourceAttributes = (
  channel: ReleaseChannel,
  operatorAttributes: Readonly<Record<string, unknown>> = {},
) => {
  const operatorValue = (key: string) => {
    const value = operatorAttributes[key];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  return {
    "t3code.release.channel": operatorValue("t3code.release.channel") ?? channel,
    "deployment.environment.name":
      operatorValue("deployment.environment.name") ??
      (channel === "dev" ? "development" : channel === "preview" ? "staging" : "production"),
  };
};
