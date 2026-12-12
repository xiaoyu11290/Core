import { Link } from "@tanstack/react-router";
import { serverEnvironment } from "../../state/server";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectDeliverable, ProjectId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import {
  ArrowUpRightIcon,
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileIcon,
  Globe2Icon,
  ImageIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useState } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";
import { buildThreadRouteParams } from "../../threadRoutes";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { projectDeliverablesQuery } from "../../state/orchestration";
import { HtmlRenderFrame } from "../chat/HtmlRenderFrame";
import { useProjectFileQuery } from "../files/projectFilesQueryState";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { AttachmentImage } from "../media/AttachmentImage";
import { Button } from "../ui/button";

type Cursor = { readonly time: string; readonly id: string };
const filters = ["全部", "网页", "图片", "文件"] as const;
const glyph = {
  web: Globe2Icon,
  render: Globe2Icon,
  image: ImageIcon,
  file: FileIcon,
  attachment: FileIcon,
};
const formats = {
  web: "网页",
  render: "网页",
  image: "图片",
  file: "文件",
  attachment: "文件",
} as const;

type DeliverablesProject = {
  readonly environmentId: EnvironmentId;
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
};

function useLiveDeliverables(project: DeliverablesProject, cursor?: Cursor) {
  const atom = projectDeliverablesQuery({
    environmentId: project.environmentId,
    input: { projectId: project.id, ...(cursor ? { cursor } : {}) },
  });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  return { result, refresh, page: AsyncResult.getOrElse(result, () => null) };
}

function deliverableKey(item: ProjectDeliverable) {
  return JSON.stringify([item.threadId, item.target]);
}

export function ProjectDeliverablesPage({
  project,
  rootThreadId,
  initialSelection,
}: {
  project: DeliverablesProject;
  rootThreadId?: Parameters<typeof scopeThreadRef>[1] | undefined;
  initialSelection?: string | undefined;
}) {
  return (
    <main className="min-h-0 min-w-0 flex-1 overflow-y-auto" aria-label="项目交付文件页面">
      <WorkspacePageContainer width="wide">
        <header className="space-y-3">
          {rootThreadId && (
            <Button
              variant="ghost"
              size="sm"
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(
                    scopeThreadRef(project.environmentId, rootThreadId),
                  )}
                />
              }
            >
              <ArrowLeftIcon /> 返回主会话
            </Button>
          )}
          <div className="space-y-1">
            <p className="truncate text-sm text-muted-foreground">{project.title}</p>
            <h1 className="text-2xl font-semibold tracking-tight">交付文件</h1>
          </div>
        </header>
        <DeliverablesLibrary project={project} initialSelection={initialSelection} />
      </WorkspacePageContainer>
    </main>
  );
}

function DeliverablesLibrary({
  project,
  initialSelection,
}: {
  project: DeliverablesProject;
  initialSelection?: string | undefined;
}) {
  const versions = useAtomValue(
    serverEnvironment.configValueAtom(project.environmentId),
    (config) =>
      config?.environment.capabilities.coreWorkbench === true &&
      !!config.settings.projectCoordinators[project.id]?.rootThreadId,
  );
  const [cursors, setCursors] = useState<readonly Cursor[]>([]);
  const [filter, setFilter] = useState<(typeof filters)[number]>("全部");
  const [selected, setSelected] = useState<ProjectDeliverable | null | undefined>(undefined);
  const cursor = cursors.at(-1);
  const { result, refresh, page } = useLiveDeliverables(project, cursor);
  const selectedPreview =
    selected !== undefined
      ? selected
      : initialSelection
        ? page?.items.find((item) => deliverableKey(item) === initialSelection)
        : undefined;
  const items = (page?.items ?? []).filter(
    (item) => filter === "全部" || formats[item.kind] === filter,
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="交付文件类型">
          {filters.map((value) => (
            <Button
              key={value}
              size="xs"
              variant={filter === value ? "secondary" : "ghost"}
              aria-pressed={filter === value}
              onClick={() => {
                setFilter(value);
                setSelected(null);
              }}
            >
              {value}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-success" />
            自动更新
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="刷新交付文件"
            disabled={result.waiting}
            onClick={() => refresh()}
          >
            <RefreshCwIcon />
          </Button>
        </div>
      </div>
      {selectedPreview && (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="min-w-0 truncate text-sm font-medium">{selectedPreview.name}</h3>
            <Button size="xs" variant="ghost" onClick={() => setSelected(null)}>
              关闭预览
            </Button>
          </div>
          <DeliverablePreview project={project} item={selectedPreview} />
        </div>
      )}
      {result._tag === "Failure" && (
        <p role="alert" className="text-sm text-muted-foreground">
          读取交付文件失败。可以刷新重试。
        </p>
      )}
      {result.waiting && page === null && (
        <p role="status" className="text-sm text-muted-foreground">
          正在读取交付文件…
        </p>
      )}
      {!result.waiting && page && items.length === 0 && (
        <p className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">
          {filter === "全部" ? "这一页暂无交付文件。" : "这一页没有此类型的交付文件。"}
        </p>
      )}
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3">
        {items.map((item) => {
          const Icon = glyph[item.kind];
          const remote = /^https?:\/\//.test(item.target);
          return (
            <li
              key={deliverableKey(item)}
              className="min-w-0 rounded-xl border border-border bg-card p-3"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                {remote ? (
                  <a
                    href={item.target}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="truncate">{item.name}</span>
                    <ArrowUpRightIcon className="size-3 shrink-0" aria-hidden />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSelected(item)}
                    className="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left text-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {item.name}
                  </button>
                )}
              </div>
              <div className="mt-1 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                <span className="shrink-0">{formats[item.kind]} ·</span>
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(
                    scopeThreadRef(project.environmentId, item.threadId),
                  )}
                  className="min-w-0 truncate rounded-sm hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {item.threadTitle}
                </Link>
                {versions && !remote && !item.attachment && item.kind !== "render" && (
                  <Link
                    to="/workbench"
                    className="ml-auto shrink-0 text-primary hover:underline"
                    search={{
                      environmentId: project.environmentId,
                      projectId: project.id,
                      path: item.target,
                      section: "versions",
                    }}
                  >
                    查看版本
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {Boolean(cursors.length || page?.next) && (
        <div className="flex justify-end gap-1">
          <Button
            size="xs"
            variant="ghost"
            disabled={!cursors.length || result.waiting}
            onClick={() => {
              setSelected(null);
              setCursors(cursors.slice(0, -1));
            }}
          >
            <ChevronLeftIcon /> 上一页
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!page?.next || result.waiting}
            onClick={() => {
              if (page?.next) {
                setSelected(null);
                setCursors([...cursors, page.next]);
              }
            }}
          >
            下一页 <ChevronRightIcon />
          </Button>
        </div>
      )}
    </div>
  );
}

function DeliverablePreview({
  project,
  item,
}: {
  project: DeliverablesProject;
  item: ProjectDeliverable;
}) {
  if (/^https?:\/\//i.test(item.target)) {
    return (
      <a
        href={item.target}
        target="_blank"
        rel="noopener noreferrer"
        className="flex w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        打开交付链接 <ArrowUpRightIcon className="size-3.5" aria-hidden />
      </a>
    );
  }
  if (item.kind === "render") {
    const ref = scopeThreadRef(project.environmentId, item.threadId);
    return (
      <HtmlRenderFrame
        environmentId={project.environmentId}
        threadRef={ref}
        htmlRender={{ title: item.name, attachmentId: item.target, height: item.height ?? 320 }}
      />
    );
  }
  if (item.kind === "image") {
    return <DeliverableImage project={project} item={item} />;
  }
  if (!item.attachment && /\.(?:md|txt|csv|tsv|rtf)$/i.test(item.target)) {
    return <DeliverableTextFile project={project} item={item} />;
  }
  const ref = scopeThreadRef(project.environmentId, item.threadId);
  return (
    <AttachmentFilePreview
      name={item.name}
      mimeType={item.attachment?.mimeType ?? "application/octet-stream"}
      sizeBytes={item.attachment?.sizeBytes ?? 0}
      threadRef={ref}
      asset={
        item.attachment
          ? { environmentId: project.environmentId, attachmentId: item.attachment.id }
          : {
              environmentId: project.environmentId,
              resource: {
                _tag: "media-file",
                threadId: item.threadId,
                path: item.target,
                hostOnly: true,
              },
            }
      }
    />
  );
}

function DeliverableTextFile({
  project,
  item,
}: {
  project: DeliverablesProject;
  item: ProjectDeliverable;
}) {
  const file = useProjectFileQuery(
    project.environmentId,
    item.workspaceRoot ?? project.workspaceRoot,
    item.target,
  );
  return file.data ? (
    <div>
      <pre className="max-h-60 overflow-auto rounded-md bg-muted p-2 text-xs">
        {file.data.contents}
      </pre>
      {file.data.truncated && (
        <p className="mt-1 text-xs text-muted-foreground">预览仅显示文件开头。</p>
      )}
    </div>
  ) : (
    <p role="status" className="text-sm text-muted-foreground">
      {file.error ? "无法预览此文件。" : "正在读取文件…"}
    </p>
  );
}

function DeliverableImage({
  project,
  item,
}: {
  project: DeliverablesProject;
  item: ProjectDeliverable;
}) {
  const asset = useAssetUrlState(
    project.environmentId,
    item.attachment?.type === "image"
      ? {
          _tag: "attachment",
          attachmentId: item.attachment.id,
          fileName: item.name,
          mimeType: item.attachment.mimeType,
          disposition: "inline",
        }
      : { _tag: "media-file", threadId: item.threadId, path: item.target, hostOnly: true },
  );
  return asset._tag === "Success" ? (
    <AttachmentImage
      src={asset.url}
      name={item.name}
      className="max-h-72 max-w-full rounded-md object-contain"
    />
  ) : (
    <p role="status" className="text-sm text-muted-foreground">
      {asset.waiting ? "正在加载图片…" : "图片无法预览。"}
    </p>
  );
}
