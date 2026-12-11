import {
  ChatFileAttachment,
  ChatImageAttachment,
  type ProjectDeliverable,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { renderCodexInlineDirectivesAsMarkdown } from "@t3tools/shared/codexMarkdownDirectives";
import {
  extractMarkdownLinks,
  parseMarkdownFileLink,
  resolveMarkdownFileLinkTarget,
} from "@t3tools/shared/markdownLinks";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

interface Source {
  threadId: ThreadId;
  threadTitle: string;
  workspaceRoot: string;
  time: string;
  id: string;
  kind: "message" | "render" | "image";
  payload: string;
}

const pageSize = 80;
const decodeAttachment = Schema.decodeUnknownOption(
  Schema.Union([ChatFileAttachment, ChatImageAttachment]),
);
const imageExtension = /\.(?:png|jpe?g|webp|gif|svg|avif|heic|heif|bmp)$/i;
const webExtension = /\.html?$/i;
const documentExtension =
  /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|md|txt|csv|tsv|zip|7z|tar|gz|mp4|webm|mov|mp3|wav|ogg|m4a)$/i;
const publishedLinkLabel =
  /交付|成果|成品|演示|预览|在线查看|部署|下载|\b(?:deliverable|live site|deployed|demo|preview|download|release)\b/i;

type LocatedDeliverable = ProjectDeliverable & { readonly fileIdentity?: string };

function collect(source: Source): LocatedDeliverable[] {
  const data = JSON.parse(source.payload) as {
    text?: string;
    attachments?: unknown[];
    toolName?: string;
    output?: unknown;
  };
  const common = {
    threadId: source.threadId,
    threadTitle: source.threadTitle,
    publishedAt: source.time,
  };
  if (source.kind === "image") {
    const item = JSON.parse(source.payload) as {
      output?: { savedPath?: string };
      nativeItemRef?: { nativeId?: string };
    };
    const target = item.output?.savedPath;
    if (!target || !item.nativeItemRef?.nativeId) return [];
    const normalized = target.replaceAll("\\", "/");
    const match = /(?:^|\/)generated_images\/[a-f0-9-]+\/([^/]+)\.png$/i.exec(normalized);
    if (normalized.split("/").includes("..") || match?.[1] !== item.nativeItemRef.nativeId)
      return [];
    return [{ ...common, kind: "image", name: "生成的图片.png", target, fileIdentity: target }];
  }
  if (source.kind === "render") {
    const render = htmlRenderFromToolItem({ toolName: data.toolName, output: data.output });
    return render
      ? [
          {
            ...common,
            kind: "render",
            name: render.title,
            target: render.attachmentId,
            height: render.height,
          },
        ]
      : [];
  }

  const delivered: LocatedDeliverable[] = [];
  for (const item of data.attachments ?? []) {
    const attachment = decodeAttachment(item);
    if (attachment._tag !== "Some") continue;
    const asset = attachment.value;
    delivered.push({
      ...common,
      name: asset.name,
      target: asset.id,
      kind: asset.type === "image" ? "image" : "attachment",
      attachment: asset,
    });
  }

  const deliveryWording =
    /已(?:生成|导出|保存|写好|写入|交付|改成|验收)|(?:验收|核验|验证)通过|最终(?:文件|稿|版)|定稿|成品|交付文件|下载|\b(?:exported|delivered|attached|accepted|verified deliverable|final file)\b/i;
  const referenceWording = /参考|参见|来源|依据|引用|\b(?:references?|sources?|citations?)\b/i;
  const segments = renderCodexInlineDirectivesAsMarkdown(data.text ?? "")
    .replace(/^`{3,}[^\n]*\n[\s\S]*?^`{3,}[^\n]*/gmu, "")
    .split(/(?:\r?\n|[。！？])/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const links = segments.flatMap((segment, index) => {
    const previous = segments[index - 1] ?? "";
    const leadIn = /^[*\s-]*\[/.test(segment) && !previous.includes("](") ? previous : "";
    const explicit =
      deliveryWording.test(segment) ||
      (deliveryWording.test(leadIn) && !referenceWording.test(leadIn));
    return extractMarkdownLinks(segment).map((link) => ({ ...link, explicit }));
  });
  for (const { href, label, explicit } of links) {
    if (referenceWording.test(label)) continue;
    if (/^https?:\/\//i.test(href)) {
      if (!publishedLinkLabel.test(label)) continue;
      let url: URL;
      try {
        url = new URL(href);
      } catch {
        continue;
      }
      if (url.username || url.password) continue;
      const file = decodeSafe(url.pathname.split("/").filter(Boolean).at(-1) ?? "");
      const kind = imageExtension.test(file)
        ? "image"
        : documentExtension.test(file)
          ? "file"
          : "web";
      delivered.push({
        ...common,
        name: label,
        kind,
        target: url.href,
      });
      continue;
    }

    const resolved = resolveMarkdownFileLinkTarget(href, source.workspaceRoot);
    const file = resolved && parseMarkdownFileLink(resolved);
    if (!file || file.line !== undefined) continue;
    if (!explicit && !publishedLinkLabel.test(label) && !/结果图|结果表|最终报告/u.test(label))
      continue;
    const relative = workspaceRelativeFilePath(file.path, source.workspaceRoot);
    if (!relative) continue;
    const kind = imageExtension.test(relative)
      ? "image"
      : webExtension.test(relative)
        ? "web"
        : "file";
    if (kind === "file" && !documentExtension.test(relative)) continue;
    delivered.push({
      ...common,
      name: relative.split(/[\\/]/).at(-1) ?? relative,
      kind,
      target: relative,
      fileIdentity: file.path,
      workspaceRoot: source.workspaceRoot,
    });
  }
  return delivered;
}

function decodeSafe(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const readProjectDeliverables = Effect.fn("ProjectDeliverables.read")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly projectId: ProjectId;
    readonly cursor?: { readonly time: string; readonly id: string };
  },
) {
  const cursor = input.cursor;
  const rows = yield* sql<Source>`
    WITH project_threads AS (
      SELECT t.thread_id, t.title, COALESCE(NULLIF(json_extract(t.payload_json, '$.worktreePath'), ''), p.workspace_root) AS root
      FROM orchestration_v2_projection_threads t
      JOIN projection_projects p ON p.project_id = t.project_id
      WHERE t.project_id = ${input.projectId} AND t.deleted_at IS NULL AND p.deleted_at IS NULL
        AND COALESCE(json_extract(t.payload_json, '$.lineage.sideChat'), 0) = 0
    ), sources AS (
      SELECT t.thread_id AS threadId, t.title AS threadTitle, t.root AS workspaceRoot,
        m.updated_at AS time, 'm:' || m.message_id AS id, 'message' AS kind, m.payload_json AS payload
      FROM project_threads t JOIN orchestration_v2_projection_messages m ON m.thread_id = t.thread_id
      WHERE m.role = 'assistant' AND m.streaming = 0
        AND (instr(m.payload_json, '](') > 0 OR instr(m.payload_json, ':codex-file-citation') > 0 OR json_array_length(m.payload_json, '$.attachments') > 0)
      UNION ALL
      SELECT t.thread_id, t.title, t.root, i.updated_at, 'i:' || i.turn_item_id, 'render', i.payload_json
      FROM project_threads t JOIN orchestration_v2_projection_turn_items i ON i.thread_id = t.thread_id
      WHERE i.type='dynamic_tool' AND i.status='completed'
        AND instr(i.payload_json, 'htmlRender') > 0
      UNION ALL
      SELECT t.thread_id,t.title,t.root,i.updated_at,'i:' || i.turn_item_id,'image',i.payload_json
      FROM project_threads t JOIN orchestration_v2_projection_turn_items i ON i.thread_id=t.thread_id
      WHERE i.type='dynamic_tool' AND i.status='completed'
        AND json_extract(i.payload_json,'$.nativeItemRef.driver')='codex'
        AND json_extract(i.payload_json,'$.toolName')='image_gen.imagegen'
        AND json_extract(i.payload_json,'$.output.status')='completed'
        AND json_type(i.payload_json,'$.output.savedPath')='text'
    )
    SELECT * FROM sources
    WHERE (${cursor?.time ?? null} IS NULL OR (time, id) < (${cursor?.time ?? null}, ${cursor?.id ?? null}))
    ORDER BY time DESC, id DESC
    LIMIT ${pageSize + 1}
  `.pipe(NodeSqliteClient.readOnly);

  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  const items = new Map<string, ProjectDeliverable>();
  for (const { fileIdentity, ...item } of page.flatMap(collect)) {
    const identity = fileIdentity ?? item.target;
    if (!items.has(identity)) items.set(identity, item);
  }
  return {
    items: [...items.values()],
    next: last && rows.length > pageSize ? { time: last.time, id: last.id } : null,
  };
});
