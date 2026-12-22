const path = require("node:path");
const { withAppBuildGradle, withDangerousMod, withSettingsGradle } = require("expo/config-plugins");

module.exports = function withPersonalAndroid(config) {
  const offline = withSettingsGradle(config, (next) => {
    // Observe initializes before JS and requires an EAS project even with dispatch disabled.
    const exclude = "expoAutolinking.exclude = (expoAutolinking.exclude ?: []) + ['expo-observe']";
    const marker = "expoAutolinking.useExpoModules()";
    const settings = next.modResults;
    if (!settings.contents.includes(marker)) throw new Error("无法配置个人版原生模块。");
    if (!settings.contents.includes(exclude))
      settings.contents = settings.contents.replace(marker, exclude + "\n" + marker);
    return next;
  });
  const withViewer = withDangerousMod(offline, [
    "android",
    async (next) => {
      const { buildOfficeViewer } = await import("../office/build.mjs");
      await buildOfficeViewer(
        path.join(next.modRequest.platformProjectRoot, "app/src/main/assets"),
      );
      return next;
    },
  ]);
  return withAppBuildGradle(withViewer, (next) => {
    // The Expo template signs Release with its public debug key.
    const marker = "android.buildTypes.release.signingConfig = null";
    if (!next.modResults.contents.includes(marker))
      next.modResults.contents += "\n" + marker + "\n";
    return next;
  });
};
