import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import * as Schema from "effect/Schema";
import { isSharedPluginError } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Redacted from "effect/Redacted";
import { pluginError, pluginResults, resultLimit } from "./results.ts";

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
const json = Schema.fromJsonString(Schema.Unknown);
const encodeJson = Schema.encodeEffect(json);
const decodeJson = Schema.decodeEffect(json);
export const useOutlook = Effect.fn("SharedPlugins.useOutlook")(function* (
  id: "outlook-calendar" | "outlook-email",
  token: Redacted.Redacted<string>,
  query?: string,
) {
  const calendar = id === "outlook-calendar";
  const url = new URL(
    "https://graph.microsoft.com/v1.0/me/" + (calendar ? "calendar/calendarView" : "messages"),
  );
  url.searchParams.set("$top", String(query ? resultLimit : 1));
  url.searchParams.set(
    "$select",
    !query ? "id" : calendar ? "subject,start,webLink" : "subject,receivedDateTime,webLink",
  );
  if (calendar) {
    const now = yield* DateTime.now;
    url.searchParams.set("startDateTime", DateTime.formatIso(now));
    url.searchParams.set("endDateTime", DateTime.formatIso(DateTime.add(now, { days: 30 })));
    if (query)
      url.searchParams.set("$filter", "contains(subject,'" + query.replaceAll("'", "''") + "')");
  } else if (query) {
    url.searchParams.set("$search", '"subject:' + query.replace(/["\\]/gu, " ") + '"');
  }
  const data = yield* graphRequest(token, url, "GET");
  if (!query) return [];
  return yield* pluginResults(
    id,
    yield* decodeJson(data).pipe(Effect.mapError(() => pluginError("unavailable"))),
  );
});

const graphRequest = Effect.fn("SharedPlugins.graphRequest")(function* (
  token: Redacted.Redacted<string>,
  url: URL,
  method: string,
  body?: object,
) {
  const send = yield* FetchHttpClient.Fetch;
  const payload = body
    ? yield* encodeJson(body).pipe(Effect.mapError(() => pluginError("invalid-query")))
    : undefined;
  return yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await send(url, {
        method,
        headers: {
          Authorization: "Bearer " + Redacted.value(token),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(payload ? { body: payload } : {}),
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      });
      if (!response.ok)
        throw pluginError(
          response.status === 401
            ? "reauth"
            : response.status === 403
              ? "forbidden"
              : response.status === 429
                ? "rate-limit"
                : response.status === 400
                  ? "invalid-query"
                  : "network",
        );
      const status = "HTTP " + response.status;
      if (response.status === 204 || response.headers.get("content-length") === "0") return status;
      const reader = response.body?.getReader();
      if (!reader) return status;
      const decoder = new TextDecoder();
      let size = 0;
      let text = "";
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 2 * 1024 * 1024) {
          await reader.cancel();
          throw pluginError("unavailable");
        }
        text += decoder.decode(part.value, { stream: true });
      }
      text += decoder.decode();
      return text || status;
    },
    catch: (error) => (isSharedPluginError(error) ? error : pluginError("network")),
  });
});

const mail = {
  list_messages: "GET messages",
  get_message: "GET messages/{messageId}",
  create_draft: "POST messages",
  update_message: "PATCH messages/{messageId}",
  delete_message: "DELETE messages/{messageId}",
  send_mail: "POST sendMail",
  send_draft: "POST messages/{messageId}/send",
  reply: "POST messages/{messageId}/reply",
  reply_all: "POST messages/{messageId}/replyAll",
  forward: "POST messages/{messageId}/forward",
  create_reply: "POST messages/{messageId}/createReply",
  create_reply_all: "POST messages/{messageId}/createReplyAll",
  create_forward: "POST messages/{messageId}/createForward",
  move_message: "POST messages/{messageId}/move",
  copy_message: "POST messages/{messageId}/copy",
  list_folders: "GET mailFolders",
  get_folder: "GET mailFolders/{folderId}",
  list_child_folders: "GET mailFolders/{folderId}/childFolders",
  create_folder: "POST mailFolders",
  create_child_folder: "POST mailFolders/{folderId}/childFolders",
  update_folder: "PATCH mailFolders/{folderId}",
  delete_folder: "DELETE mailFolders/{folderId}",
  move_folder: "POST mailFolders/{folderId}/move",
  copy_folder: "POST mailFolders/{folderId}/copy",
  list_folder_messages: "GET mailFolders/{folderId}/messages",
  create_folder_message: "POST mailFolders/{folderId}/messages",
  list_attachments: "GET messages/{messageId}/attachments",
  get_attachment: "GET messages/{messageId}/attachments/{attachmentId}",
  add_attachment: "POST messages/{messageId}/attachments",
  delete_attachment: "DELETE messages/{messageId}/attachments/{attachmentId}",
};
const calendars = {
  list_calendars: "GET calendars",
  get_calendar: "GET calendars/{calendarId}",
  create_calendar: "POST calendars",
  update_calendar: "PATCH calendars/{calendarId}",
  delete_calendar: "DELETE calendars/{calendarId}",
  list_events: "GET events",
  calendar_view: "GET calendarView",
  list_calendar_events: "GET calendars/{calendarId}/events",
  get_calendar_view: "GET calendars/{calendarId}/calendarView",
  get_schedule: "POST calendar/getSchedule",
  get_event: "GET events/{eventId}",
  list_instances: "GET events/{eventId}/instances",
  create_event: "POST events",
  create_calendar_event: "POST calendars/{calendarId}/events",
  update_event: "PATCH events/{eventId}",
  delete_event: "DELETE events/{eventId}",
  cancel_event: "POST events/{eventId}/cancel",
  forward_event: "POST events/{eventId}/forward",
  accept_event: "POST events/{eventId}/accept",
  tentatively_accept_event: "POST events/{eventId}/tentativelyAccept",
  decline_event: "POST events/{eventId}/decline",
  dismiss_reminder: "POST events/{eventId}/dismissReminder",
  snooze_reminder: "POST events/{eventId}/snoozeReminder",
  list_attachments: "GET events/{eventId}/attachments",
  get_attachment: "GET events/{eventId}/attachments/{attachmentId}",
  add_attachment: "POST events/{eventId}/attachments",
  delete_attachment: "DELETE events/{eventId}/attachments/{attachmentId}",
};

export function outlookTools(
  id: "outlook-calendar" | "outlook-email",
  token: Redacted.Redacted<string>,
) {
  const operations = Object.entries(id === "outlook-email" ? mail : calendars).map(
    ([name, route]) => {
      const [method, path] = route.split(" ") as [string, string];
      const ids = Array.from(path.matchAll(/\{(\w+)\}/g), (m) => m[1]!);
      const acceptsBody =
        method === "PATCH" ||
        (method === "POST" && !["send_draft", "dismiss_reminder"].includes(name));
      const requiresBody =
        acceptsBody && !["create_reply", "create_reply_all", "create_forward"].includes(name);
      const readOnly = method === "GET" || name === "get_schedule";
      const tool: Tool = {
        name,
        description: "Microsoft Graph v1.0 " + method + " /me/" + path,
        annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly },
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: [...ids, ...(requiresBody ? ["body"] : [])],
          properties: {
            ...Object.fromEntries(ids.map((key) => [key, { type: "string" }])),
            query: {
              type: "object",
              description:
                "Graph query parameters, e.g. $select, $top, $filter or startDateTime and endDateTime for calendar views.",
              additionalProperties: { type: "string" },
            },
            ...(acceptsBody
              ? {
                  body: {
                    type: "object",
                    description: "Microsoft Graph request body for this action.",
                  },
                }
              : {}),
          },
        },
      };
      return { tool, method, path, acceptsBody, requiresBody };
    },
  );
  const call = Effect.fn("SharedPlugins.callOutlook")(function* (
    name: string,
    args: Record<string, unknown>,
  ) {
    const op = operations.find((x) => x.tool.name === name);
    if (!op) return yield* pluginError("tool-unavailable");
    const { method, path, acceptsBody, requiresBody, tool } = op;
    if (Object.keys(args).some((k) => !Object.hasOwn(tool.inputSchema.properties!, k)))
      return yield* pluginError("invalid-query");
    const url = yield* Effect.try({
      try: () =>
        new URL(
          "https://graph.microsoft.com/v1.0/me/" +
            path.replace(/\{(\w+)\}/g, (_match, key: string) => {
              const item = args[key];
              if (typeof item !== "string" || !/^[a-zA-Z0-9_+=-]+$/.test(item))
                throw pluginError("invalid-query");
              return encodeURIComponent(item);
            }),
        ),
      catch: () => pluginError("invalid-query"),
    });
    if (args.query !== undefined) {
      if (!isRecord(args.query)) return yield* pluginError("invalid-query");
      for (const [key, v] of Object.entries(args.query)) {
        if (typeof v !== "string") return yield* pluginError("invalid-query");
        url.searchParams.set(key, v);
      }
    }
    const body = isRecord(args.body) ? args.body : undefined;
    if ((requiresBody && !body) || (args.body !== undefined && (!body || !acceptsBody)))
      return yield* pluginError("invalid-query");
    const value = yield* graphRequest(token, url, method, body);
    return { content: [{ type: "text", text: value }] };
  });
  return { tools: operations.map((x) => x.tool), call };
}
