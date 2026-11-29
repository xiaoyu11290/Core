import { useI18n } from "~/i18n/WebI18nContext";
import { cn } from "~/lib/utils";

import { CommandBlock } from "./CommandBlock";

export function InstallT3Commands({
  command,
  className,
}: {
  readonly command: string;
  readonly className?: string;
}) {
  const { locale } = useI18n();
  return (
    <div className={cn("space-y-2", className)}>
      <a
        href="https://github.com/xiaoyu11290/Core/releases"
        target="_blank"
        rel="noreferrer noopener"
        className="text-sm underline"
      >
        {locale === "zh-CN" ? "下载 Core" : "Download Core"}
      </a>
      <p className="text-xs text-muted-foreground">
        {locale === "zh-CN"
          ? "在 Core 设置中安装 t3 命令后运行"
          : "Install the t3 command in Core settings, then run"}
      </p>
      <CommandBlock command={command} />
    </div>
  );
}
