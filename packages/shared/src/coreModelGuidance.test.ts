import { describe, expect, it } from "vite-plus/test";
import {
  coreAssignmentTopics,
  coreGuidanceMatches,
  coreModelAssignment,
  coreWorkerReasoning,
} from "./coreModelGuidance.ts";

describe("model assignment guidance", () => {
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

  it("selects supported reasoning for the model without overriding user choices", () => {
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
    const pick = (slug: string, preferred?: string) =>
      coreWorkerReasoning({ slug, capabilities }, preferred)?.value;
    expect(pick("gpt-6.2-sol")).toBe("medium");
    expect(pick("gpt-6.2-sol", "low")).toBe("low");
    expect(pick("openai/gpt-6-luna")).toBe("low");
    expect(pick("claude-opus-5.5")).toBe("medium");
    expect(pick(accountPro)).toBe("high");
    expect(pick("gemini-4-hydrogen")).toBe("low");
    expect(pick("gemini-4-carbon")).toBe("high");
    expect(pick("qwen4-35b-a3b")).toBe("high");
    expect(pick("MiniMax/MiniMax-M3.1-Flash")).toBe("medium");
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
  ])("recognizes assignment limits on %s for %s", (_driver, slug) => {
    expect(coreModelAssignment(slug)).toBeDefined();
    expect(coreModelAssignment("private/" + slug)).toBeUndefined();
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
    }
    expect(coreModelAssignment("hunyuan3d-2")).toBeUndefined();
    expect(coreModelAssignment("custom/gpt-6-luna")).toBeUndefined();
    expect(coreModelAssignment("google/gpt-6-luna")).toBeUndefined();
    expect(coreModelAssignment("opencode/gpt-6.2-sol")).toBe("delivery");
  });

  it("recognizes specialties without treating excluded work as a positive match", () => {
    expect(coreGuidanceMatches("前后端联调", "frontend")).toBe(true);
    expect(coreGuidanceMatches("查资料、核实来源", "web search")).toBe(true);
    expect(coreGuidanceMatches("编程与调试", "coding")).toBe(true);
    expect(coreGuidanceMatches("润色改写", "editing")).toBe(true);
    expect(coreGuidanceMatches("中文润色", "writing")).toBe(true);
    expect(coreGuidanceMatches("调试 C++", "coding")).toBe(true);
    expect(coreGuidanceMatches("javascripture", "code")).toBe(false);
    expect(coreGuidanceMatches("research notes", "search")).toBe(false);
    expect(coreGuidanceMatches("摘要和翻译", "translate")).toBe(true);
    expect(coreGuidanceMatches("文档润色，不要联网搜索", "搜索")).toBe(false);
    expect(coreGuidanceMatches("只找来源，不写代码", "代码")).toBe(false);
    expect(coreGuidanceMatches("核对图表，不做版式设计", "design")).toBe(false);
    expect(coreGuidanceMatches("素材收集，不适合建模", "建模")).toBe(false);
    expect(coreGuidanceMatches("Review charts, not for layout", "设计")).toBe(false);
    expect(coreGuidanceMatches("Review charts, not for layout", "图表")).toBe(true);
    expect(coreAssignmentTopics("诊断")).toEqual(coreAssignmentTopics("debugging"));
    expect(coreAssignmentTopics("批量提取字段").length).toBeGreaterThan(0);
    expect(coreGuidanceMatches("跨服务故障", "跨服务诊断")).toBe(true);
    expect(coreAssignmentTopics("排除部署问题后查跨服务超时")).toContainEqual(
      expect.arrayContaining(["跨服务"]),
    );
    expect(coreAssignmentTopics("把 CSV 转成 JSON")).toEqual(coreAssignmentTopics("格式转换"));
    expect(coreAssignmentTopics("查看 JSON")).toEqual([]);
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
  });

  it("keeps provider routes scoped to known aliases", () => {
    expect(coreModelAssignment(accountPro)).toBe(coreModelAssignment(apiPro));
    expect(coreModelAssignment(JSON.stringify(["unknown", "deepseek-v4-pro"]))).toBeUndefined();
    expect(coreModelAssignment("openai/claude-opus-5.5")).toBeUndefined();
  });
});
