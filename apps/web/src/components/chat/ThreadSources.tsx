import type { EnvironmentId } from "@t3tools/contracts";
import { FileIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useAssetUrls } from "../../assets/assetUrls";
import { useI18n } from "../../i18n/WebI18nContext";
import type { useQuietThreadVisibleTurnItems } from "../../state/entities";
import {
  isFileAttachment,
  isImageAttachment,
  type ChatAttachment,
  type ChatFileAttachment,
} from "../../types";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

export interface ThreadSourcesProps {
  environmentId: EnvironmentId;
  items: ReturnType<typeof useQuietThreadVisibleTurnItems>;
  onAdd?: ((files: File[]) => void) | undefined;
  onFile: (file: ChatFileAttachment) => void;
  onImage: (preview: ExpandedImagePreview) => void;
}

function collectSources(items: ThreadSourcesProps["items"]) {
  const seen = new Set<string>();
  const list: ChatAttachment[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]?.item;
    if (item?.type !== "user_message") continue;
    for (const source of item.attachments) {
      if ((source.type === "image" || source.type === "file") && !seen.has(source.id)) {
        seen.add(source.id);
        list.push(source);
      }
    }
  }
  return list;
}

export function ThreadSources({
  environmentId,
  items,
  onAdd,
  onFile,
  onImage,
}: ThreadSourcesProps) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [expanded, setExpanded] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const sources = collectSources(items);
  const visible = expanded ? sources : sources.slice(0, 3);
  const thumbnails = visible.filter(isImageAttachment);
  const urls = useAssetUrls(
    environmentId,
    thumbnails.map(({ id }) => ({ _tag: "attachment", attachmentId: id })),
  );
  const previews = new Map(thumbnails.map((source, i) => [source.id, urls[i]]));
  return (
    <section aria-label={zh ? "来源" : "Sources"} className="border-t border-border/65 pt-2">
      <div className="flex h-8 items-center justify-between px-2 text-sm text-muted-foreground">
        <span>{zh ? "来源" : "Sources"}</span>
        {onAdd && (
          <button
            type="button"
            aria-label={zh ? "添加来源" : "Add sources"}
            className="grid size-7 place-items-center rounded-md hover:bg-muted"
            onClick={() => picker.current?.click()}
          >
            <PlusIcon className="size-4" />
          </button>
        )}
      </div>
      <input
        hidden
        type="file"
        multiple
        ref={picker}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length) onAdd?.(files);
        }}
      />
      {sources.length === 0 && (
        <p className="px-2 py-2 text-xs text-muted-foreground">
          {zh ? "此对话尚无附件" : "No attachments in this chat"}
        </p>
      )}
      {visible.map((source) => {
        const url = previews.get(source.id);
        return (
          <button
            key={source.id}
            type="button"
            aria-label={source.name}
            disabled={isImageAttachment(source) && !url}
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => {
              if (url) onImage({ images: [{ src: url, name: source.name }], index: 0 });
              else if (isFileAttachment(source)) onFile(source);
            }}
          >
            {url ? (
              <img
                src={url}
                alt=""
                loading="lazy"
                className="size-5 shrink-0 rounded border border-border/60 object-cover"
              />
            ) : (
              <FileIcon className="size-5 shrink-0" aria-hidden />
            )}
            <span className="min-w-0 truncate">{source.name}</span>
          </button>
        );
      })}
      {sources.length > 3 && (
        <button
          type="button"
          className="mt-1 rounded px-2 py-1 text-sm text-muted-foreground hover:text-foreground"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? zh
              ? "收起"
              : "Show less"
            : (zh ? "查看全部" : "View all") + " (" + sources.length + ")"}
        </button>
      )}
    </section>
  );
}
