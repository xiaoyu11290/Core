import {
  SharedPluginError,
  type SharedPluginId,
  type SharedPluginResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

export const resultLimit = 5;
export const pluginError = (code: SharedPluginError["code"]) => new SharedPluginError({ code });

const hosts: Record<SharedPluginId, readonly string[]> = {
  github: ["github.com"],
  "12306": ["12306.cn"],
  weather: [],
  amap: ["amap.com", "gaode.com"],
  feishu: ["feishu.cn", "larksuite.com"],
  arxiv: ["arxiv.org"],
  openalex: ["openalex.org", "doi.org"],
  huggingface: ["huggingface.co"],
  notion: ["notion.so", "notion.site", "notion.com"],
  "google-drive": ["drive.google.com", "docs.google.com", "sheets.google.com", "slides.google.com"],
  gmail: ["mail.google.com"],
  "google-calendar": ["calendar.google.com", "www.google.com"],
  "outlook-email": [
    "outlook.office.com",
    "outlook.office365.com",
    "outlook.live.com",
    "outlook.cloud.microsoft",
  ],
  "outlook-calendar": [
    "outlook.office.com",
    "outlook.office365.com",
    "outlook.live.com",
    "outlook.cloud.microsoft",
  ],
  canva: ["canva.com"],
  "microsoft-learn": ["learn.microsoft.com"],
};

function safeLink(id: SharedPluginId, value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048 || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return;
  if (!hosts[id].some((host) => url.hostname === host || url.hostname.endsWith("." + host))) return;
  return url.href;
}

const text = (value: unknown, limit: number) =>
  typeof value === "string"
    ? value
        .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
        .trim()
        .slice(0, limit)
        .toWellFormed()
    : "";
const record = (value: unknown) => (Predicate.isObject(value) ? value : {});
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

function notionTitle(item: Record<string, unknown>) {
  if (typeof item.title === "string") return item.title;
  const title =
    item.title ??
    record(Object.values(record(item.properties)).find((v) => record(v).type === "title")).title;
  return list(title)
    .map((part) => text(record(part).plain_text, 240))
    .join("");
}

function fields(id: SharedPluginId, row: Record<string, unknown>) {
  switch (id) {
    case "12306":
      if (row.station) return { title: row.station, detail: undefined, url: undefined };
      return {
        title: row.车次,
        detail: [
          text(row.日期, 10),
          text(row.出发站, 30) +
            " " +
            text(row.出发时间, 12) +
            " → " +
            text(row.到达站, 30) +
            " " +
            text(row.到达时间, 12),
          ...Object.entries(record(row.余票)).map(
            ([k, v]) => text(k, 10) + " " + (typeof v === "number" ? String(v) : text(v, 12)),
          ),
        ]
          .filter(Boolean)
          .join(" · "),
        url: undefined,
      };
    case "weather": {
      return {
        title: row.城市,
        detail: [row.天气, row.温度, row.风, row.时区, row.日期]
          .map((value) => text(value, 80))
          .filter(Boolean)
          .join(" · "),
        url: undefined,
      };
    }
    case "amap":
      return {
        title: row.name,
        detail: [row.pname, row.cityname, row.district, row.address]
          .map((v) => text(v, 140))
          .filter(Boolean)
          .join(" "),
        url: row.url,
      };
    case "feishu": {
      const meta = record(row.result_meta);
      const title = text(row.title ?? row.title_highlighted ?? row.name, 320).replace(
        /<\/?(?:em|b|highlight)>/giu,
        "",
      );
      return { title, detail: row.doc_type ?? meta.doc_types, url: row.url ?? meta.url };
    }
    case "arxiv": {
      const link = text(row.id, 90);
      const authors = list(row.authors)
        .slice(0, 3)
        .map((v) => text(v, 55))
        .filter(Boolean);
      return {
        title: row.title,
        detail: [text(row.published, 10), authors.join(", "), link && "arXiv " + link]
          .filter(Boolean)
          .join(" · "),
        url:
          /^[a-z\d./-]+$/i.test(link) && !link.includes("..")
            ? "https://arxiv.org/abs/" + link
            : row.abstract_url,
      };
    }
    case "openalex":
      return {
        title: row.display_name,
        detail: [
          row.is_retracted === true && "Retracted",
          typeof row.publication_year === "number" && String(row.publication_year),
          text(row.doi, 200),
        ]
          .filter(Boolean)
          .join(" · "),
        url: row.id,
      };
    case "huggingface":
      return { title: row.model, detail: row.overview, url: row.url };
    case "github": {
      const name = text(row.full_name ?? row.repository_full_name, 200);
      return {
        title: name,
        detail: row.description ?? row.default_branch,
        url: row.html_url ?? "https://github.com/" + name,
      };
    }
    case "notion":
      return {
        title: notionTitle(row),
        detail: row.last_edited_time ?? row.timestamp ?? row.type,
        url: row.url,
      };
    case "gmail": {
      const headers = list(record(row.payload).headers).map(record);
      const header = (key: string) =>
        headers.find((h) => text(h.name, 20).toLowerCase() === key)?.value;
      const url =
        typeof row.id === "string" && /^[a-zA-Z0-9_-]+$/.test(row.id)
          ? "https://mail.google.com/mail/u/0/#all/" + encodeURIComponent(row.id)
          : undefined;
      return {
        title: row.subject || header("subject") || "(No subject)",
        detail: row.email_ts ?? header("date"),
        url: row.display_url ?? url,
      };
    }
    case "google-drive":
      return {
        title: row.name ?? row.title,
        detail: row.modifiedTime ?? row.modified_time,
        url: row.webViewLink ?? row.viewUrl ?? row.url ?? row.display_url,
      };
    case "outlook-email":
      return {
        title: row.subject || "(No subject)",
        detail: row.receivedDateTime,
        url: row.webLink ?? row.web_link,
      };
    case "google-calendar":
    case "outlook-calendar": {
      const start = record(row.start);
      return {
        title: row.summary ?? row.subject ?? row.title ?? "(Untitled event)",
        detail: [
          start.dateTime ?? start.date_time ?? start.date ?? row.start ?? row.start_time,
          start.timeZone,
        ]
          .filter((v) => typeof v === "string")
          .join(" "),
        url: row.htmlLink ?? row.html_link ?? row.webLink ?? row.web_link ?? row.display_url,
      };
    }
    case "canva":
      return {
        title: row.title ?? row.name,
        detail: undefined,
        url: record(row.urls).view_url ?? row.url,
      };
    case "microsoft-learn":
      return { title: row.title, detail: row.content, url: row.contentUrl };
  }
}

const collections: Record<SharedPluginId, readonly string[]> = {
  github: ["items", "repositories"],
  "12306": ["rows"],
  weather: ["rows"],
  amap: ["pois", "results", "items"],
  feishu: ["res_units", "docs_entities", "docs", "results", "items"],
  arxiv: ["papers"],
  openalex: ["results"],
  huggingface: ["rows"],
  notion: ["results"],
  gmail: ["emails"],
  "google-drive": ["files", "results"],
  "google-calendar": ["items", "events"],
  "outlook-email": ["value", "results"],
  "outlook-calendar": ["value", "results"],
  canva: ["items", "designs", "results"],
  "microsoft-learn": ["results"],
};

// Both transports can return full documents or private message bodies. Project only display fields.
export const pluginResults = Effect.fn("SharedPlugins.pluginResults")(function* (
  id: SharedPluginId,
  data: unknown,
) {
  const obj = record(data);
  const rows =
    id === "github" && (obj.full_name || obj.repository_full_name)
      ? [obj]
      : collections[id].map((key) => obj[key]).find(Array.isArray);
  if (!rows) return yield* pluginError("unavailable");
  const results: SharedPluginResult[] = [];
  for (const row of list(rows).slice(0, resultLimit)) {
    if (!Predicate.isObject(row)) continue;
    const raw = fields(id, row);
    const title = text(raw.title, 240);
    if (!title) continue;
    const detail = text(raw.detail, 320);
    const url = safeLink(id, raw.url);
    results.push({ title, ...(detail ? { detail } : {}), ...(url ? { url } : {}) });
  }
  if (rows.length > 0 && results.length === 0) return yield* pluginError("unavailable");
  return results;
});

export function isRepositoryName(query: string) {
  return /^[\w-]+\/[\w.-]+$/.test(query) && !query.endsWith("/.") && !query.endsWith("/..");
}

export const driveQuery = (query: string) =>
  "title contains '" + query.replace(/[\\']/g, "\\$&") + "'";
