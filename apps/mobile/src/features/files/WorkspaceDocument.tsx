import { useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import type { EnvironmentId, FilesystemEntryMetadata, ThreadId } from "@t3tools/contracts";
import { FilePreviewModal } from "../../components/ui/FilePreviewModal";
import { nativeViewerErrorMessage } from "../../lib/attachmentDownload";
import { useMediaActions } from "../../state/mediaActions";
import { Action, Glyph, ui, useCoreTheme } from "../core/CoreUI";
import { autoPreviewWorkspaceDocument, basename, workspaceMediaSymbol } from "./filePath";

type DocumentProps = {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  path: string;
  metadata: FilesystemEntryMetadata | null;
  returnToFiles?: () => void;
};

export function WorkspaceDocument({
  environmentId,
  threadId,
  path,
  metadata,
  returnToFiles,
}: DocumentProps) {
  const c = useCoreTheme();
  const name = basename(path);
  const kind = name.slice(name.lastIndexOf(".") + 1).toUpperCase();
  const size = metadata?.byteLength;
  const icon = workspaceMediaSymbol(path) ?? "doc.richtext";
  const [open, setOpen] = useState(() => autoPreviewWorkspaceDocument(path, size, !!returnToFiles));
  const [error, setError] = useState<string | null>(null);
  const failure = useRef<string | null>(null);
  const mimeType = metadata?.mimeType ?? "application/octet-stream";
  const source = useMemo(
    () =>
      ({
        kind: "document",
        environmentId,
        threadId,
        resource: { _tag: "media-file", threadId, path, disposition: "attachment" },
        name,
        mimeType,
      }) as const,
    [environmentId, threadId, path, name, mimeType],
  );
  const media = useMediaActions(source);
  function finishPreview() {
    const problem = failure.current;
    failure.current = null;
    setOpen(false);
    if (problem) setError(problem);
    else returnToFiles?.();
  }
  return (
    <View style={[ui.center, ui.grow, { paddingHorizontal: 24, gap: 12 }]}>
      <View
        style={[
          ui.center,
          { width: 84, height: 90, borderRadius: 19, backgroundColor: c.pale, gap: 6 },
        ]}
      >
        <Glyph name={icon} color={c.action} size={29} />
        <Text style={[ui.caption, { color: c.action }]}>{kind}</Text>
      </View>
      <Text style={[ui.name, { color: c.text, textAlign: "center" }]} numberOfLines={3}>
        {name}
      </Text>
      {size !== undefined ? (
        <Text style={[ui.meta, { color: c.muted }]}>{formatAttachmentSize(size)}</Text>
      ) : null}
      {error ? (
        <Text style={[ui.body, { color: c.muted, textAlign: "center" }]}>{error}</Text>
      ) : null}
      <View style={{ gap: 10, marginTop: 10, width: "100%", maxWidth: 320 }}>
        <Action
          primary
          icon="eye"
          title={open ? "正在打开…" : error ? "重试预览" : "打开预览"}
          disabled={open || media.sharing}
          onPress={() => {
            setError(null);
            setOpen(true);
          }}
        />
        <Action
          icon="square.and.arrow.up"
          title={media.sharing ? "正在准备文件…" : "保存或分享"}
          disabled={open || media.sharing}
          onPress={media.share}
        />
      </View>
      {open ? (
        <FilePreviewModal
          source={source}
          onRequestClose={finishPreview}
          onOpenError={(cause) => {
            failure.current = nativeViewerErrorMessage(cause);
          }}
        />
      ) : null}
    </View>
  );
}
