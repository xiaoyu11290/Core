import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  sharedPluginIsPublic,
  type EnvironmentId,
  type SharedPluginAccess,
  type SharedPluginId,
  type SharedPluginTools,
} from "@t3tools/contracts";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { pluginFailure } from "./pluginCatalog";

type Access = Exclude<SharedPluginAccess, "off">;

export function accessLabel(access: Access, zh: boolean) {
  switch (access) {
    case "full":
      return zh ? "全部权限" : "Full access";
    case "agents":
      return zh ? "仅搜索" : "Search only";
    case "manual":
      return zh ? "仅手动" : "Manual only";
  }
}

export function PluginAccess({
  access,
  id,
  change,
}: {
  access: Access;
  id: SharedPluginId;
  change: (access: Access) => void;
}) {
  const zh = useI18n().locale === "zh-CN";
  const shared = sharedPluginIsPublic(id) || id === "amap";
  const summary =
    access === "manual"
      ? zh
        ? "在聊天框「+」中搜索，预览后选择发给 AI 的内容。"
        : "Search under + in the composer and choose which results to share."
      : access === "agents"
        ? zh
          ? "主对话、子对话和定时任务可以搜索。模型只能看到搜索摘要。"
          : "Agents and scheduled tasks can search and see result summaries."
        : shared
          ? zh
            ? "主对话、子对话和定时任务可以使用此服务提供的全部操作。结果会提供给所用模型。"
            : "All agents here, including scheduled tasks, can use all available actions and receive the results."
          : zh
            ? "主对话、子对话和定时任务可在账号授权范围内读取、修改、删除或发送内容。结果会提供给所用模型。"
            : "All agents here, including scheduled tasks, can read, change, delete or send content where permitted. Results go to the model.";
  return (
    <fieldset className="min-w-0 space-y-2 border-t pt-4">
      <legend className="float-start mb-2 w-full text-sm font-medium">
        {zh ? "AI 访问权限" : "Agent access"}
      </legend>
      <div className="clear-both grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
        {(["manual", "agents", "full"] as const).map((value) => (
          <label key={value} className="relative cursor-pointer">
            <input
              type="radio"
              name="plugin-access"
              className="peer absolute inset-0 size-full cursor-pointer opacity-0"
              value={value}
              checked={value === access}
              onChange={() => change(value)}
            />
            <span className="pointer-events-none flex min-h-8 items-center justify-center rounded-lg px-1 text-center text-xs font-medium text-muted-foreground transition-colors peer-hover:text-foreground peer-checked:bg-background peer-checked:text-foreground peer-checked:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-inset peer-focus-visible:ring-ring">
              {accessLabel(value, zh)}
            </span>
          </label>
        ))}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{summary}</p>
    </fieldset>
  );
}

const notionActions: Record<string, string> = {
  search: "搜索工作区",
  fetch: "读取页面或数据库",
  "create-pages": "新建页面",
  "update-page": "修改页面",
  "move-pages": "移动页面",
  "duplicate-page": "复制页面",
  "create-database": "新建数据库",
  "update-database": "修改数据库",
  "update-data-source": "修改数据源",
  "get-comments": "读取评论",
  "create-comment": "发表评论",
  "get-users": "查看用户",
  "get-teams": "查看团队",
  "get-self": "查看当前用户",
  "get-version-changes": "查看版本改动",
  "view-version": "查看历史版本",
  "restore-version": "恢复历史版本",
  "get-tool-access": "检查操作权限",
  "delete-pages": "删除页面",
  "restore-pages": "恢复页面",
  "list-pages": "列出页面",
  "list-page-backlinks": "查看反向链接",
  "delete-databases": "删除数据库",
  "update-comment": "编辑评论",
  "delete-comment": "删除评论",
  "set-comment-reaction": "回应评论",
  "set-discussion-resolved": "处理讨论",
  "create-suggested-edit": "提出修订",
  "get-suggested-edit": "读取修订",
  "resolve-suggested-edit": "处理修订",
  "create-file-upload": "准备上传文件",
  "create-attachment": "创建附件",
  "download-attachment": "下载附件",
  "get-file-content": "读取文件",
  "get-file-download-urls": "获取下载链接",
  "create-folder": "新建文件夹",
  "update-folder": "更新文件夹",
  "query-meeting-notes": "查找会议记录",
  "get-groups": "查看群组",
  "ai-search": "智能搜索",
  "connector-search": "搜索已连接来源",
  "calendar-list-events": "查看日程",
  "calendar-create-events": "创建日程",
  "calendar-update-events": "更新日程",
  "calendar-cancel-events": "取消日程",
  "calendar-list-calendars": "查看日历",
  "query-data-sources": "查询数据源",
  "query-database-view": "查询数据库视图",
  "create-view": "创建视图",
  "update-view": "更新视图",
};

export function PluginActions({
  id,
  revision,
  environmentId,
}: {
  id: SharedPluginId;
  revision: string;
  environmentId: EnvironmentId;
}) {
  const zh = useI18n().locale === "zh-CN";
  const allowed = useAtomValue(serverEnvironment.inspectSharedPlugin.permissionAtom(environmentId));
  const inspect = useAtomCommand(serverEnvironment.inspectSharedPlugin, { reportFailure: false });
  const [result, setResult] = useState<SharedPluginTools>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const load = async (offset?: number) => {
    if (busy || !allowed) return;
    setBusy(true);
    setError(undefined);
    const response = await inspect({
      environmentId,
      input: { id, revision, ...(offset === undefined ? {} : { offset }) },
    });
    setBusy(false);
    if (response._tag === "Failure")
      setError(pluginFailure(squashAtomCommandFailure(response), zh));
    else setResult(response.value);
  };
  if (!allowed) return null;
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground disabled:cursor-wait"
        aria-expanded={Boolean(result)}
        disabled={busy}
        onClick={() => (result ? setResult(undefined) : void load())}
      >
        {result ? <ChevronUpIcon className="size-3.5" /> : <ChevronDownIcon className="size-3.5" />}
        {busy
          ? zh
            ? "正在检查…"
            : "Checking…"
          : result
            ? zh
              ? "共 " + result.total + " 项操作"
              : result.total + " actions"
            : zh
              ? "查看可用操作"
              : "View available actions"}
      </button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {result && (
        <div className="space-y-2">
          <ul className="flex max-h-38 flex-wrap gap-1.5 overflow-y-auto">
            {result.tools.map(({ name, description }) => {
              const key = name.replace(/^notion-/, "");
              const label =
                zh && id === "notion" && Object.hasOwn(notionActions, key)
                  ? notionActions[key]
                  : name.replace(/[-_]/gu, " ");
              return (
                <li key={name}>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span className="block rounded-md border bg-muted/40 px-2 py-1 text-xs wrap-anywhere" />
                      }
                    >
                      {label}
                    </TooltipTrigger>
                    <TooltipPopup>
                      {name}
                      {description && " · " + description}
                    </TooltipPopup>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {zh
                ? "实际可执行的操作取决于平台权限。"
                : "Availability depends on platform permissions."}
            </p>
            {(result.nextOffset !== undefined || result.total > result.tools.length) && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void load(result.nextOffset)}
              >
                {result.nextOffset === undefined
                  ? zh
                    ? "回到首页"
                    : "First page"
                  : zh
                    ? "下一页"
                    : "Next page"}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
