import { describe, expect, it } from "vite-plus/test";
import {
  coreAssignmentTopics,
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
    expect(coreWorkerReasoning(model, "general", "retired")).toEqual({
      id: "thought_level",
      value: "enabled",
    });
    expect(coreWorkerReasoning(model, "general", "off", "max")?.value).toBe("off");
  });

  it.each([
    ["codex", "gpt-6.2-sol"],
    ["claudeAgent", "claude-opus-5-5"],
    ["antigravity", "gemini-4-neon"],
    ["opencode", "MiniMaxAI/MiniMax-M3"],
    ["opencode", "minimax/minimax-m3.1-flash"],
    ["opencode", "minimax/minimax-m4"],
    ["opencode", "opencode-go/kimi-k3.1-pro"],
    ["acpRegistry", "glm-5v-turbo"],
    ["opencode", "moonshotai/kimi-k3"],
    ["opencode", "deepseek/deepseek-v4-pro"],
    ["opencode", "qwen/qwen4-35b-a3b"],
    ["opencode", "anthropic/claude-sonnet-4.6"],
  ])(
    "keeps frontend work discoverable when %s / %s is the only available model",
    (driver, slug) => {
      const general = coreModelGuidance(driver, { slug }, false);
      expect(general).toContain("前端");
      expect(coreModelGuidance(driver, { slug }, false, "design")).not.toBe(general);
      expect(coreModelGuidance(driver, { slug }, false, "design", (en) => en)).toMatch(
        /front[ -]?end/i,
      );
      expect(coreModelGuidance(driver, { slug: "private/" + slug }, false)).toBeUndefined();
    },
  );

  it("selects supported reasoning for the model and work without overriding user choices", () => {
    const capabilities = {
      optionDescriptors: [
        {
          type: "select" as const,
          role: "reasoning" as const,
          id: "effort",
          label: "Thinking",
          options: ["low", "medium", "high", "max"].map((id) => ({ id, label: id })),
        },
      ],
    };
    const pick = (slug: string, profile: "general" | "research", preferred?: string) =>
      coreWorkerReasoning({ slug, capabilities }, profile, preferred)?.value;
    expect(pick("gpt-6.2-sol", "general")).toBe("medium");
    expect(pick("gpt-6.2-sol", "research")).toBe("high");
    expect(pick("gpt-6.2-sol", "research", "low")).toBe("low");
    expect(pick("openai/gpt-6-luna", "general")).toBe("low");
    expect(pick("claude-opus-5.5", "general")).toBe("medium");
    expect(pick(accountPro, "general")).toBe("high");
    expect(pick("gemini-4-hydrogen", "general")).toBe("low");
    expect(pick("gemini-4-carbon", "general")).toBe("high");
    expect(pick("qwen4-35b-a3b", "general")).toBe("high");
    expect(pick("MiniMax/MiniMax-M3.1-Flash", "general")).toBe("medium");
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
    ["opencode", "opencode-go/kimi-k2.7-code"],
    ["acpRegistry", "step-5-preview"],
    ["opencode", "opencode/nemotron-3.5-super-vl-free"],
    ["opencode", "opencode-go/longcat-2.5"],
    ["opencode", "opencode-go/qwen3.8-flash"],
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
    expect(coreModelAssignment("google/gpt-6-luna")).toBeUndefined();
    expect(
      coreModelGuidance("opencode", { slug: "openai/claude-opus-5.5" }, false),
    ).toBeUndefined();
    expect(coreAssignmentTopics("rapid interaction")).toEqual([]);
    expect(coreAssignmentTopics("实验设计")).toEqual(coreAssignmentTopics("research"));
    expect(coreAssignmentTopics("review an experimental design")).toEqual(
      coreAssignmentTopics("论文"),
    );
    expect(coreAssignmentTopics("canvas UI")).toEqual(coreAssignmentTopics("画布界面"));
    expect(coreAssignmentTopics("scientific charts")).toEqual(coreAssignmentTopics("科研图表"));
    expect(coreAssignmentTopics("API design")).toEqual(coreAssignmentTopics("后端接口"));
    expect(coreAssignmentTopics("系统设计")).not.toEqual(coreAssignmentTopics("画布"));
    expect(coreAssignmentTopics("请写React组件并接API")).toHaveLength(2);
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
    expect(coreModelGuidance("codex", luna, false, "product")).toContain("分拣反馈");
  });
});
