import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Use all three note examples in Chinese and compare a draft with the saved model note",
  WEB,
  async ({ t3, app, screen }) => {
    await t3.project("实验记录");
    await t3.open("/settings/general");
    const language = screen.getByRole("combobox", /^(Language|语言)$/);
    await language.tap();
    await screen.getByRole("option", "中文（简体）").tap();
    await expect(language).toHaveText("中文（简体）");
    await app.open("/settings/models");
    await screen.getByRole("textbox", "查找模型").fill("showcase");
    await screen.getByRole("button", /Showcase 的备注/).tap();
    const note = screen.getByRole("textbox", /Showcase 我的备注/);
    await expect(note).toBeVisible();
    const initial = await note.inputValue();
    await screen.getByRole("button", "试分工").tap();
    const apply = screen.getByRole("button", "分工示例");
    const sample = screen.getByRole("textbox", "测试任务");
    for (const [role, task] of [
      ["代码与推理", "核对公式，计算两组数据的平均值。"],
      ["检索与整理", "从合同中提取公司和金额，按原文整理成表格。"],
      ["写作与翻译", "把这段话翻译成英文。"],
    ] as const) {
      await apply.tap();
      const item = screen.getByRole("menuitem", role);
      await item.tap();
      await expect(item).toBeHidden();
      await sample.fill(task);
      await expect(screen.getByText("优先匹配", { exact: true })).toBeVisible();
      await expect(screen.getByRole("switch", "包含未保存的修改")).toBeVisible();
    }
    const discard = screen.getByRole("button", "放弃更改", { exact: true });
    await app.screenshot("zh-draft");
    await expect(discard).toBeVisible();
    await discard.tap();
    await expect(note).toHaveValue(initial);
    await apply.tap();
    await screen.getByRole("menuitem", "写作与翻译").tap();
    await screen.getByRole("button", "保存", { exact: true }).tap();
    await expect(screen.getByRole("switch", "包含未保存的修改")).toBeHidden();
    await app.open("/settings/models");
    await screen.getByRole("textbox", "查找模型").fill("showcase");
    await expect(screen.getByText(/要交付一篇文字或修改文字/)).toBeVisible();
    await app.screenshot("zh-reopen");
  },
);
