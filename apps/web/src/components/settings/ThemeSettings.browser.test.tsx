import "~/index.css";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { refreshTheme } from "../../hooks/useTheme";
import {
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_FOLLOW_SYSTEM_STORAGE_KEY,
  THEME_HALVES_STORAGE_KEY,
} from "../../themePalette";
import { ThemeLibrary } from "./ThemeSettings";

it("merges Forest and Core in Appearance settings and preserves old selections across mode changes", async () => {
  const themeKey = "t3code:theme";
  const keys = [
    themeKey,
    THEME_APPEARANCE_MODE_STORAGE_KEY,
    THEME_FOLLOW_SYSTEM_STORAGE_KEY,
    THEME_HALVES_STORAGE_KEY,
  ];
  const snapshot = keys.map((key) => [key, localStorage.getItem(key)] as const);
  try {
    for (const key of keys) localStorage.removeItem(key);
    localStorage.setItem(themeKey, "core-forest");
    localStorage.setItem(THEME_APPEARANCE_MODE_STORAGE_KEY, "dark");
    refreshTheme();
    // This settings component has no route dependency.
    await using view = await render(<ThemeLibrary />, { router: false });
    const core = view.getByRole("button", { name: "Use Sky Blue", exact: true });
    const picker = view.getByRole("combobox", { name: "Appearance mode" });
    const root = document.documentElement;
    const accent = () => root.style.getPropertyValue("--app-theme-accent");
    await expect.element(core).toHaveAttribute("aria-pressed", "true");
    expect(view.container.querySelector('[aria-label="Use Forest"]')).toBeNull();
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.dataset.themeId).toBeUndefined();
    expect(accent()).toBe("");
    // Simply reading the old preference should never rewrite it.
    expect(localStorage.getItem(themeKey)).toBe("core-forest");

    await picker.click();
    await page.getByRole("option", { name: "Light", exact: true }).click();
    await expect.poll(() => root.dataset.themeId).toBe("core-forest");
    await expect.poll(accent).toBe("#2c67c5");

    const parchment = view.getByRole("button", { name: "Use Parchment", exact: true });
    await parchment.click();
    await expect.poll(() => root.dataset.themeId).toBe("core-parchment");
    await core.click();
    await expect.poll(() => root.dataset.themeId).toBe("core-forest");
    expect(localStorage.getItem(THEME_APPEARANCE_MODE_STORAGE_KEY)).toBe("light");
    await picker.click();
    await page.getByRole("option", { name: "Dark", exact: true }).click();
    await expect.poll(() => root.dataset.themeId).toBeUndefined();
    await expect.poll(accent).toBe("");
    await expect.element(core).toHaveAttribute("aria-pressed", "true");
  } finally {
    for (const [key, value] of snapshot) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
    refreshTheme();
  }
});
