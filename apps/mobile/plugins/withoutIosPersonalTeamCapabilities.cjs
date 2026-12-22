const { withEntitlementsPlist, withXcodeProject } = require("expo/config-plugins");

module.exports = function withoutIosPersonalTeamCapabilities(config) {
  const project = withXcodeProject(config, (modConfig) => {
    if (process.env.APP_VARIANT !== "production") return modConfig;
    const configs = modConfig.modResults.pbxXCBuildConfigurationSection();
    for (const entry of Object.values(configs)) {
      if (entry.name !== "Release" || !entry.buildSettings?.INFOPLIST_FILE) continue;
      Object.assign(entry.buildSettings, {
        DEPLOYMENT_POSTPROCESSING: "YES",
        STRIP_INSTALLED_PRODUCT: "YES",
        STRIP_STYLE: "non-global",
      });
    }
    return modConfig;
  });
  return withEntitlementsPlist(project, (modConfig) => {
    delete modConfig.modResults["aps-environment"];
    delete modConfig.modResults["com.apple.developer.applesignin"];
    delete modConfig.modResults["com.apple.security.application-groups"];
    return modConfig;
  });
};
