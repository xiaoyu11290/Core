// @effect-diagnostics nodeBuiltinImport:off -- project references use slash-separated paths on every host.
import * as NodePath from "node:path";
import type { CoreImpactEdge, CoreImpactFinding } from "@t3tools/contracts";
import { digestText, encodeInsight } from "./CoreInsightScope.ts";

type Hint = { value: string; line: number; reason: CoreImpactEdge["reason"] };
export type FileIndex = { hash: string; refs: Hint[]; interactions: string[]; limited: boolean };
const path = NodePath.posix;
const script = /\.(?:[mc]?[jt]sx?|vue|svelte|py|swift|rs|java|go|rb|cpp|c|h|kt)$/iu;
const actions = [
  [
    "drag",
    /\b(?:onDrag(?:Start|Over|End|Leave|Enter)?|onDrop|dragover|dragstart|draggable|useSortable|useDraggable|useDrop|useDroppable|handleDrop)\b/iu,
  ],
  ["resize", /\b(?:setPointerCapture|onPointerMove|onPointerDown|onResize|useResizeDrag)\b/iu],
  ["paste", /\b(?:onPaste|clipboardData|readClipboard|ClipboardEvent)\b/iu],
  ["keyboard", /\b(?:onKeyDown|onKeyUp|KeyboardEvent|keybindings?)\b/iu],
] as const;

export function indexText(name: string, hash: string, contents: string): FileIndex {
  const refs: Hint[] = [];
  let line = 0;
  for (const text of contents.split(/\r?\n/u, 24001)) {
    if (++line > 24000 || refs.length >= 768) break;
    const capture = (re: RegExp, reason: Hint["reason"]) => {
      for (const match of text.matchAll(re)) {
        if (refs.length >= 768) return;
        const value = match[1]?.trim();
        if (value && !/^[a-z]+:|^\/\/|^#/iu.test(value)) refs.push({ value, line, reason });
      }
    };
    capture(
      /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\(\s*)["']([^"'\\]{1,500})["']/gu,
      "import",
    );
    capture(
      /(?:\]\(\s*<?|\\(?:input|include|includegraphics|bibliography)(?:\[[^\]]*\])?\{)([^)>}\n]{1,600})/gu,
      "reference",
    );
    capture(
      /(?:\b(?:src|href|data-source|poster|target)\s*=\s*["']|url\(\s*["']?)([^"'()\s>]{1,500})/giu,
      "asset",
    );
    capture(/["'`]([^"'`<>\n]{1,420}\.[a-z0-9]{1,10})["'`]/giu, "reference");
    capture(
      /(?:^|[\s(（：,，])([\p{L}\p{N}._/-]{1,360}\.(?:xlsx?|csv|jsonl?|pdf|png|svg|md|docx|pptx|tex|bib|tsv|webp|jpe?g|html?|py))(?=$|[\s)），,。])/giu,
      "reference",
    );
    if (name.endsWith(".py")) {
      const python = /^\s*(?:from|import)\s+([\w.]+)/u.exec(text)?.[1];
      if (python)
        refs.push({
          line,
          value: python.replace(/^\./u, "").replaceAll(".", "/") + ".py",
          reason: "import",
        });
    }
  }
  return {
    hash,
    refs,
    limited: line > 24000 || refs.length >= 768,
    interactions: script.test(name)
      ? actions.filter(([, re]) => re.test(contents)).map(([k]) => k)
      : [],
  };
}

const normalizedKey = (s: string) => s.normalize("NFC").toLowerCase();
const testName = /(?:^|\/)(?:__tests__\/|tests?\/|test_)|[.-](?:test|spec|e2e|stories)\./iu;
const baseName = (s: string) =>
  normalizedKey(
    path
      .basename(s)
      .replace(/\.[^.]+$/u, "")
      .replace(/^(?:test_|spec_)/iu, "")
      .replace(
        /\.(?:browser|test|spec|logic|integration|e2e|stories|ios|android|mobile|web|native)(?:\.[^.]+)*$/iu,
        "",
      ),
  );
export function impactGraph(
  known: ReadonlySet<string>,
  files: ReadonlyMap<string, FileIndex>,
  fixed: readonly CoreImpactEdge[],
  seeds: string[],
) {
  const byName = new Map<string, string | null>();
  const addName = (key: string, file: string) => {
    key = normalizedKey(key);
    byName.set(key, byName.has(key) && byName.get(key) !== file ? null : file);
  };
  for (const file of known) {
    addName(file, file);
    addName(path.basename(file), file);
  }
  function resolve(target: string, raw: string) {
    let value = raw.trim().split(/[?#]/u)[0]!.replaceAll("\\", "/");
    try {
      value = decodeURIComponent(value);
    } catch {
      return;
    }
    if (!value || /^(?:[a-z]+:|\/\/)|[\x00-\x1f]/iu.test(value)) return;
    const rootRelative = /^(?:~\/|@\/|\/)/u.test(value);
    if (rootRelative) value = value.replace(/^(?:[~@]?\/)/u, "");
    const local = path.join(path.dirname(target), value);
    const options = rootRelative ? [value, "src/" + value] : [local, value];
    for (const candidate of options) {
      if (candidate.startsWith("../")) continue;
      const stem = candidate.replace(/\.js$/u, "");
      const names =
        path.extname(stem) && stem === candidate
          ? [candidate]
          : [
              candidate,
              ...[
                ".ts",
                ".tsx",
                ".js",
                ".jsx",
                ".vue",
                ".py",
                ".tex",
                ".bib",
                "/index.ts",
                "/index.tsx",
                "/index.js",
              ].map((ext) => stem + ext),
            ];
      for (const name of names) {
        const actual = known.has(name) ? name : byName.get(normalizedKey(name));
        if (actual) return actual;
      }
    }
    return;
  }
  const graph = new Map<string, Map<string, CoreImpactEdge>>();
  const weak = new Map<string, CoreImpactEdge[]>();
  let edges = 0,
    limited = false;
  const add = (edge: CoreImpactEdge) => {
    if (edge.source === edge.target) return;
    const targets = graph.get(edge.source) ?? new Map();
    if (targets.has(edge.target)) return;
    if (edges >= 12000) {
      limited = true;
      return;
    }
    targets.set(edge.target, edge);
    graph.set(edge.source, targets);
    edges++;
  };
  for (const e of fixed) add(e);
  for (const [target, file] of files) {
    if (file.limited) limited = true;
    for (const { value, line, reason } of file.refs) {
      const source = resolve(target, value);
      if (source && source !== target)
        add({ source, target, reason: testName.test(target) ? "test" : reason, line });
    }
  }
  const roots = new Set(seeds);
  const reached = new Map<string, CoreImpactEdge[]>();
  const queue = [...roots];
  for (let k = 0; k < queue.length; k++) {
    const source = queue[k]!;
    const chain = reached.get(source) ?? [];
    for (const edge of graph.get(source)?.values() ?? []) {
      if (roots.has(edge.target) || reached.has(edge.target)) continue;
      if (chain.length >= 12 || reached.size >= 300) {
        limited = true;
        continue;
      }
      reached.set(edge.target, [...chain, edge]);
      queue.push(edge.target);
    }
  }
  // Similar components are inspection hints only. They cannot confer a transitive file dependency.
  for (const source of queue.slice(0, 100)) {
    if (!script.test(source)) continue;
    const base = baseName(source);
    const signals = files.get(source)?.interactions ?? [];
    for (const [target, file] of files) {
      if (roots.has(target) || reached.has(target) || weak.has(target) || !script.test(target))
        continue;
      const same =
        base.length >= 3 &&
        !/^(?:index|main|app|utils|types|config)$/u.test(base) &&
        base === baseName(target);
      const shared = signals.find((key) => file.interactions.includes(key));
      if (!same && !shared) continue;
      if (weak.size >= 80) {
        limited = true;
        break;
      }
      const reason = same ? (testName.test(target) ? "test" : "sameName") : "interaction";
      weak.set(target, [
        ...(reached.get(source) ?? []),
        { source, target, reason, ...(!same && shared ? { note: shared } : {}) },
      ]);
    }
  }
  const data = (name: string) => [name, files.get(name)?.hash ?? null];
  const checkedContext = digestText(encodeInsight(seeds.toSorted().map(data)));
  const result: CoreImpactFinding[] = [];
  for (const [target, chain] of [...reached, ...weak]) {
    const fingerprint = digestText(
      encodeInsight([checkedContext, chain, chain.map((e) => data(e.target))]),
    );
    result.push({
      path: target,
      chain,
      fingerprint,
      present: files.has(target),
      review: null,
      tasks: [],
    });
  }
  return { results: result, limited };
}
