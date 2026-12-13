import type {
  EnvironmentId,
  ProviderAccountAuthMethod,
  ProviderAccountCapabilities,
  ProviderAccountProviderKind,
  ProviderAccountsAddInput,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { useState } from "react";

import { useI18n } from "../../i18n/WebI18nContext";
import {
  extractAccountCommandError,
  formatAuthMethodLabel,
  supportedAuthMethodsForCapabilities,
  useProviderAccountActions,
} from "../../state/providerAccounts";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogAction,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

export function AddProviderAccountDialog({
  open,
  onOpenChange,
  environmentId,
  instanceId,
  instanceDisplayName,
  providerKind,
  capabilities,
  onSignIn,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly instanceDisplayName: string;
  readonly providerKind: ProviderAccountProviderKind;
  readonly capabilities: ProviderAccountCapabilities;
  readonly onSignIn: (input: ProviderAccountsAddInput) => Promise<boolean>;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const harness = providerKind === "deepseek" && capabilities.canImportProfile;
  const methods = supportedAuthMethodsForCapabilities(providerKind, capabilities);
  const defaultMethod: ProviderAccountAuthMethod = methods[0] ?? "api-key";

  const [label, setLabel] = useState("");
  const [authMethod, setAuthMethod] = useState<ProviderAccountAuthMethod>(defaultMethod);
  const [apiKey, setApiKey] = useState("");
  const [tokenSnapshotJson, setTokenSnapshotJson] = useState("");
  const [sourceProfilePath, setSourceProfilePath] = useState("");
  const [activate, setActivate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actions = useProviderAccountActions(environmentId);
  const effectiveMethod = methods.includes(authMethod) ? authMethod : defaultMethod;

  const resetForm = () => {
    setLabel("");
    setAuthMethod(defaultMethod);
    setApiKey("");
    setTokenSnapshotJson("");
    setSourceProfilePath("");
    setActivate(false);
    setError(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetForm();
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setError(zh ? "请输入账号名称。" : "Please enter an account label.");
      return;
    }

    if (effectiveMethod === "api-key" && !apiKey.trim()) {
      setError(zh ? "请输入 API Key 或 Token。" : "Please enter an API key or token.");
      return;
    }
    if (effectiveMethod === "token-snapshot" && !tokenSnapshotJson.trim()) {
      setError(zh ? "请粘贴 Token 快照 JSON。" : "Please paste a token snapshot JSON.");
      return;
    }
    if (effectiveMethod === "profile-dir" && !sourceProfilePath.trim()) {
      setError(zh ? "请输入受管配置目录路径。" : "Please enter a managed profile directory path.");
      return;
    }

    setSubmitting(true);
    setError(null);

    const payload: ProviderAccountsAddInput = {
      instanceId,
      label: trimmedLabel,
      authMethod: effectiveMethod,
      ...(effectiveMethod === "api-key" ? { apiKey: apiKey.trim() } : {}),
      ...(effectiveMethod === "token-snapshot"
        ? { tokenSnapshotJson: tokenSnapshotJson.trim() }
        : {}),
      ...(effectiveMethod === "profile-dir" ? { sourceProfilePath: sourceProfilePath.trim() } : {}),
      ...(activate ? { activate: true } : {}),
    };

    if (effectiveMethod !== "profile-dir" && effectiveMethod !== "token-snapshot") {
      await onSignIn(payload);
      setSubmitting(false);
      handleOpenChange(false);
      return;
    }
    const result = await actions.addAccount(payload);
    setSubmitting(false);

    if (result._tag === "Failure") {
      setError(
        extractAccountCommandError(
          result.cause,
          zh ? "添加账号失败，请检查输入。" : "Failed to add account. Please check your input.",
        ),
      );
      return;
    }

    toastManager.add({
      type: "success",
      title: zh ? "已添加账号" : "Account added",
      description: trimmedLabel,
    });
    handleOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {zh ? "添加账号" : "Add account"} · {instanceDisplayName}
          </DialogTitle>
          <DialogDescription>
            {harness
              ? zh
                ? "默认账号沿用 DeepSeek Harness 的登录。添加其他账号时，可以绑定独立登录目录，也可以使用 API Key。"
                : "The default account uses your existing Harness login. Add a separate Harness profile or use an API key."
              : zh
                ? "为当前 Provider 实例添加独立账号。"
                : "Add an isolated account to this provider instance."}
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <DialogPanel>
            <div className="space-y-1.5">
              <Label htmlFor="add-provider-account-label">
                {zh ? "账号名称" : "Account label"}
              </Label>
              <Input
                id="add-provider-account-label"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder={zh ? "例如：工作账号 / 备用账号 #2" : "e.g. Work Account / Backup #2"}
                autoComplete="off"
              />
            </div>

            <div className="space-y-1.5">
              <Label>{zh ? "认证方式" : "Authentication method"}</Label>
              <div className="flex flex-wrap gap-1.5" role="radiogroup">
                {methods.map((method) => {
                  const selected = effectiveMethod === method;
                  return (
                    <Button
                      key={method}
                      type="button"
                      size="xs"
                      variant={selected ? "default" : "outline"}
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setAuthMethod(method);
                        setError(null);
                      }}
                    >
                      {harness && method === "profile-dir"
                        ? zh
                          ? "已有 Harness 账号"
                          : "Existing Harness account"
                        : formatAuthMethodLabel(method, locale)}
                    </Button>
                  );
                })}
              </div>
            </div>

            {effectiveMethod === "api-key" ? (
              <div className="space-y-1.5">
                <Label htmlFor="add-provider-account-apikey">
                  {providerKind === "copilot"
                    ? zh
                      ? "GitHub Token (GH_TOKEN / GITHUB_TOKEN)"
                      : "GitHub Token (GH_TOKEN / GITHUB_TOKEN)"
                    : zh
                      ? "API Key / 访问令牌"
                      : "API Key / Bearer Token"}
                </Label>
                <Input
                  id="add-provider-account-apikey"
                  type="password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={providerKind === "copilot" ? "gho_... / github_pat_..." : "sk-..."}
                  autoComplete="new-password"
                />
                <p className="text-xs text-muted-foreground">
                  {zh
                    ? "密钥仅在提交时加密写入本地 AEAD 凭据库，保存后界面不再回显明文。"
                    : "Stored in the local AEAD-encrypted secret vault; plaintext keys are never displayed after saving."}
                </p>
              </div>
            ) : null}

            {effectiveMethod === "token-snapshot" ? (
              <div className="space-y-1.5">
                <Label htmlFor="add-provider-account-snapshot">
                  {zh ? "Token 快照 JSON" : "Token Snapshot JSON"}
                </Label>
                <Textarea
                  id="add-provider-account-snapshot"
                  size="sm"
                  rows={4}
                  value={tokenSnapshotJson}
                  onChange={(event) => setTokenSnapshotJson(event.target.value)}
                  placeholder='{"access_token": "...", "refresh_token": "..."}'
                  spellCheck={false}
                />
                <p className="text-xs text-muted-foreground">
                  {zh
                    ? "粘贴该账号对应的 auth.json / acp_token.json / .credentials.json 内容，将加密存储并写入隔离槽位。"
                    : "Paste the serialized auth.json / acp_token.json / .credentials.json payload for this isolated slot."}
                </p>
              </div>
            ) : null}

            {effectiveMethod === "profile-dir" ? (
              <div className="space-y-1.5">
                <Label htmlFor="add-provider-account-profile-dir">
                  {harness
                    ? zh
                      ? "独立登录目录（DSH_HOME）"
                      : "Harness directory (DSH_HOME)"
                    : zh
                      ? "受管配置目录路径"
                      : "Managed Profile Directory Path"}
                </Label>
                <Input
                  id="add-provider-account-profile-dir"
                  value={sourceProfilePath}
                  onChange={(event) => setSourceProfilePath(event.target.value)}
                  placeholder={
                    zh ? "/path/to/isolated-account-profile" : "/path/to/isolated-account-profile"
                  }
                  spellCheck={false}
                />
                <p className="text-xs text-muted-foreground">
                  {harness
                    ? zh
                      ? "填写这台服务器上已登录另一个账号的 DSH_HOME 绝对路径。默认目录 ~/.dsh 无需重复添加。"
                      : "Enter the absolute DSH_HOME path of another signed-in account on this server. You don't need to add ~/.dsh again."
                    : zh
                      ? "请填写已独立登录的隔离目录。系统会阻止绑定 ~/.codex、~/.claude 等全局默认目录以保护本机配置。"
                      : "Specify a dedicated profile directory. Global defaults (~/.codex, ~/.claude) are protected and rejected."}
                </p>
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-medium text-foreground">
                  {zh ? "添加后立即启用" : "Activate immediately"}
                </div>
                <div className="text-xs text-muted-foreground">
                  {zh
                    ? "新账号将立即作为该 Provider 实例的当前生效账号。"
                    : "Make this account active for new runs right after creation."}
                </div>
              </div>
              <Switch
                checked={activate}
                onCheckedChange={(checked) => setActivate(Boolean(checked))}
                aria-label={zh ? "添加后立即启用" : "Activate immediately"}
              />
            </div>

            {error ? (
              <Alert variant="error">
                <AlertTitle>{zh ? "无法添加账号" : "Could not add account"}</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </DialogPanel>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {zh ? "取消" : "Cancel"}
            </DialogClose>
            <DialogAction type="submit" disabled={submitting}>
              {submitting ? <Spinner /> : null}
              {zh ? "添加账号" : "Add account"}
            </DialogAction>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
