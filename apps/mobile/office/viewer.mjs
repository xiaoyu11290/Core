import { boundedZip } from "@t3tools/client-runtime/zip/bounded-zip";

const content = document.querySelector("main");
const controls = document.querySelector("nav");
// oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native accepts a single message string.
const send = (event) => window.ReactNativeWebView.postMessage(event);

function fail() {
  controls.hidden = true;
  content.textContent = "无法在这里预览这个文件。请用其他应用打开。";
  send("failed");
}

function decode(base64) {
  const bytes = atob(base64);
  const buffer = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i);
  return buffer;
}

// Only accept one file from the native viewer. Its authenticated URL never enters the page.
let buffer,
  received = 0,
  finished = false;
window.receiveOffice = (format, size, chunk) => {
  if (finished) return;
  try {
    buffer ??= new Uint8Array(size);
    const data = decode(chunk);
    buffer.set(data, received);
    received += data.length;
    if (received < size) return send("next");
    finished = true;
    const bytes = buffer;
    buffer = undefined;
    content.textContent = "正在排版…";
    void preview(format, bytes).catch(fail);
  } catch {
    finished = true;
    fail();
  }
};
send("ready");

async function preview(format, bytes) {
  const files = await boundedZip(bytes.buffer, 16 * 1024 * 1024, {
    xmlLimit: 6 * 1024 * 1024,
    markupLimit: 360000,
  });
  content.replaceChildren();
  if (format === "pptx") {
    files.clear();
    await presentation(bytes);
  } else if (format === "docx") {
    word(files);
  } else {
    spreadsheet(files);
  }
  send("done");
}

async function presentation(bytes) {
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "./slides.js";
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
  await window.showSlides(bytes, fail);
}

function xml(files, path) {
  const file = files.get(path);
  if (!file) throw new Error("Missing part");
  const text = new TextDecoder().decode(file.bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("Unexpected document declaration");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("Invalid XML");
  return doc;
}

const all = (node, tag) => Array.from(node.getElementsByTagNameNS("*", tag));
const text = (node) =>
  all(node, "t")
    .map((x) => x.textContent)
    .join("");
const attribute = (node, name) =>
  node.getAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    name,
  ) ?? node.getAttribute("r:" + name);
function append(parent, tag, value) {
  const item = document.createElement(tag);
  item.textContent = value ?? "";
  parent.append(item);
  return item;
}
function relations(files, path) {
  const links = new Map();
  if (files.has(path)) {
    for (const rel of all(xml(files, path), "Relationship")) {
      if (rel.getAttribute("TargetMode") !== "External")
        links.set(rel.getAttribute("Id"), rel.getAttribute("Target"));
    }
  }
  return links;
}

function word(files) {
  const body = all(xml(files, "word/document.xml"), "body")[0];
  const links = relations(files, "word/_rels/document.xml.rels");
  const article = append(content, "article");
  append(article, "small", "阅读模式 · 正文、图片和表格");
  let count = 0;
  for (const part of body.children) {
    if (++count > 2000) {
      append(article, "small", "仅预览前 2,000 个段落与表格。");
      break;
    }
    if (part.localName === "p") {
      const style = all(part, "pStyle")[0]?.getAttribute("w:val") ?? "";
      append(article, /^(heading|title|标题)/i.test(style) ? "h2" : "p", text(part));
      for (const blip of all(part, "blip")) {
        const path = links.get(attribute(blip, "embed"));
        if (!path || !/^media\/[\w.-]+\.(png|jpe?g|gif|webp)$/i.test(path)) continue;
        const image = files.get("word/" + path);
        if (!image) continue;
        const img = append(article, "img");
        img.loading = "lazy";
        img.src = URL.createObjectURL(new Blob([image.bytes]));
      }
    } else if (part.localName === "tbl") {
      const table = append(append(article, "section"), "table");
      for (const row of all(part, "tr").slice(0, 200)) {
        const tr = append(table, "tr");
        for (const cell of all(row, "tc").slice(0, 50)) append(tr, "td", text(cell));
      }
    }
  }
}

function spreadsheet(files) {
  const book = xml(files, "xl/workbook.xml");
  const links = relations(files, "xl/_rels/workbook.xml.rels");
  const strings = files.has("xl/sharedStrings.xml")
    ? all(xml(files, "xl/sharedStrings.xml"), "si").map(text)
    : [];
  const sheets = all(book, "sheet").filter(
    (s) => !["hidden", "veryHidden"].includes(s.getAttribute("state")),
  );
  append(
    content,
    "small",
    "数值预览 · 前 10 张工作表，每张显示前 200 行和 50 列。公式使用保存的结果。",
  );
  let rendered = 0;
  for (const sheet of sheets.slice(0, 10)) {
    const target = links.get(attribute(sheet, "id"));
    if (!target) continue;
    const path = target.startsWith("/") ? target.slice(1) : "xl/" + target;
    if (!files.has(path)) continue;
    const doc = xml(files, path);
    append(content, "h2", sheet.getAttribute("name"));
    const table = append(append(content, "section"), "table");
    for (const row of all(doc, "row").slice(0, 200)) {
      const tr = append(table, "tr");
      append(tr, "th", row.getAttribute("r"));
      let col = 0;
      for (const cell of row.children) {
        if (cell.localName !== "c") continue;
        const letters = cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
        const n = letters
          ? Array.from(letters).reduce((v, c) => v * 26 + c.charCodeAt(0) - 64, 0)
          : col + 1;
        if (n > 50 || col >= 50) break;
        while (col < n - 1) {
          append(tr, "td");
          col++;
        }
        const t = cell.getAttribute("t");
        const v = all(cell, "v")[0]?.textContent ?? "";
        append(
          tr,
          "td",
          t === "s"
            ? strings[Number(v)]
            : t === "inlineStr"
              ? text(cell)
              : t === "b"
                ? v === "1"
                  ? "是"
                  : "否"
                : v,
        );
        col++;
      }
    }
    rendered++;
  }
  if (!rendered) throw new Error("Missing worksheets");
}
