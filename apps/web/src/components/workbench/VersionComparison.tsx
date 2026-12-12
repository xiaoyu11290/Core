import {
  CORE_VERSION_MERGE_BYTES,
  type CoreVersionFile,
  type CoreVersionRecord,
} from "@t3tools/contracts";
import DOMPurify from "dompurify";
import { ChevronLeftIcon, ChevronRightIcon, Columns3Icon, ListFilterIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent, useState } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { OfficeFilePreview } from "../files/OfficeFilePreview";
import {
  officeBytesBase64,
  prepareOfficeTextEdit,
  type OfficeTextTarget,
  type OfficeTextUnit,
} from "../files/office/officeTextEdit";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import type { WorkbenchProps } from "./workbenchTypes";
import { fieldClass, QueryNotice, sectionTitle, sizeText } from "./WorkbenchUi";
import {
  adoptLines,
  lineChanges,
  loadPreview,
  splitLines,
  type Preview,
  type VersionSource,
} from "./versionCompare.logic";

const PDF = lazy(() => import("../files/PdfViewer"));
type Input = {
  wb: WorkbenchProps;
  versions: readonly CoreVersionRecord[];
  file: CoreVersionFile;
  version: CoreVersionRecord;
  disabled: boolean;
  merge: (b64: string, reason: string) => Promise<void>;
};
function archived(v: CoreVersionRecord): VersionSource {
  return { label: `v${v.number}`, path: v.path, hash: v.hash, versionId: v.id };
}
const identify = (source: VersionSource) => source.versionId ?? "working";
export function VersionComparison(props: Input) {
  const { file, version, versions } = props;
  const zh = useI18n().locale === "zh-CN";
  const [compare, change] = useState("");
  const [third, add] = useState("");
  const [request, retry] = useState(0);
  const live = file.currentHash
    ? { label: zh ? "当前文件" : "Working file", path: file.path, hash: file.currentHash }
    : undefined;
  const alternatives = [
    ...(live ? [live] : []),
    ...versions.filter((v) => v.id !== version.id).map(archived),
  ];
  const peer =
    alternatives.find((v) => identify(v) === compare) ??
    alternatives.find((v) => v.hash !== version.hash) ??
    alternatives[0];
  const more = alternatives.filter((v) => v !== peer);
  const extra = more.find((v) => identify(v) === third);
  const sources = [archived(version), ...(peer ? [peer] : []), ...(extra ? [extra] : [])];
  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className={sectionTitle}>
          {zh ? "版本对比" : "Compare versions"} · v{version.number}
        </h3>
        {peer && (
          <>
            <span className="text-xs text-muted-foreground">{zh ? "与" : "vs"}</span>
            <select
              value={identify(peer)}
              aria-label={zh ? "对照版本" : "Compare against"}
              onChange={(e) => {
                change(e.target.value);
                add("");
              }}
              className={fieldClass}
            >
              {alternatives.map((v) => (
                <option key={identify(v)} value={identify(v)}>
                  {v.label}
                </option>
              ))}
            </select>
          </>
        )}
        {more.length > 0 && (
          <label className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <Columns3Icon className="size-4" />
            <select
              aria-label={zh ? "第三个版本" : "Third version"}
              className={fieldClass}
              value={extra ? identify(extra) : ""}
              onChange={(e) => add(e.target.value)}
            >
              <option value="">{zh ? "添加第三版" : "Add third version"}</option>
              {more.map((v) => (
                <option key={identify(v)} value={identify(v)}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <Loaded
        key={JSON.stringify([sources, request])}
        sources={sources}
        input={props}
        retry={() => retry(request + 1)}
      />
    </div>
  );
}

function Loaded({
  sources,
  input,
  retry,
}: {
  sources: VersionSource[];
  input: Input;
  retry: () => void;
}) {
  const { wb, disabled, merge } = input;
  const zh = useI18n().locale === "zh-CN";
  const fetchPage = useAtomCommand(serverEnvironment.fetchVersionPage, { reportFailure: false });
  const [loaded, setLoaded] = useState<Preview[] | null>(null);
  const [error, setError] = useState("");
  const load = useEffectEvent(async (signal: AbortSignal) => {
    const byHash = new Map<string, Preview>();
    const ready: Preview[] = [];
    for (const source of sources) {
      const previous = byHash.get(source.hash);
      if (previous) {
        ready.push({ ...previous, source });
        continue;
      }
      const preview = await loadPreview(
        source,
        async (offset) => {
          const result = await fetchPage({
            environmentId: wb.environmentId,
            input: {
              projectId: wb.project.id,
              rootThreadId: wb.rootThreadId,
              kind: "read",
              expectedHash: source.hash,
              offset,
              ...(source.versionId ? { versionId: source.versionId } : { path: source.path }),
            },
          });
          if (result._tag !== "Success" || result.value.kind !== "read") throw new Error("stale");
          return result.value;
        },
        signal,
      );
      signal.throwIfAborted();
      ready.push(preview);
      byHash.set(source.hash, preview);
    }
    setLoaded(ready);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read immutable pages for these version keys and cancel outstanding reads on navigation.
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve()
      .then(() => load(controller.signal))
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "read");
      });
    return () => controller.abort();
  }, []);
  if (error)
    return (
      <div className="space-y-2 rounded-lg border border-border p-3 text-sm text-muted-foreground">
        <p>
          {error === "large"
            ? zh
              ? "单份在线对比限 16 MiB。仍可从版本库恢复或另存副本。"
              : "Comparison is limited to 16 MiB per file. You can restore or copy larger versions."
            : zh
              ? "读取未完成或文件已经变化。请先刷新版本记录。"
              : "File changed or unavailable. Refresh the version history."}
        </p>
        {error !== "large" && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              retry();
            }}
          >
            {zh ? "重试" : "Retry"}
          </Button>
        )}
      </div>
    );
  if (!loaded) return <QueryNotice error={null} pending />;
  const a = loaded[0]!,
    b = loaded[1];
  const identical = b && a.source.hash === b.source.hash;
  const previews = loaded.filter(
    (v, i) => loaded.findIndex((other) => other.source.hash === v.source.hash) === i,
  );
  const current = b && !b.source.versionId;
  const text = b && a.text !== undefined && b.text !== undefined;
  const office = b && (a.kind === "docx" || a.kind === "pptx") && a.units && b.units;
  return (
    <div className="min-w-0 space-y-4">
      {identical && (
        <p className="text-xs text-muted-foreground">
          {zh ? "前两份文件的内容完全相同。" : "The first two versions are identical."}
        </p>
      )}
      <div
        className={`grid min-w-0 grid-cols-1 gap-3 ${previews.length > 2 ? "lg:grid-cols-3" : previews.length === 2 ? "md:grid-cols-2" : ""}`}
      >
        {previews.map((file) => (
          <PreviewPane key={identify(file.source)} file={file} />
        ))}
      </div>
      {a.kind === "html" && (
        <p className="text-xs text-muted-foreground">
          {zh
            ? "网页按静态内容渲染，屏蔽脚本和外部资源。动态内容可以在下方对比源文件。"
            : "Static preview with scripts and external resources blocked. Compare dynamic content in the source."}
        </p>
      )}
      {b && !identical && (text || office) && (
        <>
          <p className="text-xs text-muted-foreground">
            {a.source.label} → {b.source.label} ·{" "}
            {current
              ? zh
                ? "可将选中的旧内容写入当前文件，写入前会保存当前版本。"
                : "Apply selected changes to the working file after saving a backup."
              : zh
                ? "将对照版本切换为「当前文件」后可以局部采用。"
                : "Compare against the working file to apply selected changes."}
          </p>
          {office ? (
            <OfficeChanges
              left={a}
              right={b}
              disabled={disabled}
              merge={current ? merge : undefined}
            />
          ) : (
            text && (
              <TextChanges
                left={a}
                right={b}
                disabled={disabled}
                merge={current ? merge : undefined}
              />
            )
          )}
        </>
      )}
    </div>
  );
}

function offlinePage(html: string) {
  const safe = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    USE_PROFILES: { html: true, svg: true },
    FORBID_TAGS: [
      "meta",
      "link",
      "base",
      "object",
      "embed",
      "iframe",
      "form",
      "script",
      "video",
      "audio",
      "animate",
      "set",
    ],
    FORBID_ATTR: [
      "srcset",
      "action",
      "formaction",
      "href",
      "xlink:href",
      "ping",
      "target",
      "autofocus",
    ],
  });
  return (
    "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'\">" +
    safe
  );
}
function PreviewPane({ file }: { file: Preview }) {
  const zh = useI18n().locale === "zh-CN";
  const [url, setUrl] = useState("");
  const [source, setSource] = useState(false);
  const { data, kind, text } = file;
  const pdf = file.source.path.toLowerCase().endsWith(".pdf");
  const page = kind === "html" && text ? offlinePage(text) : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release temporary blob URLs when the comparison or file changes.
  useEffect(() => {
    if (kind === "text" || kind === "html") return;
    const src = URL.createObjectURL(
      new Blob([data], { type: pdf ? "application/pdf" : "application/octet-stream" }),
    );
    // oxlint-disable-next-line react/set-state-in-effect -- this URL is owned by the current effect.
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [data, kind, pdf]);
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-border">
      <div className="flex min-h-10 flex-wrap items-center gap-2 border-b border-border bg-muted/35 px-3 py-1.5 text-xs">
        <strong>{file.source.label}</strong>
        <code className="text-muted-foreground">{file.source.hash.slice(0, 8)}</code>
        <span className="ml-auto text-muted-foreground">{sizeText(data.byteLength)}</span>
        {kind === "html" && (
          <Button size="xs" variant="ghost" onClick={() => setSource(!source)}>
            {source ? (zh ? "预览" : "Preview") : zh ? "源码" : "Source"}
          </Button>
        )}
      </div>
      <div
        className={`flex min-h-0 flex-col overflow-auto scrollbar-gutter-both ${kind === "text" || source ? "min-h-24 max-h-[42dvh]" : "h-[clamp(15rem,42dvh,32rem)]"}`}
      >
        {kind === "html" && !source ? (
          <iframe
            title={file.source.label}
            className="h-full w-full bg-white"
            srcDoc={page}
            sandbox=""
            referrerPolicy="no-referrer"
          />
        ) : text !== undefined ? (
          <pre className="p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
            {text.slice(0, 120000)}
            {text.length > 120000
              ? zh
                ? "\n… 仅预览前 12 万字符"
                : "\n… First 120,000 characters"
              : ""}
          </pre>
        ) : url && kind === "image" ? (
          <img className="h-full w-full object-contain" alt={file.source.label} src={url} />
        ) : url && pdf ? (
          <Suspense fallback={null}>
            <PDF src={url} title={file.source.label} />
          </Suspense>
        ) : url && (kind === "docx" || kind === "pptx" || kind === "xlsx") ? (
          <OfficeFilePreview
            kind={kind}
            name={file.source.path}
            sizeBytes={data.byteLength}
            src={url}
          />
        ) : (
          <div className="m-auto px-3 text-sm text-muted-foreground">
            {zh ? "此格式请另存副本查看。" : "Make a copy to inspect this format."}
          </div>
        )}
      </div>
    </div>
  );
}
type Pair = { left: Preview; right: Preview; disabled: boolean; merge: Input["merge"] | undefined };
function TextChanges({ left, right, disabled, merge }: Pair) {
  const zh = useI18n().locale === "zh-CN";
  const [count, more] = useState(16);
  const [picked, pick] = useState<ReadonlySet<number>>(new Set());
  const [confirm, request] = useState(false);
  const { a, b, groups } = (() => {
    const a = splitLines(left.text!),
      b = splitLines(right.text!);
    return { a, b, groups: lineChanges(a, b) };
  })();
  if (!groups.length)
    return (
      <p className="text-sm text-muted-foreground">
        {zh
          ? "可见文字相同，文件编码或标记不同。"
          : "Visible text matches. Encoding or metadata differs."}
      </p>
    );
  const apply = async () => {
    if (!merge || !picked.size) return;
    const buffer = new TextEncoder().encode(adoptLines(a, b, groups, picked));
    if (buffer.byteLength > CORE_VERSION_MERGE_BYTES) return;
    await merge(
      officeBytesBase64(buffer.buffer),
      zh
        ? `从 ${left.source.label} 采用 ${picked.size} 处文字修改`
        : `Applied ${picked.size} edits from ${left.source.label}`,
    );
  };
  const supported =
    /\.(?:txt|md|mdx|tex|bib|html?|csv|tsv|ya?ml|jsonl?|toml|xml|svg|css|[jt]sx?|py|rs|swift|cpp|[ch]|go|java|kt|vue|sql|log|ini)$/iu.test(
      left.source.path,
    );
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className={sectionTitle}>
          {zh
            ? `文字变化 · ${groups.length} 处`
            : groups.length === 1
              ? "1 text change"
              : `${groups.length} text changes`}
        </h4>
        {merge && supported && (
          <div className="flex gap-2">
            {confirm && (
              <Button size="xs" variant="ghost" onClick={() => request(false)}>
                {zh ? "取消" : "Cancel"}
              </Button>
            )}
            <Button
              size="sm"
              disabled={disabled || !picked.size}
              onClick={() => (confirm ? void apply() : request(true))}
            >
              {confirm
                ? zh
                  ? "确认写入当前文件"
                  : "Confirm changes"
                : zh
                  ? `采用选中的 ${picked.size} 处`
                  : picked.size === 1
                    ? "Apply 1 edit"
                    : `Apply ${picked.size} edits`}
            </Button>
          </div>
        )}
      </div>
      {groups.slice(0, count).map((g, i) => {
        const prior = a.slice(g.oldStart, g.oldEnd).join(""),
          now = b.slice(g.currentStart, g.currentEnd).join("");
        return (
          <label
            key={g.oldStart + "-" + g.currentStart}
            className="block overflow-hidden rounded-lg border border-border"
          >
            <span className="flex items-center gap-2 bg-muted/40 px-3 py-2 text-xs">
              {merge && supported && (
                <input
                  type="checkbox"
                  checked={picked.has(i)}
                  disabled={disabled || prior.length > 80000 || now.length > 80000}
                  onChange={() => {
                    request(false);
                    const next = new Set(picked);
                    if (next.has(i)) next.delete(i);
                    else next.add(i);
                    pick(next);
                  }}
                />
              )}
              {zh
                ? `第 ${g.oldStart + 1} 行 → 第 ${g.currentStart + 1} 行`
                : `Line ${g.oldStart + 1} → line ${g.currentStart + 1}`}
              {(prior.length > 80000 || now.length > 80000) &&
                (zh ? " · 内容较长，仅显示开头" : " · Truncated")}
            </span>
            <div className="grid grid-cols-1 divide-y divide-border/50 md:grid-cols-2 md:divide-x md:divide-y-0">
              <pre className="max-h-64 overflow-auto bg-primary/5 p-3 text-xs leading-5 whitespace-pre-wrap wrap-anywhere">
                {prior.slice(0, 80000) || (zh ? "（此处为空）" : "(empty)")}
              </pre>
              <pre className="max-h-64 overflow-auto bg-muted/20 p-3 text-xs leading-5 whitespace-pre-wrap wrap-anywhere">
                {now.slice(0, 80000) || (zh ? "（此处为空）" : "(empty)")}
              </pre>
            </div>
          </label>
        );
      })}
      {groups.length > count && (
        <Button size="xs" variant="outline" onClick={() => more(count + 16)}>
          {zh ? "显示更多" : "More changes"}
        </Button>
      )}
    </section>
  );
}
function OfficeChanges({ left, right, disabled, merge }: Pair) {
  const zh = useI18n().locale === "zh-CN";
  const ppt = left.kind === "pptx";
  const a = left.units!,
    b = right.units!;
  const [all, showAll] = useState(false);
  const [position, move] = useState(0);
  const [copy, setCopy] = useState<{ target: OfficeTextTarget; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const pairs = (() => {
    const rows: { old?: number; now?: number; changed: boolean }[] = [];
    if (ppt) {
      for (let i = 0; i < Math.max(a.length, b.length); i++)
        rows.push({
          ...(a[i] ? { old: i } : {}),
          ...(b[i] ? { now: i } : {}),
          changed: a[i]?.signature !== b[i]?.signature,
        });
      return rows;
    }
    const groups = lineChanges(
      a.map((v) => v.text),
      b.map((v) => v.text),
    );
    let x = 0,
      y = 0;
    for (const g of groups) {
      while (x < g.oldStart && y < g.currentStart)
        rows.push({ old: x++, now: y++, changed: false });
      while (x < g.oldEnd || y < g.currentEnd)
        rows.push({
          ...(x < g.oldEnd ? { old: x++ } : {}),
          ...(y < g.currentEnd ? { now: y++ } : {}),
          changed: true,
        });
    }
    while (x < a.length && y < b.length) rows.push({ old: x++, now: y++, changed: false });
    return rows;
  })();
  const changed = pairs.filter((v) => v.changed);
  const rows = all ? pairs : changed;
  const row = rows[position];
  const before = row?.old !== undefined ? a[row.old] : undefined,
    after = row?.now !== undefined ? b[row.now] : undefined;
  const unit = zh ? (ppt ? "页" : "段") : ppt ? "Slide" : "Paragraph";
  const go = (n: number) => {
    move(n);
    setCopy(null);
  };
  const adopt = async () => {
    if (!merge || !copy || pending) return;
    setPending(true);
    try {
      const { bytes } = await prepareOfficeTextEdit(right.data, copy.target, copy.text);
      await merge(
        officeBytesBase64(bytes),
        zh
          ? `从 ${left.source.label} 采用第 ${(row?.old ?? 0) + 1} ${unit}文字`
          : `Adopted text from ${left.source.label}`,
      );
    } catch {
      toastManager.add({
        type: "error",
        title: zh
          ? "无法唯一定位这段文字。请使用完整版本或另存副本。"
          : "The text is ambiguous or protected. Use a copy or restore the full version.",
      });
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className={sectionTitle}>
          {zh ? (ppt ? "逐页对比" : "逐段对比") : ppt ? "Slides" : "Paragraphs"} · {changed.length}{" "}
          {zh ? "处变化" : changed.length === 1 ? "change" : "changes"}
        </h4>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            showAll(!all);
            go(0);
          }}
        >
          <ListFilterIcon />
          {all ? (zh ? "仅看变化" : "Changes only") : zh ? "查看全部" : "Show all"}
        </Button>
        {row && (
          <div className="ml-auto flex items-center gap-1">
            <Button
              size="icon-xs"
              aria-label={zh ? "上一处" : "Previous"}
              variant="ghost"
              disabled={position <= 0}
              onClick={() => go(position - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="text-xs tabular-nums">
              {position + 1} / {rows.length}
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={zh ? "下一处" : "Next"}
              disabled={position + 1 >= rows.length}
              onClick={() => go(position + 1)}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        )}
      </div>
      {row && (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {([before, after] as (OfficeTextUnit | undefined)[]).map((part, i) => (
            <div
              key={i ? right.source.label : left.source.label}
              className="min-w-0 space-y-2 rounded-lg bg-muted/45 p-3 text-sm"
            >
              <strong className="text-xs">
                {i ? right.source.label : left.source.label} ·{" "}
                {part ? `${unit} ${(i ? row.now! : row.old!) + 1}` : "–"}
              </strong>
              {part?.blocks
                .filter((block) => block.text)
                .map((block) => (
                  <p key={block.id} className="whitespace-pre-wrap wrap-anywhere">
                    {block.text}
                  </p>
                ))}
              {!part?.text && (
                <p className="text-xs text-muted-foreground">
                  {zh ? "没有可对照的正文" : "No body text"}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
      {merge && before && after && row?.changed && (
        <div className="flex flex-wrap gap-1">
          {after.blocks.map((block, index) => {
            const old = before.blocks[index];
            if (
              !block.target ||
              !old?.text ||
              old.text === block.text ||
              block.text.length > 16000 ||
              old.text.length > 16000
            )
              return null;
            if (
              ppt &&
              block.target.kind === "pptx" &&
              old.target?.kind === "pptx" &&
              old.target.shapeId !== block.target.shapeId
            )
              return null;
            const target = block.target;
            return (
              <Button
                key={block.id}
                size="xs"
                variant="outline"
                disabled={pending || disabled}
                onClick={() => setCopy({ target, text: old.text })}
              >
                {zh ? `采用左侧文字 ${index + 1}` : `Use text ${index + 1}`}
              </Button>
            );
          })}
        </div>
      )}
      {copy && (
        <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <p className="whitespace-pre-wrap wrap-anywhere">
            {copy.target.text} → <strong>{copy.text}</strong>
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={disabled || pending} onClick={() => void adopt()}>
              {zh ? "确认写入当前文件" : "Apply to working file"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCopy(null)}>
              {zh ? "取消" : "Cancel"}
            </Button>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {zh
          ? "逐项对比正文。图片、布局和格式请结合上方渲染核对。仅能采用可唯一定位、结构和样式兼容的正文，单次一处。"
          : "Compare body text here and inspect graphics in the rendered documents. Unique, compatible text ranges can be applied one at a time."}
      </p>
    </section>
  );
}
