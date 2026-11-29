import type { ThreadId } from "@t3tools/contracts";
import {
  injectMcpAppCsp,
  MCP_APP_MAX_HTML_BYTES,
  MCP_APP_MIME_TYPE,
  MCP_APP_RESOURCE_SCHEME,
  readMcpAppCsp,
  readMcpAppPermissions,
  type McpAppReference,
} from "@t3tools/shared/mcpApp";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Predicate from "effect/Predicate";

import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import { createAttachmentId } from "../attachmentStore.ts";
import { injectChatGptWidgetBridge } from "./chatGptWidgetBridge.ts";

const encoder = new TextEncoder();

function readMcpAppDocument(
  contents: ReadonlyArray<unknown>,
  uri: string,
):
  | { readonly html: string | null; readonly meta: unknown; readonly chatGptWidget: boolean }
  | undefined {
  for (const content of contents) {
    if (!Predicate.isObject(content)) continue;
    if (content.uri !== undefined && content.uri !== uri) continue;
    const mimeType =
      typeof content.mimeType === "string"
        ? content.mimeType.replace(/\s+/g, "").toLowerCase()
        : "";
    const chatGptWidget = mimeType === "text/html+skybridge";
    if (mimeType !== MCP_APP_MIME_TYPE && !chatGptWidget) continue;
    // Bound before decoding to avoid oversized copies; UTF-8 is at least string length, base64 decodes to 3/4.
    const html =
      typeof content.text === "string"
        ? content.text.length > MCP_APP_MAX_HTML_BYTES
          ? null
          : content.text
        : typeof content.blob === "string"
          ? content.blob.length > Math.ceil(MCP_APP_MAX_HTML_BYTES / 3) * 4
            ? null
            : Buffer.from(content.blob, "base64").toString("utf8")
          : undefined;
    if (html === null) return { html: null, meta: undefined, chatGptWidget };
    if (html === undefined || html.trim() === "") continue;
    const meta = Predicate.isObject(content._meta) ? content._meta : {};
    return { html, meta, chatGptWidget };
  }
  return undefined;
}

export const snapshotMcpApp = Effect.fn("McpAppSnapshot.snapshot")(function* (input: {
  readonly attachmentsDir: string;
  readonly threadId: ThreadId;
  readonly server: string;
  readonly tool: string;
  readonly resourceUri: string;
  readonly contents: ReadonlyArray<unknown>;
}) {
  if (!input.resourceUri.startsWith(MCP_APP_RESOURCE_SCHEME)) return undefined;
  const document = readMcpAppDocument(input.contents, input.resourceUri);
  if (document === undefined) return undefined;
  if (document.html === null || encoder.encode(document.html).byteLength > MCP_APP_MAX_HTML_BYTES) {
    yield* Effect.logWarning("MCP app document exceeds the size limit.", {
      server: input.server,
      resourceUri: input.resourceUri,
    });
    return undefined;
  }
  // The `-html` suffix makes the asset route serve it as a sandboxed document.
  const attachmentId = createAttachmentId(input.threadId, "html");
  const filePath =
    attachmentId === null
      ? null
      : resolveAttachmentRelativePath({
          attachmentsDir: input.attachmentsDir,
          relativePath: `${attachmentId}.html`,
        });
  if (attachmentId === null || filePath === null) return undefined;
  const html = document.chatGptWidget ? injectChatGptWidgetBridge(document.html) : document.html;
  const meta = Predicate.isObject(document.meta) ? document.meta : {};
  const ui = Predicate.isObject(meta.ui) ? meta.ui : {};
  const legacyCsp =
    document.chatGptWidget && Predicate.isObject(meta["openai/widgetCSP"])
      ? meta["openai/widgetCSP"]
      : {};
  const csp = readMcpAppCsp(
    ui.csp ?? {
      connectDomains: legacyCsp.connect_domains,
      resourceDomains: legacyCsp.resource_domains,
      frameDomains: legacyCsp.frame_domains,
    },
  );
  const fileSystem = yield* FileSystem.FileSystem;
  // Failed or interrupted writes remove documents that thread deletion cannot yet find.
  yield* fileSystem
    .writeFileString(filePath, injectMcpAppCsp(html, csp))
    .pipe(Effect.onError(() => fileSystem.remove(filePath, { force: true }).pipe(Effect.ignore)));
  const permissions = readMcpAppPermissions(ui.permissions);
  return {
    attachmentId,
    server: input.server,
    tool: input.tool,
    resourceUri: input.resourceUri,
    ...(csp === undefined ? {} : { csp }),
    ...(permissions === undefined ? {} : { permissions }),
    ...(typeof ui.prefersBorder === "boolean"
      ? { prefersBorder: ui.prefersBorder }
      : document.chatGptWidget && typeof meta["openai/widgetPrefersBorder"] === "boolean"
        ? { prefersBorder: meta["openai/widgetPrefersBorder"] }
        : {}),
  } satisfies McpAppReference;
});
