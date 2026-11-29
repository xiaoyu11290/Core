import { useState } from "react";
import type { EnvironmentId } from "@t3tools/contracts";
import { harnessIcon, isHarnessCommand, macHarnessCommand } from "../../deepSeekHarness";
import { useServerConfigs } from "../../state/entities";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";

export function DeepSeekHarnessSetup({
  environmentId,
  environmentLabel,
  saving,
  onBack,
  onClose,
  onConnect,
}: {
  environmentId: EnvironmentId;
  environmentLabel: string;
  saving: boolean;
  onBack: () => void;
  onClose: () => void;
  onConnect: (command: string) => void;
}) {
  const os = useServerConfigs().get(environmentId)?.environment.platform.os;
  const [draft, setDraft] = useState<string | null>(null);
  const command = draft ?? (os === "darwin" ? macHarnessCommand : "dsh");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <WizardPopup>
        <WizardHeader
          title="连接 DeepSeek Harness"
          description={`运行环境 · ${environmentLabel}`}
        />
        <WizardPanel>
          <div className="flex items-center gap-3 pb-4">
            <img className="size-10" src={harnessIcon} alt="" />
            <div className="text-sm">
              由此环境安装的 DeepSeek 智能体执行项目任务。选择“账号”模型时沿用 Harness 里的登录。
            </div>
          </div>
          <label htmlFor="deepseek-harness-command" className="text-sm font-medium">
            启动程序
          </label>
          <Input
            id="deepseek-harness-command"
            value={command}
            disabled={saving}
            aria-invalid={!!draft && !isHarnessCommand(command)}
            aria-describedby="harness-command-help"
            onChange={(e) => setDraft(e.target.value)}
          />
          <p id="harness-command-help" className="pt-2 text-xs text-muted-foreground">
            填写运行环境中的 dsh 可执行文件路径。在 Windows 上也可选择 dsh.exe 或 dsh.cmd。
          </p>
        </WizardPanel>
        <WizardFooter>
          <Button size="sm" variant="outline" disabled={saving} onClick={onBack}>
            返回
          </Button>
          <Button
            size="sm"
            disabled={saving || !isHarnessCommand(command)}
            onClick={() => onConnect(command.trim())}
          >
            {saving ? "正在添加…" : "添加到 Core"}
          </Button>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
