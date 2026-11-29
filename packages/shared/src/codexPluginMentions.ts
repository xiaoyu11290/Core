import type { Root } from "mdast";
import { parseMarkdownWithMath } from "./markdownMath.ts";

export function codexPluginId(href: string) {
  return /^plugin:\/\/([a-z0-9_.-]+@[a-z0-9_.-]+)$/i.exec(href)?.[1] ?? null;
}

export function formatCodexPluginMention(plugin: { id: string; name: string }) {
  const label = plugin.name.replace(/[\[\]\\\r\n]/g, " ").trim() || plugin.id;
  return `[@${label}](plugin://${plugin.id})`;
}

export function collectCodexPluginMentions(text: string) {
  const mentions: Array<{ id: string; label: string; source: string; start: number; end: number }> =
    [];
  if (!text.includes("](plugin://")) return mentions;
  function visit(node: Root | Root["children"][number]) {
    if (node.type === "link") {
      const id = codexPluginId(node.url);
      const label = node.children[0];
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (
        id &&
        start !== undefined &&
        end !== undefined &&
        node.children.length === 1 &&
        label?.type === "text" &&
        label.value.startsWith("@") &&
        label.value.length > 1
      ) {
        mentions.push({
          id,
          label: label.value.slice(1),
          start,
          end,
          source: text.slice(start, end),
        });
      }
    } else if ("children" in node) node.children.forEach(visit);
  }
  visit(parseMarkdownWithMath(text));
  return mentions;
}

/** Only explicit references in the submitted message, before quoted files and project memory are added. */
export function codexPluginInputs(text: string) {
  const unique = new Map<string, { type: "mention"; path: string; name: string }>();
  for (const { id, label } of collectCodexPluginMentions(text)) {
    unique.set(id, { type: "mention", name: label, path: `plugin://${id}` });
  }
  return [...unique.values()];
}
