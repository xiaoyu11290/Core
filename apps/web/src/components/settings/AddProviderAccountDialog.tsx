import type {
  EnvironmentId,
  ProviderAccount,
  ProviderAccountAuthMethod,
  ProviderAccountCapabilities,
  ProviderAccountProviderKind,
  ProviderAccountsAddInput,
  ProviderAccountsLoginInstruction,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { CheckCircle2Icon, CopyIcon, ShieldCheckIcon, TerminalIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useI18n } from "../../i18n/WebI18nContext";
import {
  extractAccountCommandError,
  formatAuthMethodLabel,
  formatLoginInstructionCommand,
  supportedAuthMethodsForCapabilities,
  useProviderAccountActions,
} from "../../state/providerAccounts";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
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

interface CreatedSlotGuidance {
  readonly account: ProviderAccount;
  readonly loginInstruction: ProviderAccountsLoginInstruction;
}

export function AddProviderAccountDialog({
  open,
  onOpenChange,
  environmentId,
  instanceId,
  instanceDisplayName,
  providerKind,
  capabilities,
  onAdded,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly instanceDisplayName: string;
  readonly providerKind: ProviderAccountProviderKind;
  readonly capabilities: ProviderAccountCapabilities;
  readonly onAdded?: () => void;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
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
  const [guidance, setGuidance] = useState<CreatedSlotGuidance | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationMessage, setValidationMessage] = useState<{
    readonly ok: boolean;
    readonly text: string;
  } | null>(null);

  const actions = useProviderAccountActions(environmentId);
  const { copyToClipboard } = useCopyToClipboard<undefined>({
    onCopy: () => {
      toastManager.add({
        type: "success",
        title: zh ? "已复制登录命令" : "Login command copied",
      });
    },
    onError: (copyError) => {
      toastManager.add({
        type: "error",
        title: zh ? "复制失败" : "Copy failed",
        description: copyError.message,
      });
    },
  });

  const effectiveMethod = methods.includes(authMethod) ? authMethod : defaultMethod;

  const resetForm = () => {
    setLabel("");
    setAuthMethod(defaultMethod);
    setApiKey("");
    setTokenSnapshotJson("");
    setSourceProfilePath("");
    setActivate(false);
    setError(null);
    setGuidance(null);
    setValidationMessage(null);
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

    onAdded?.();
    // Clear sensitive inputs immediately after submission.
    setApiKey("");
    setTokenSnapshotJson("");

    if (result.value.loginInstruction) {
      setGuidance({
        account: result.value.account,
        loginInstruction: result.value.loginInstruction,
      });
      return;
    }

    toastManager.add({
      type: "success",
      title: zh ? "已添加账号" : "Account added",
      description: trimmedLabel,
    });
    handleOpenChange(false);
  };

  const handleValidateCreated = async () => {
    if (!guidance) return;
    setValidating(true);
    setValidationMessage(null);
    const result = await actions.validateAccount({
      instanceId,
      accountId: guidance.account.id,
    });
    setValidating(false);
    if (result._tag === "Failure") {
      setValidationMessage({
        ok: false,
        text: extractAccountCommandError(
          result.cause,
          zh ? "校验失败。" : "Validation request failed.",
        ),
      });
      return;
    }
    setValidationMessage({
      ok: result.value.valid,
      text: result.value.valid
        ? zh
          ? "凭据校验通过，该账号已就绪。"
          : "Credentials validated. Account is ready."
        : (result.value.reason ??
          (zh ? "尚未检测到有效登录凭据，请先执行上方命令。" : "Credentials not detected yet.")),
    });
  };

  const fullLoginCommand = guidance ? formatLoginInstructionCommand(guidance.loginInstruction) : "";

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {guidance
              ? zh
                ? "完成 CLI 隔离登录"
                : "Complete Isolated CLI Sign-In"
              : zh
                ? `添加账号 · ${instanceDisplayName}`
                : `Add Account · ${instanceDisplayName}`}
          </DialogTitle>
          <DialogDescription>
            {guidance
              ? zh
                ? "隔离槽位已创建。请在终端运行下方命令完成登录，不会影响本机默认全局配置。"
                : "The isolated account slot is ready. Run the command below in a terminal to sign in without touching global config."
              : zh
                ? "为当前 Provider 实例新增独立账号，凭据采用 AEAD 加密或隔离目录保存，不会回显明文密钥。"
                : "Add an isolated account to this provider instance. Credentials are stored encrypted or in an isolated slot and never echoed back."}
          </DialogDescription>
        </DialogHeader>

        {guidance ? (
          <>
            <DialogPanel>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="success">
                  <CheckCircle2Icon className="size-3" />
                  {zh ? "槽位已就绪" : "Slot ready"}
                </Badge>
                <span className="text-sm font-medium text-foreground">
                  {guidance.account.label}
                </span>
                <code className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                  {guidance.account.id}
                </code>
              </div>

              <div className="space-y-1.5">
                <Label>{zh ? "CLI 登录命令" : "CLI Login Command"}</Label>
                <div className="flex items-start gap-2 rounded-lg border border-border/80 bg-muted/50 p-2.5">
                  <TerminalIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <code
                    data-testid="account-login-command"
                    className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed text-foreground"
                  >
                    {fullLoginCommand}
                  </code>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="shrink-0"
                    onClick={() => copyToClipboard(fullLoginCommand, undefined)}
                  >
                    <CopyIcon className="size-3" />
                    {zh ? "复制" : "Copy"}
                  </Button>
                </div>
              </div>

              {guidance.account.profilePath ? (
                <div className="space-y-1">
                  <Label>{zh ? "隔离槽位目录" : "Isolated Slot Path"}</Label>
                  <code className="block break-all rounded-md border border-border/60 bg-muted/30 px-2.5 py-1.5 font-mono text-2xs text-muted-foreground">
                    {guidance.account.profilePath}
                  </code>
                </div>
              ) : null}

              {Object.keys(guidance.loginInstruction.environmentOverrides).length > 0 ? (
                <div className="space-y-1">
                  <Label>{zh ? "隔离环境变量" : "Isolation Environment"}</Label>
                  <div className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-2 font-mono text-2xs text-muted-foreground">
                    {Object.entries(guidance.loginInstruction.environmentOverrides).map(
                      ([envKey, envValue]) => (
                        <div key={envKey} className="break-all">
                          <span className="text-foreground">{envKey}</span>={envValue || '""'}
                        </div>
                      ),
                    )}
                  </div>
                </div>
              ) : null}

              {guidance.loginInstruction.note ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {guidance.loginInstruction.note}
                </p>
              ) : null}

              {validationMessage ? (
                <Alert variant={validationMessage.ok ? "info" : "warning"}>
                  <AlertTitle>
                    {validationMessage.ok
                      ? zh
                        ? "校验通过"
                        : "Validation succeeded"
                      : zh
                        ? "等待完成登录"
                        : "Waiting for sign-in"}
                  </AlertTitle>
                  <AlertDescription>{validationMessage.text}</AlertDescription>
                </Alert>
              ) : null}
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={validating}
                onClick={() => void handleValidateCreated()}
              >
                {validating ? <Spinner /> : <ShieldCheckIcon className="size-3.5" />}
                {zh ? "立即校验" : "Validate now"}
              </Button>
              <DialogAction type="button" onClick={() => handleOpenChange(false)}>
                {zh ? "完成" : "Done"}
              </DialogAction>
            </DialogFooter>
          </>
        ) : (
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
                  placeholder={
                    zh ? "例如：工作账号 / 备用账号 #2" : "e.g. Work Account / Backup #2"
                  }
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
                        {formatAuthMethodLabel(method, locale)}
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
                    {zh ? "受管配置目录路径" : "Managed Profile Directory Path"}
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
                    {zh
                      ? "请填写已独立登录的隔离目录。系统会阻止绑定 ~/.codex、~/.claude 等全局默认目录以保护本机配置。"
                      : "Specify a dedicated profile directory. Global defaults (~/.codex, ~/.claude) are protected and rejected."}
                  </p>
                </div>
              ) : null}

              {effectiveMethod === "oauth" ||
              effectiveMethod === "device-code" ||
              effectiveMethod === "cli-managed" ? (
                <Alert variant="info">
                  <AlertTitle>
                    {zh
                      ? "将生成隔离登录槽位与 CLI 登录指引"
                      : "Creates an isolated CLI login slot"}
                  </AlertTitle>
                  <AlertDescription>
                    {zh
                      ? "提交后将创建独立槽位目录，并展示带隔离环境变量的登录命令（不会修改全局配置）。"
                      : "Submitting creates an isolated slot directory and returns the exact CLI sign-in command with isolation environment overrides."}
                  </AlertDescription>
                </Alert>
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
        )}
      </DialogPopup>
    </Dialog>
  );
}
