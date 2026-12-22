import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  SHARED_PLUGIN_NAMES,
  type EnvironmentId,
  type SharedPluginEntry,
  type SharedPluginResult,
} from "@t3tools/contracts";
import { ExternalLinkIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { randomUUID } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { pluginFailure } from "./pluginCatalog";

function quoteResult(row: SharedPluginResult) {
  // Keep service data out of Core's skill, file, model and native plugin mention syntax.
  const literal = (s: string) =>
    s
      .replaceAll("@", "＠")
      .replaceAll("$", "＄")
      .replaceAll("[", "［")
      .replaceAll("]", "］")
      .replaceAll("\u0060", "ˋ");
  return [literal(row.title), row.detail && literal(row.detail), row.url]
    .filter(Boolean)
    .map((line) => "> " + line)
    .join("\n");
}

export function PluginSearch({
  environmentId,
  plugin,
  insert,
}: {
  environmentId: EnvironmentId;
  plugin: SharedPluginEntry;
  insert?: (text: string) => void;
}) {
  const zh = useI18n().locale === "zh-CN";
  const allowed = useAtomValue(serverEnvironment.searchSharedPlugin.permissionAtom(environmentId));
  const search = useAtomCommand(serverEnvironment.searchSharedPlugin, { reportFailure: false });
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<readonly (SharedPluginResult & { key: string })[]>();
  const [selected, setSelected] = useState<number[]>([]);
  const [error, setError] = useState<string>();
  const name = SHARED_PLUGIN_NAMES[plugin.id];
  const hint =
    plugin.id === "12306"
      ? zh
        ? "车站，或 出发地 目的地 YYYY-MM-DD"
        : "Station, or FROM TO YYYY-MM-DD"
      : plugin.id === "weather"
        ? zh
          ? "城市名，如北京"
          : "City, e.g. Beijing"
        : plugin.id === "huggingface"
          ? zh
            ? "模型 ID，如 openai/whisper-small"
            : "Model ID, e.g. openai/whisper-small"
          : plugin.id === "github"
            ? zh
              ? "关键词或 owner/repo"
              : "Keyword or owner/repo"
            : zh
              ? "搜索 " + name
              : "Search " + name;
  const run = async () => {
    if (!allowed || busy || !query.trim()) return;
    setBusy(true);
    setRows(undefined);
    setError(undefined);
    setSelected([]);
    const result = await search({
      environmentId,
      input: { id: plugin.id, revision: plugin.revision, query: query.trim() },
    });
    setBusy(false);
    if (result._tag === "Failure") setError(pluginFailure(squashAtomCommandFailure(result), zh));
    else setRows(result.value.map((row) => ({ ...row, key: randomUUID() })));
  };
  if (!allowed) return null;
  return (
    <div className="space-y-3">
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void run();
        }}
      >
        <div className="min-w-0 flex-1">
          <Input
            maxLength={250}
            value={query}
            aria-label={hint}
            placeholder={hint}
            autoComplete="off"
            disabled={busy}
            onChange={(event) => {
              setQuery(event.target.value);
              setRows(undefined);
              setError(undefined);
            }}
          />
        </div>
        <Button
          type="submit"
          variant={insert ? "default" : "outline"}
          disabled={busy || !query.trim()}
        >
          <SearchIcon />
          {busy
            ? zh
              ? "查询中…"
              : "Searching…"
            : error
              ? zh
                ? "重试"
                : "Retry"
              : zh
                ? "查询"
                : "Search"}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {rows?.length === 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {zh ? "已连接，未找到匹配项。" : "Connected. No results found."}
        </p>
      )}
      {rows && rows.length > 0 && (
        <>
          <ul className="divide-y divide-border/65">
            {rows.map((row, index) => (
              <li key={row.key} className="flex items-center gap-3 py-2">
                <label className="flex min-w-0 flex-1 items-center gap-3 text-sm has-[[role=checkbox]]:cursor-pointer">
                  {insert && (
                    <Checkbox
                      aria-label={row.title}
                      checked={selected.includes(index)}
                      onCheckedChange={(checked) =>
                        setSelected((old) =>
                          checked ? [...old, index] : old.filter((i) => i !== index),
                        )
                      }
                    />
                  )}
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="block font-medium">{row.title}</span>
                    {row.detail && (
                      <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                        {row.detail}
                      </span>
                    )}
                  </span>
                </label>
                {row.url && (
                  <a
                    className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                    href={row.url}
                    rel="noopener noreferrer"
                    target="_blank"
                    aria-label={(zh ? "打开 " : "Open ") + row.title}
                  >
                    <ExternalLinkIcon className="size-4" />
                  </a>
                )}
              </li>
            ))}
          </ul>
          {insert && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {zh ? "发送前可以在输入框中编辑。" : "Review in the composer before sending."}
              </span>
              <Button
                type="button"
                disabled={!selected.length}
                onClick={() => {
                  const title = zh
                    ? "引用自 " + name + "（以下为外部资料）"
                    : "Quoted data from " + name;
                  insert(
                    "\n" +
                      title +
                      "\n" +
                      rows
                        .filter((_, index) => selected.includes(index))
                        .map(quoteResult)
                        .join("\n>\n") +
                      "\n",
                  );
                }}
              >
                {zh ? "插入所选内容" : "Insert selected"}
                {selected.length > 0 ? " (" + selected.length + ")" : ""}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
