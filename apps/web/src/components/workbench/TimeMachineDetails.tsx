import type { CoreVersionHistory, ThreadId } from "@t3tools/contracts";
import {
  ArrowUpRightIcon,
  BotIcon,
  CheckIcon,
  ChevronRightIcon,
  FileTextIcon,
  FolderGit2Icon,
  GitCommitHorizontalIcon,
  InfoIcon,
  SearchIcon,
} from "lucide-react";
import { groupBy } from "effect/Array";
import { useState } from "react";
import { formatBytes } from "~/lib/formatBytes";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import type { WorkbenchProps } from "./workbenchTypes";

export function pointTime(value: string, zh: boolean) {
  const instant = new Date(value);
  return Number.isFinite(instant.getTime())
    ? instant.toLocaleString(zh ? "zh-CN" : "en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";
}

function taskState(value: string, zh: boolean) {
  const names: Record<string, string> = {
    idle: "空闲",
    pending: "已排队",
    running: "执行中",
    waiting: "等待中",
    completed: "已交付",
    cancelled: "已取消",
    failed: "执行失败",
    interrupted: "已中断",
  };
  return zh ? (names[value] ?? value) : value.replaceAll("_", " ");
}
function setting(key: string, value: string, zh: boolean) {
  const labels: Record<string, string[]> = {
    policy: ["模型分工", "Worker policy"],
    dispatch: ["分工细度", "Dispatch detail"],
    confirmation: ["确认时间", "Confirmation"],
    memory: ["记忆召回", "Memory recall"],
    timeline: ["任务时间线", "Timeline"],
  };
  const values: Record<string, string[]> = {
    mixed: ["多模型", "Mixed"],
    inherit: ["沿用主模型", "Inherited"],
    simple: ["简单", "Simple"],
    normal: ["正常", "Normal"],
    detailed: ["详细", "Detailed"],
    brief: ["简洁", "Brief"],
    true: ["开启", "On"],
    false: ["关闭", "Off"],
  };
  return [
    labels[key]?.[zh ? 0 : 1] ?? key,
    key === "confirmation" ? value + (zh ? " 秒" : "s") : (values[value]?.[zh ? 0 : 1] ?? value),
  ] as const;
}

type Panel = "files" | "tasks" | "messages" | "decisions" | "models" | "checkpoints";
interface DetailsProps extends Pick<WorkbenchProps, "openThread" | "navigate"> {
  detail: CoreVersionHistory;
  zh: boolean;
}
export function TimeMachineDetails({ detail, zh, navigate, openThread }: DetailsProps) {
  const panels: readonly [Panel, string, number][] = [
    ["files", zh ? "文件" : "Files", detail.files.length],
    ["tasks", zh ? "分工" : "Tasks", detail.tasks.length],
    ["messages", zh ? "对话" : "Chats", detail.messages.length],
    ["decisions", zh ? "决定" : "Decisions", detail.decisions.length],
    ["models", zh ? "模型与设置" : "Models & settings", detail.models.length],
    ["checkpoints", zh ? "文件变更" : "Changes", detail.checkpoints.length],
  ];
  const [active, setActive] = useState<Panel>(
    () => panels.find(([, , n]) => n > 0)?.[0] ?? "files",
  );
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(40);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const files = detail.files.filter((file) =>
    file.path.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const threads = (id: ThreadId) => (
    <Button size="xs" variant="ghost-muted" onClick={() => openThread(id)}>
      {zh ? "打开对话" : "Open chat"}
      <ArrowUpRightIcon />
    </Button>
  );
  const modelGroups = groupBy(detail.models, (m) => m.provider + "\0" + m.model);
  const empty: Record<Panel, [string, string]> = {
    files: [
      "该时间点没有留存文件。可以切换到「文件变更」查看当时的修改记录。",
      "No saved files at this point. Changes may still contain file activity.",
    ],
    tasks: ["此时没有留存的分工记录。", "No recorded assignments at this time."],
    messages: ["此时没有留存的对话。", "No saved chats at this time."],
    decisions: ["此时没有留存的项目决定。", "No saved decisions at this time."],
    models: ["没有可核实的模型记录。", "No recorded models at this time."],
    checkpoints: ["没有可用的文件变更记录。", "No recorded file changes at this time."],
  };
  return (
    <>
      <div
        role="group"
        aria-label={zh ? "快照内容" : "Snapshot contents"}
        className="flex gap-1 overflow-x-auto border-b border-border px-3 sm:px-5"
      >
        {panels.map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            aria-pressed={active === id}
            onClick={() => setActive(id)}
            className={`flex shrink-0 items-center gap-1.5 border-b-2 px-1.5 py-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-2.5 ${active === id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}
            {count > 0 && id !== "models" && (
              <span className="text-xs font-normal tabular-nums">{count}</span>
            )}
          </button>
        ))}
      </div>
      <div className="min-h-52 px-4 pb-4 sm:px-6">
        {active === "files" && detail.files.length > 0 && (
          <>
            {detail.files.length > 7 && (
              <div className="mt-4 max-w-sm">
                <InputGroup>
                  <InputGroupAddon>
                    <SearchIcon />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="search"
                    aria-label={zh ? "筛选文件" : "Filter files"}
                    placeholder={zh ? "按文件名或路径筛选" : "Filter by name or path"}
                    value={query}
                    onChange={(e) => {
                      setQuery(e.currentTarget.value);
                      setLimit(40);
                    }}
                  />
                </InputGroup>
              </div>
            )}
            <ul className="divide-y divide-border/60">
              {files.slice(0, limit).map((file) => (
                <li key={file.id}>
                  <button
                    type="button"
                    onClick={() => navigate("versions", { path: file.path, item: file.id })}
                    aria-label={file.path}
                    className="-mx-1 flex w-full min-w-0 items-center gap-3 rounded-lg px-1 py-3.5 text-left hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {file.path.split("/").at(-1)}
                      </span>
                      <span className="mt-1 block truncate text-xs text-muted-foreground">
                        {file.path.includes("/")
                          ? file.path.slice(0, file.path.lastIndexOf("/")) + " · "
                          : ""}
                        {!zh && file.author === "你" ? "You" : file.author}
                        {file.author ? " · " : ""}
                        {formatBytes(file.size)}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {zh ? `第 ${file.number} 版` : `v${file.number}`}
                    </span>
                    <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
            {!files.length && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {zh ? "没有匹配的文件" : "No matching files"}
              </p>
            )}
            {files.length > limit && (
              <Button size="sm" variant="outline" onClick={() => setLimit((n) => n + 40)}>
                {zh ? "显示更多" : "Show more"} · {files.length - limit}
              </Button>
            )}
          </>
        )}
        {active === "tasks" && (
          <ul className="divide-y divide-border/60">
            {detail.tasks.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 py-4">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="text-sm font-medium wrap-anywhere">{task.title}</p>
                  <p className="mt-1.5 text-xs text-muted-foreground wrap-anywhere">
                    {task.owner && task.owner + " · "}
                    {pointTime(task.at, zh)}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span
                    className={`size-1.5 rounded-full ${task.state === "completed" ? "bg-success" : task.state === "failed" ? "bg-destructive" : task.state === "running" ? "bg-primary" : "bg-muted-foreground"}`}
                  />
                  {taskState(task.state, zh)}
                </span>
                {task.threadId && threads(task.threadId)}
              </li>
            ))}
          </ul>
        )}
        {active === "messages" && (
          <ol className="divide-y divide-border/60">
            {detail.messages.map((message) => {
              const long = message.text.length > 260 || message.text.split("\n").length > 7;
              return (
                <li key={message.id} className="py-4">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      {message.role === "user" ? (zh ? "你" : "You") : zh ? "助手" : "Assistant"}
                    </span>
                    <span className="min-w-0 truncate">{message.threadTitle}</span>
                    <time className="tabular-nums">{pointTime(message.at, zh)}</time>
                  </div>
                  <p className="mt-2 text-sm leading-6 whitespace-pre-wrap wrap-anywhere select-text">
                    {long && !expanded.has(message.id)
                      ? message.text.slice(0, 260).split("\n").slice(0, 7).join("\n") + "…"
                      : message.text}
                  </p>
                  <div className="mt-2 flex items-center justify-between">
                    {long && (
                      <Button
                        size="xs"
                        variant="link"
                        onClick={() =>
                          setExpanded((old) => {
                            const next = new Set(old);
                            if (next.has(message.id)) next.delete(message.id);
                            else next.add(message.id);
                            return next;
                          })
                        }
                      >
                        {expanded.has(message.id)
                          ? zh
                            ? "收起"
                            : "Collapse"
                          : zh
                            ? "展开摘录"
                            : "Expand excerpt"}
                      </Button>
                    )}
                    {threads(message.threadId)}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {active === "decisions" && (
          <ul className="divide-y divide-border/60">
            {detail.decisions.map((item) => (
              <li key={item.id} className="flex items-start gap-2.5 py-4">
                <CheckIcon className="mt-1 size-4 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-6 whitespace-pre-wrap wrap-anywhere select-text">
                    {item.text}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                    <time>{pointTime(item.at, zh)}</time>
                    {threads(item.threadId)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {active === "models" && (
          <>
            {!!detail.settings.length && (
              <dl className="mt-4 grid grid-cols-2 gap-4 rounded-xl bg-muted/50 p-4 sm:grid-cols-3">
                {detail.settings.map((item) => {
                  const [label, value] = setting(item.label, item.value, zh);
                  return (
                    <div key={item.label}>
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="mt-1 text-sm font-medium">{value}</dd>
                    </div>
                  );
                })}
              </dl>
            )}
            {!detail.settings.length && (
              <p className="pt-4 text-xs text-muted-foreground">
                {zh
                  ? "只有手动快照保存分工设置。"
                  : "Only saved snapshots include project settings."}
              </p>
            )}
            <ul className="divide-y divide-border/60">
              {Object.values(modelGroups).map((group) => (
                <li
                  key={group[0]!.provider + "\0" + group[0]!.model}
                  className="flex min-w-0 gap-3 py-4"
                >
                  <BotIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium wrap-anywhere">{group[0]!.model}</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground wrap-anywhere">
                      {group.map((m) => m.threadTitle).join(zh ? "、" : ", ")}
                    </p>
                  </div>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {zh ? `${group.length} 个对话` : `${group.length} chats`}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {active === "checkpoints" && detail.checkpoints.length > 0 && (
          <>
            <div className="mt-4 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
              {zh
                ? "来自对话检查点的修改摘要。可恢复的版本见「文件」。"
                : "Change summaries come from chat checkpoints. Files lists the versions you can restore."}
            </div>
            <ul className="divide-y divide-border/60">
              {detail.checkpoints.map((point) => (
                <li key={point.id} className="flex items-center gap-3 py-4">
                  <GitCommitHorizontalIcon className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {point.sample || (zh ? "修改文件" : "Changed files")}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {pointTime(point.at, zh)} ·{" "}
                      {zh ? `共 ${point.count} 个文件` : `${point.count} files`}
                    </p>
                  </div>
                  {threads(point.threadId)}
                </li>
              ))}
            </ul>
          </>
        )}
        {panels.find(([key]) => key === active)?.[2] === 0 && (
          <div className="flex min-h-52 flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
            <FolderGit2Icon className="size-6" />
            {empty[active][zh ? 0 : 1]}
          </div>
        )}
        {detail.truncated && (
          <p className="border-t border-border/60 pt-3 text-xs leading-5 text-muted-foreground">
            {zh
              ? "部分记录仅显示最近的内容。打开原对话可查阅完整上下文。"
              : "Some lists show recent records only. Open a chat for the full context."}
          </p>
        )}
      </div>
    </>
  );
}
