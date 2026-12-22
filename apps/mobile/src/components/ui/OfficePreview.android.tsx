import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import {
  type AttachmentPreviewFile,
  downloadAndShareAttachment,
  downloadAttachmentForPreview,
  nativeViewerErrorMessage,
  openAttachmentInViewer,
  shareLocalAttachment,
} from "../../lib/attachmentDownload";
import { officeChunks } from "../../lib/officePreview";
import { AppText } from "./AppText";
import { Button } from "./Button";
import * as Dialog from "./Dialog";
import type { ResolvedFilePreviewDocument } from "./FilePreviewModal.types";
import { SheetHeader } from "./SheetHeader";

const reader = { uri: "file:///android_asset/core-office/index.html" };
const unavailable = "无法在这里预览这个文件。你可以用其他应用打开。";

export function OfficePreview({
  source,
  format,
  onRequestClose,
}: {
  readonly source: ResolvedFilePreviewDocument;
  readonly format: "pptx" | "xlsx" | "docx";
  readonly onRequestClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const web = useRef<WebView<object>>(null);
  const controller = useRef(new AbortController());
  const cached = useRef<AttachmentPreviewFile | null>(null);
  const chunks = useRef<ReturnType<typeof officeChunks> | null>(null);
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<"open" | "share" | null>(null);
  const attachment = {
    name: source.name ?? "文档." + format,
    mimeType: source.mimeType ?? "application/octet-stream",
  };
  const local = /^(file|content):/.test(source.uri);

  const finishReading = useCallback(() => {
    const pending = chunks.current;
    chunks.current = null;
    void pending?.return(undefined).catch(() => {});
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Close the file and release its cache lease when the native modal goes away.
  useEffect(() => {
    const session = new AbortController();
    controller.current = session;
    started.current = false;
    return () => {
      session.abort();
      finishReading();
      cached.current?.dispose();
      cached.current = null;
    };
  }, [finishReading]);

  async function readDocument(message: string, signal: AbortSignal) {
    if (message === "ready") {
      if (started.current) return;
      started.current = true;
      if (!local) {
        const preview = await downloadAttachmentForPreview({
          url: source.uri,
          attachment,
          signal,
        });
        if (!preview) throw new Error(unavailable);
        if (signal.aborted) {
          preview.dispose();
          return;
        }
        cached.current = preview;
      }
      chunks.current = officeChunks(cached.current?.uri ?? source.uri, signal);
    } else if (message === "done" || message === "failed") {
      finishReading();
      if (message === "failed") setError(unavailable);
      return;
    } else if (message !== "next") return;
    const step = await chunks.current?.next();
    if (!step || step.done || signal.aborted) return;
    const { base64, size } = step.value;
    web.current?.injectJavaScript(
      `if (window.top === window && location.href === "${reader.uri}" && typeof window.receiveOffice === "function") {
        window.receiveOffice("${format}",${size},"${base64}");
      } else {
        window.ReactNativeWebView.postMessage("failed");
      } true;`,
    );
  }

  async function receive(message: string) {
    const { signal } = controller.current;
    if (signal.aborted || error) return;
    try {
      await readDocument(message, signal);
    } catch (cause) {
      if (!signal.aborted) {
        finishReading();
        setError(
          cause instanceof Error && cause.message.includes("32 MB") ? cause.message : unavailable,
        );
      }
    }
  }

  async function handoff(kind: "open" | "share") {
    const { signal } = controller.current;
    if (action || signal.aborted) return;
    setAction(kind);
    const input = { uri: cached.current?.uri ?? source.uri, attachment, signal };
    try {
      if (kind === "open") await openAttachmentInViewer(input);
      else if (cached.current) await cached.current.share(signal);
      else if (local) await shareLocalAttachment(input);
      else await downloadAndShareAttachment({ url: source.uri, attachment, signal });
    } catch (cause) {
      if (!signal.aborted)
        Dialog.alert(kind === "open" ? "无法打开" : "无法分享", nativeViewerErrorMessage(cause));
    }
    if (!signal.aborted) setAction(null);
  }

  return (
    <Modal
      animationType="slide"
      onRequestClose={onRequestClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <View
        className="flex-1 bg-card"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <SheetHeader
          presentation="inline"
          title={source.displayName ?? attachment.name}
          localizeTitle={false}
          onClose={onRequestClose}
        />
        {error ? (
          <View className="flex-1 items-center justify-center px-8">
            <AppText className="text-center text-foreground">{error}</AppText>
          </View>
        ) : (
          <WebView<object>
            ref={web}
            source={reader}
            originWhitelist={["*"]}
            onShouldStartLoadWithRequest={({ url }) => url === reader.uri}
            onLoad={({ nativeEvent }) => {
              void receive(nativeEvent.url === reader.uri ? "ready" : "failed");
            }}
            onMessage={({ nativeEvent }) => {
              // Android may only report the opaque file origin for postMessage.
              if (started.current && nativeEvent.data !== "ready") void receive(nativeEvent.data);
            }}
            onRenderProcessGone={() => void receive("failed")}
            onError={() => void receive("failed")}
            allowFileAccess={false}
            allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false}
            setSupportMultipleWindows={false}
            mixedContentMode="never"
            domStorageEnabled={false}
            sharedCookiesEnabled={false}
            thirdPartyCookiesEnabled={false}
            setDisplayZoomControls={false}
            setBuiltInZoomControls
          />
        )}
        <View className="flex-row flex-wrap justify-center gap-3 px-3 py-2">
          <Button
            label="用其他应用打开"
            tone="secondary"
            disabled={!!action}
            loading={action === "open"}
            onPress={() => void handoff("open")}
          />
          <Button
            label="保存或分享"
            tone="contrast"
            disabled={!!action}
            loading={action === "share"}
            onPress={() => void handoff("share")}
          />
        </View>
      </View>
    </Modal>
  );
}
