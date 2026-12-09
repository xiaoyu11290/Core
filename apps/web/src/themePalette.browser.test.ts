import { converter } from "culori/fn";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { applyThemePalette, getStandardPaintedThemeColors } from "./themePalette";

const toRgb = converter("rgb");

function paintedChannels(variable: string, canvas: readonly number[] = [0, 0, 0]): number[] {
  const probe = document.createElement("div");
  probe.style.backgroundColor = `var(${variable})`;
  document.body.append(probe);
  try {
    const color = toRgb(getComputedStyle(probe).backgroundColor)!;
    const alpha = color.alpha ?? 1;
    return [color.r, color.g, color.b].map(
      (channel, index) => (channel * alpha + (canvas[index]! / 255) * (1 - alpha)) * 255,
    );
  } finally {
    probe.remove();
  }
}

describe("standard painted theme colors", () => {
  it("match the chip surfaces index.css paints", () => {
    const root = document.documentElement;
    try {
      for (const appearance of ["light", "dark"] as const) {
        root.classList.toggle("dark", appearance === "dark");
        const colors = getStandardPaintedThemeColors(appearance);
        const canvas = paintedChannels("--background");
        for (const [variable, role] of [
          ["--background", "canvas"],
          ["--card", "surface"],
          ["--surface-raised", "surfaceRaised"],
          ["--message-surface", "messageSurface"],
          ["--message-foreground", "messageForeground"],
        ] as const) {
          const expected = toRgb(colors[role])!;
          const painted = paintedChannels(variable, canvas);
          [expected.r, expected.g, expected.b].forEach((channel, index) => {
            expect(Math.abs(channel * 255 - painted[index]!), `${appearance} ${role}`).toBeLessThan(
              1.5,
            );
          });
        }
      }
    } finally {
      root.classList.remove("dark");
    }
  });

  it("applies a custom chat color in both appearances and restores the standard palette", () => {
    const root = document.documentElement;
    try {
      root.style.setProperty("--custom-chat-accent", "#7c3aed");
      for (const appearance of ["light", "dark"] as const) {
        root.classList.toggle("dark", appearance === "dark");
        delete root.dataset.customChatAccent;
        const standardSurface = paintedChannels("--message-surface");
        const standardLink = paintedChannels("--chat-link-foreground");

        root.dataset.customChatAccent = "";
        const [red, green, blue] = paintedChannels("--chat-link-foreground");
        expect(blue!).toBeGreaterThan(green!);
        expect([red, green, blue]).not.toEqual(standardLink);
        expect(paintedChannels("--message-surface")).not.toEqual(standardSurface);

        delete root.dataset.customChatAccent;
        expect(paintedChannels("--message-surface")).toEqual(standardSurface);
        expect(paintedChannels("--chat-link-foreground")).toEqual(standardLink);
      }
    } finally {
      delete root.dataset.customChatAccent;
      root.style.removeProperty("--custom-chat-accent");
      root.classList.remove("dark");
    }
  });
});

it("paints Core light's neutral chrome and blue conversation accents", () => {
  const root = document.documentElement;
  const previousTheme = root.dataset.themeId ?? "system";
  const wasDark = root.classList.contains("dark");
  root.classList.remove("dark");
  try {
    applyThemePalette("core-forest", "light");
    for (const [token, rgb] of [
      ["--background", [255, 255, 255]],
      ["--app-chrome-background", [247, 248, 249]],
      ["--toolbar-background", [255, 255, 255]],
      ["--sidebar", [247, 248, 249]],
      ["--sidebar-row-selected", [235, 238, 239]],
      ["--foreground", [26, 28, 31]],
      ["--message-surface", [232, 243, 254]],
      ["--message-action", [44, 103, 197]],
    ] as const) {
      expect(paintedChannels(token).map(Math.round), token).toEqual(rgb);
    }
    expect(getComputedStyle(root).getPropertyValue("--surface-grain").trim()).toBe("none");
  } finally {
    root.classList.toggle("dark", wasDark);
    applyThemePalette(previousTheme, wasDark ? "dark" : "light");
  }
});
