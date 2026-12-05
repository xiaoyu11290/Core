import { describe, expect, it } from "vite-plus/test";
import {
  coreModelAssignment,
  coreModelGuidance,
  coreWorkerReasoning,
} from "./coreModelGuidance.ts";

describe("work-specific model guidance", () => {
  const accountPro = JSON.stringify(["deepseek-account", "deepseek-v4-pro"]);
  const apiPro = JSON.stringify(["deepseek-official", "deepseek-v4-pro"]);

  it("uses the advertised default for provider-specific efforts and respects task preferences", () => {
    const model = {
      capabilities: {
        optionDescriptors: [
          {
            type: "select" as const,
            role: "reasoning" as const,
            id: "thought_level",
            label: "Thinking",
            options: [
              { id: "off", label: "Off" },
              { id: "enabled", label: "On", isDefault: true },
              { id: "max", label: "Maximum" },
            ],
          },
        ],
      },
    };
    expect(coreWorkerReasoning(model, "retired")).toEqual({
      id: "thought_level",
      value: "enabled",
    });
    expect(coreWorkerReasoning(model, "off", "max")?.value).toBe("off");
  });

  it.each([
    ["codex", "gpt-6.2-astra"],
    ["codex", "gpt-6.2-sol"],
    ["claudeAgent", "claude-opus-5-5"],
    ["claudeAgent", "claude-sonnet-5-5"],
    ["antigravity", "gemini-4-neon"],
    ["antigravity", "gemini-4-hydrogen"],
    ["acpRegistry", accountPro],
  ])("provides distinct assignments on the advertised %s route %s", (driver, slug) => {
    const notes = (["general", "research", "engineering", "product"] as const).map((profile) =>
      coreModelGuidance(driver, { slug }, driver === "acpRegistry", profile),
    );
    expect(notes.every(Boolean)).toBe(true);
    expect(new Set(notes).size).toBe(4);
  });

  it("keeps the same model strengths across advertised provider routes and work profiles", () => {
    for (const profile of ["general", "research", "engineering", "product"] as const) {
      expect(coreModelGuidance("antigravity", { slug: "gemini-4-neon" }, false, profile)).toContain(
        "润色",
      );
    }
    const flash = coreModelGuidance("acpRegistry", { slug: "deepseek-v4.1-flash" }, false);
    expect(flash).toBeTruthy();
    expect(
      coreModelGuidance(
        "acpRegistry",
        { slug: JSON.stringify(["deepseek-account", "deepseek-flash"]) },
        true,
      ),
    ).toBe(flash);
    for (const [driver, nativeId, relayId] of [
      ["claudeAgent", "claude-fable-5-2", "anthropic/claude-fable-5.2"],
      ["codex", "gpt-6.2-sol", "openai/gpt-6.2-sol"],
      ["antigravity", "gemini-4-neon", "google/gemini-4-neon"],
    ] as const) {
      const original = coreModelGuidance(driver, { slug: nativeId }, false);
      expect(original).toBeTruthy();
      for (const relay of ["acpRegistry", "opencode"]) {
        expect(coreModelGuidance(relay, { slug: relayId }, false)).toBe(original);
      }
    }
  });

  it.each([
    ["acpRegistry", "glm-5.3"],
    ["opencode", "zai/glm-5.4"],
    ["acpRegistry", "mimo-v2-pro"],
    ["opencode", "xiaomi/mimo-v2-flash"],
    ["opencode", "opencode/mimo-v2.6-flash-free"],
    ["acpRegistry", "mimo-v2.6-pro"],
    ["kiro", "claude-opus-5.5"],
    ["kiro", "kimi-k3"],
    ["claudeAgent", "doubao-seed-evolving"],
    ["claudeAgent", "deepseek-flash"],
    ["claudeAgent", "deepseek-v4-pro"],
    ["grok", "grok-4.6"],
    ["opencode", "x-ai/grok-4.7"],
    ["opencode", "qwen/qwen3-coder-next"],
    ["acpRegistry", "moonshotai/kimi-k3"],
  ])("offers a concrete assignment on %s for %s", (driver, slug) => {
    expect(coreModelGuidance(driver, { slug }, false)).toBeTruthy();
    expect(coreModelAssignment(slug)).toBeDefined();
    expect(coreModelGuidance(driver, { slug: "private/" + slug }, false)).toBeUndefined();
  });

  it("recognizes HY chat aliases without downgrading specialist or unknown tools", () => {
    for (const slug of [
      "hy4std",
      "hy4flash-free",
      "opencode-go/hy3",
      "tencent/hy4-preview",
      "opencode/hy4-flash-free",
    ]) {
      expect(coreModelAssignment(slug)).toBe("bounded");
      expect(coreModelGuidance("acpRegistry", { slug }, false)).toContain("素材清单");
    }
    expect(coreModelAssignment("hunyuan3d-2")).toBeUndefined();
    expect(coreModelAssignment("custom/gpt-6-luna")).toBeUndefined();
    expect(coreModelAssignment("opencode/gpt-6.2-sol")).toBe("delivery");
  });

  it("requires the native DeepSeek harness and a known route", () => {
    const note = (slug: string, native: boolean) =>
      coreModelGuidance("acpRegistry", { slug }, native, "research");
    expect(note(accountPro, true)).toBe(note(apiPro, true));
    expect(note(accountPro, false)).toBeUndefined();
    expect(note(JSON.stringify(["unknown", "deepseek-v4-pro"]), true)).toBeUndefined();
    expect(
      coreModelGuidance("codex", { slug: "claude-opus-5-5" }, false, "research"),
    ).toBeUndefined();
    const luna = { slug: "gpt-6-luna" };
    expect(coreModelGuidance("codex", luna, false, "product")).toBe(
      coreModelGuidance("codex", luna, false),
    );
  });
});
