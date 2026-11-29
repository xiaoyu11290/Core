import { describe, expect, it } from "vite-plus/test";
import { coreModelGuidance, coreWorkerReasoning } from "./coreModelGuidance.ts";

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
    expect(coreModelGuidance("claudeAgent", { slug: "claude-fable-5-2" }, false)).toBeTruthy();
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
