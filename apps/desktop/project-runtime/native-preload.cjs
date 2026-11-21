// Seed the original Chinese T3 client at its loopback origin on first use.
if (
  location.protocol === "http:" &&
  ["127.0.0.1", "localhost"].includes(location.hostname)
) {
  const key = "t3code:client-settings:v1";
  try {
    const settings = JSON.parse(localStorage.getItem(key) || "{}");
    if (!settings.language && !settings.appLocale) {
      localStorage.setItem(
        key,
        JSON.stringify({ ...settings, language: "zh", appLocale: "zh-CN" }),
      );
    }
  } catch {}
}
