import { expect, it, vi } from "vite-plus/test";
import { setCrashReportsEnabled } from "./observe";

vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { androidPersonalBuild: true, eas: {} } } },
}));
vi.mock("expo-observe", () => {
  throw new Error("Expo Observe requires an EAS project on Android");
});

it("starts and keeps reporting off without a registered Expo project", async () => {
  await expect(setCrashReportsEnabled(false)).resolves.toBeUndefined();
});
