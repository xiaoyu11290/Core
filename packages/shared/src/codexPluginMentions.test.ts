import { expect, it } from "vite-plus/test";
import { codexPluginInputs, formatCodexPluginMention } from "./codexPluginMentions.ts";

it("sends a selected plugin once and leaves quoted code and ordinary names alone", () => {
  const link = formatCodexPluginMention({ name: "Outlook Email", id: "outlook-email@remote" });
  const other = formatCodexPluginMention({ name: "GitHub", id: "github@remote" });
  expect(codexPluginInputs(`GitHub ${link} ${link}\n\n\`${other}\`\n\n~~~\n${other}\n~~~`)).toEqual(
    [{ type: "mention", name: "Outlook Email", path: "plugin://outlook-email@remote" }],
  );
  expect(codexPluginInputs(`请用 ${other} 和 ${link}`)).toHaveLength(2);
});
