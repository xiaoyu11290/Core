import {
  CoreMobileRelayLabel,
  CoreMobileRelayScopes,
  type DesktopBridge,
  type DesktopMobileRelayState,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useNowSecond } from "../../hooks/useNowSecond";
import { useI18n } from "~/i18n/WebI18nContext";
import { authEnvironment } from "~/state/auth";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogPopup,
  DialogFooter,
} from "../ui/dialog";
import { QRCodeSvg } from "../ui/qr-code";
import { SettingsRow } from "./settingsLayout";

type Relay = NonNullable<DesktopBridge["manageMobileRelay"]>;
type Invite = { id: string; url: string; expiresAt: number; pending: number; devices: number };

function InviteDialog({
  invite,
  check,
  close,
}: {
  invite: Invite;
  check: Relay;
  close: () => void;
}) {
  const zh = useI18n().locale === "zh-CN";
  const now = useNowSecond();
  const [state, setState] = useState<"waiting" | "paired" | "invalid">("waiting");
  const [copyFailed, setCopyFailed] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: () => setCopyFailed(true),
    onCopy: () => setCopyFailed(false),
  });
  const waiting = state === "waiting" && invite.expiresAt > now;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Check the private local socket only while this QR is on screen.
  useEffect(() => {
    if (!waiting) return;
    let active = true;
    const timer = window.setInterval(() => {
      void check({ action: "status" })
        .then((status) => {
          if (!active || status?.pending === invite.pending) return;
          setState(status && status.devices > invite.devices ? "paired" : "invalid");
        })
        .catch(() => {
          if (active) setState("invalid");
        });
    }, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [check, invite, waiting]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{zh ? "外网配对" : "Pair over the internet"}</DialogTitle>
          <DialogDescription>
            {zh
              ? "在手机 Core 中选择「外网连接」，扫描下方的一次性二维码。"
              : "In Core on your phone, choose Internet connection and scan the one-time code."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {waiting ? (
            <div className="flex flex-col items-center gap-3">
              <div className="rounded-2xl bg-white p-4">
                <QRCodeSvg
                  value={invite.url}
                  size={206}
                  level="M"
                  marginSize={2}
                  title={zh ? "外网配对二维码" : "Internet pairing QR code"}
                />
              </div>
              <p className="text-xs tabular-nums text-muted-foreground">
                {zh ? "有效时间还剩 " : "Expires in "}
                {Math.ceil((invite.expiresAt - now) / 1000)}
                {zh ? " 秒" : "s"}
              </p>
              <p className="text-pretty text-center text-xs text-muted-foreground">
                {zh
                  ? "可查看会话、操作任务和读取文件。配对后可在「已授权客户端」修改权限。"
                  : "Grants conversation, task and file read access. Adjust permissions under Authorized clients."}
              </p>
              {copyFailed ? (
                <p role="alert">
                  {zh ? "无法复制，请直接扫码。" : "Could not copy. Scan the code instead."}
                </p>
              ) : null}
            </div>
          ) : (
            <p role="status">
              {state === "paired"
                ? zh
                  ? "手机已连接。"
                  : "Your phone is connected."
                : zh
                  ? "二维码已失效。请关闭后重新生成。"
                  : "Code no longer valid. Close and generate a new code."}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          {waiting ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => copyToClipboard(invite.url, undefined)}
            >
              {isCopied ? (zh ? "已复制" : "Copied") : zh ? "复制链接" : "Copy link"}
            </Button>
          ) : null}
          <Button size="sm" onClick={close}>
            {waiting ? (zh ? "取消配对" : "Cancel pairing") : zh ? "完成" : "Done"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function MobileRelaySettings({
  manage,
  environmentId,
  networkEnabled,
  canPair,
}: {
  manage: Relay;
  environmentId: EnvironmentId;
  networkEnabled: boolean;
  canPair: boolean;
}) {
  const zh = useI18n().locale === "zh-CN";
  const [status, setStatus] = useState<DesktopMobileRelayState | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = useAtomCommand(authEnvironment.createPairingCredential, { reportFailure: false });
  const revoke = useAtomCommand(authEnvironment.revokePairingLink, { reportFailure: false });
  const unavailable = zh
    ? "外网连接暂不可用，请稍后重试。"
    : "The mobile relay is unavailable. Try again later.";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Show this row only on Macs configured for a personal relay.
  useEffect(() => {
    let active = true;
    void manage({ action: "status" })
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch(() => {
        if (active) setError(unavailable);
      });
    return () => {
      active = false;
    };
  }, [manage, unavailable]);
  if (!status && !error) return null;
  const control = async (action: "on" | "off" | "verify" | "status") => {
    setBusy(true);
    setError(null);
    const next = await manage({ action }).catch(() => null);
    if (next) setStatus(next);
    else setError(unavailable);
    setBusy(false);
  };
  const removeCode = async (id: string) => {
    const result = await revoke({ environmentId, input: { id } });
    if (result._tag !== "Success")
      setError(
        zh
          ? "请检查「已授权客户端」，撤销未使用的配对链接。"
          : "Check Authorized clients and revoke the unused link.",
      );
  };
  const generate = async () => {
    if (busy || !canPair || !networkEnabled) return;
    setBusy(true);
    setError(null);
    const result = await create({
      environmentId,
      input: { label: CoreMobileRelayLabel, scopes: CoreMobileRelayScopes },
    });
    if (result._tag === "Success") {
      const issued = result.value;
      const next = await manage({ action: "invite", code: issued.credential }).catch(() => null);
      if (next) setStatus(next);
      if (next && !next.error && next.url && next.expiresAt) {
        setInvite({
          id: issued.id,
          url: next.url,
          expiresAt: Math.min(next.expiresAt, issued.expiresAt.epochMilliseconds),
          pending: next.pending,
          devices: next.devices,
        });
      } else {
        setError(unavailable);
        await removeCode(issued.id);
      }
    } else setError(unavailable);
    setBusy(false);
  };
  const close = async () => {
    if (!invite) return;
    setInvite(null);
    setBusy(true);
    const current = await manage({ action: "status" }).catch(() => null);
    if (current?.pending === invite.pending) await manage({ action: "cancel" }).catch(() => null);
    await removeCode(invite.id);
    const next = await manage({ action: "status" }).catch(() => null);
    if (next) setStatus(next);
    else setError(unavailable);
    setBusy(false);
  };
  const paused = status && !status.enabled;
  const expired = status?.error === "expired";
  const online = status?.connected && status.local && !status.error;
  const message = expired
    ? zh
      ? "外网服务已到期。"
      : "The relay has expired."
    : !networkEnabled
      ? zh
        ? "先打开上方的网络访问。"
        : "Enable network access first."
      : paused
        ? zh
          ? "已暂停，局域网仍可使用。"
          : "Paused. Local network access is unaffected."
        : online
          ? zh
            ? "Google Cloud 已连接 · " + status.devices + " 台手机"
            : "Google Cloud connected · " + status.devices + " phones"
          : zh
            ? "正在等待电脑连接到 Google Cloud。"
            : "Waiting for the Mac to connect to Google Cloud.";
  return (
    <>
      <SettingsRow
        title={zh ? "外网配对" : "Pair over the internet"}
        description={message}
        status={
          error ? (
            <span role="alert" className="text-destructive">
              {error}
            </span>
          ) : null
        }
        control={
          <div className="flex items-center gap-2">
            {status && !expired ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy || (!!paused && !networkEnabled)}
                onClick={() => void control(paused ? "on" : "off")}
              >
                {paused ? (zh ? "开启外网" : "Resume") : zh ? "暂停外网" : "Pause relay"}
              </Button>
            ) : null}
            {!paused && !expired ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !networkEnabled || (online && !canPair)}
                onClick={() => void (online ? generate() : control("verify"))}
              >
                {busy
                  ? zh
                    ? "处理中…"
                    : "Working…"
                  : online
                    ? zh
                      ? "生成二维码"
                      : "Create QR code"
                    : zh
                      ? "检查连接"
                      : "Check connection"}
              </Button>
            ) : null}
          </div>
        }
      />
      {invite ? <InviteDialog invite={invite} check={manage} close={() => void close()} /> : null}
    </>
  );
}
