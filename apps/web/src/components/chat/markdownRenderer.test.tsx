import {
  CHAT_MARKDOWN_REHYPE_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS,
} from "@t3tools/shared/markdownPipeline";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { describe, expect, it } from "vite-plus/test";

import { createIncrementalMarkdownPlugin } from "../../markdown-incremental";
import { rehypeAssistantReading } from "./markdownAssistantReading";
import { createMarkdownRenderer } from "./markdownRenderer";

// Visible in the markup, so every URL attribute must pass through it.
const urlTransform = (url: string) => `${url}#seen`;

describe("createMarkdownRenderer", () => {
  const render = createMarkdownRenderer({
    remarkPlugins: CHAT_MARKDOWN_REMARK_PLUGINS,
    rehypePlugins: CHAT_MARKDOWN_REHYPE_PLUGINS,
    components: {},
    urlTransform,
  });

  it.each([
    '# Title\n\nText with `code`, **bold**, [a link](https://example.com "t") and https://bare.example.com.',
    "![shot](./shot.png) and [file](file:///C:/repo/a.ts) and [bad](javascript:alert(1))",
    "<details><summary>More</summary>\n\nHidden <b>bold</b> <script>x()</script>\n\n</details>",
    "| a | b |\n| - | - |\n| <br> | [x](#frag) |\n\n- [ ] task\n- [x] done",
    '```ts title="a.ts"\nconst a = 1;\n```\n\n> [!WARNING]\n> careful <a>bare</a>',
    "Footnote[^1] and ~~strike~~\n\n[^1]: the note",
    // Each GFM construct the parser skips when its text cannot match, next to one that can.
    "Mail me@example.com, see www.example.com and HTTPS://example.com/a, not [x](https://y.z).",
    "a.b-c_d+e@x.io and @user\n\n`me@x.io` <me@x.io>",
    "A table without pipes\n:--",
    "> | quoted |\n> | - |\n> | body |\n\n- [ ] open\n- [X] done",
    "Escaped www\\.example.com and me&#64;example.com",
    "\ufeffA byte order mark\n\n| a |\n| - |\n| b |",
    "> - | a |\r\n>   | - |\r\n>   | me@x.io |\r\n\n-\t[ ] tab\n\n  ~~lazy~~",
  ])("renders what react-markdown renders: %j", (source) => {
    const expected = renderToStaticMarkup(
      <ReactMarkdown
        remarkPlugins={CHAT_MARKDOWN_REMARK_PLUGINS}
        rehypePlugins={CHAT_MARKDOWN_REHYPE_PLUGINS}
        urlTransform={urlTransform}
      >
        {source}
      </ReactMarkdown>,
    );
    const element = render(source);
    expect(renderToStaticMarkup(element)).toBe(expected);
    render.remember(source, element);
    expect(render(source)).toBe(element);
  });

  it("renders what react-markdown renders while a reply streams through the incremental parser", () => {
    const reply =
      "```ts\nconst a = 1;\n```\n\n| a | b |\n| - | - |\n| me@x.io | www.x.io |\n\nDone ~~now~~.";
    // As ChatMarkdown streams: one incremental plugin for the reply, a fresh renderer per update.
    const incremental = createIncrementalMarkdownPlugin();
    for (let end = 1; end <= reply.length; end++) {
      const source = reply.slice(0, end);
      const streamed = createMarkdownRenderer({
        remarkPlugins: [...CHAT_MARKDOWN_REMARK_PLUGINS, incremental],
        rehypePlugins: CHAT_MARKDOWN_REHYPE_PLUGINS,
        components: {},
        urlTransform,
      })(source);
      expect(renderToStaticMarkup(streamed)).toBe(
        renderToStaticMarkup(
          <ReactMarkdown
            remarkPlugins={CHAT_MARKDOWN_REMARK_PLUGINS}
            rehypePlugins={CHAT_MARKDOWN_REHYPE_PLUGINS}
            urlTransform={urlTransform}
          >
            {source}
          </ReactMarkdown>,
        ),
      );
    }
  });

  it("keeps cached messages when one far larger than the cache is rendered", () => {
    const element = render("Kept *message*");
    render.remember("Kept *message*", element);
    const large = "x".repeat(600_000);
    render.remember(large, render(large));
    expect(render("Kept *message*")).toBe(element);
  });

  it("marks standalone bold headings and numeric report columns without changing authored alignment", () => {
    const renderReply = createMarkdownRenderer({
      remarkPlugins: CHAT_MARKDOWN_REMARK_PLUGINS,
      rehypePlugins: [...CHAT_MARKDOWN_REHYPE_PLUGINS, rehypeAssistantReading],
      components: {},
      urlTransform,
    });
    const reply = renderToStaticMarkup(
      renderReply(
        [
          "**换数据集后，哪种方案更好？**",
          "",
          "本轮以 **D-ECE** 为主。",
          "",
          "| 场景 | D-ECE / AP50 | 始终居中 | 混合列 |",
          "| --- | --- | :---: | --- |",
          "| 夜间 | **3.08** / 52.04 | 5.2% | 4.2 |",
          "| 雾天 | — | 6.4% | 缺数据 |",
        ].join("\n"),
      ),
    );
    expect(reply).toContain(
      '<p data-reply-heading=""><strong>换数据集后，哪种方案更好？</strong></p>',
    );
    expect(reply).toContain("本轮以 <strong>D-ECE</strong> 为主。");
    expect(reply.match(/data-reply-heading=/gu)).toHaveLength(1);
    expect(reply.match(/data-reply-metric=/gu)).toHaveLength(3);
    expect(reply).toContain('<th data-reply-metric="">D-ECE / AP50</th>');
    expect(reply).toContain('<th style="text-align:center">始终居中</th>');
  });
});
