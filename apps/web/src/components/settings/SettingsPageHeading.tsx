import { msg, useMessages } from "gt-react";

import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import {
  localizeSettingsSection,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
} from "./settingsSearch";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_PAGE_LABELS: Readonly<Record<string, string>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

const descriptions: Readonly<Record<string, readonly [string, string]>> = {
  "/settings/general": [
    "设置这台设备上的输入习惯、语言和操作确认。",
    "Choose how you write messages, display time and confirm actions on this device.",
  ],
  "/settings/appearance": [
    "调整主题、字体和工作区布局。",
    "Personalize the theme, typography and workspace layout.",
  ],
  "/settings/attention": [
    "选择哪些任务进展需要提醒你。",
    "Choose when to get notified about your work.",
  ],
  "/settings/core": [
    "主对话负责分工与验收，子对话执行任务。",
    "The main chat assigns and reviews work. Discussions carry it out.",
  ],
  "/settings/providers": [
    "连接 Agent，管理各自的登录账号与使用额度。",
    "Connect agents and manage their accounts and usage.",
  ],
  "/settings/models": [
    "决定哪些模型可以接任务，以及各自擅长的工作。",
    "Choose which models can take tasks and describe their strengths.",
  ],
  "/settings/projects": [
    "管理项目目录、项目说明和新对话的默认设置。",
    "Manage project folders, instructions and defaults for new chats.",
  ],
  "/settings/memory": [
    "查看项目的决定、任务成果和 Agent 文件。",
    "Review project decisions, task reports and agent files.",
  ],
  "/settings/keybindings": [
    "搜索操作名称或按键组合，修改快捷键。",
    "Find a command or key combination to edit its shortcut.",
  ],
  "/settings/voice": ["选择语音转文字的方式和输入设备。", "Configure dictation and audio input."],
};
function settingsPageLabel(pathname: string): string | null {
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  return SETTINGS_PAGE_LABELS[normalizedPathname] ?? null;
}

export function SettingsPageHeading({ pathname }: { pathname: string }) {
  const { locale } = useI18n();
  const upstreamMessages = useMessages();
  const m = (message: Parameters<typeof upstreamMessages>[0]) => {
    const text = upstreamMessages(message);
    return text == null ? text : translateWebSource(locale, text);
  };
  const sectionLabel = settingsPageLabel(pathname);

  const summary = descriptions[pathname];
  return (
    <div className="min-w-0">
      <h1
        data-settings-title=""
        tabIndex={-1}
        className="flex min-h-9 items-center text-2xl font-semibold tracking-tight text-foreground outline-none"
      >
        {Object.hasOwn(SETTINGS_SECTION_LABELS, pathname)
          ? localizeSettingsSection(
              locale,
              pathname as SettingsPath,
              sectionLabel ? (upstreamMessages(sectionLabel) ?? undefined) : undefined,
            )
          : m(sectionLabel ?? SETTINGS_LABEL)}
      </h1>
      {summary && (locale === "zh-CN" || locale === "en") && (
        <p className="mt-1 hidden text-sm leading-relaxed text-muted-foreground md:block">
          {summary[locale === "zh-CN" ? 0 : 1]}
        </p>
      )}
    </div>
  );
}
