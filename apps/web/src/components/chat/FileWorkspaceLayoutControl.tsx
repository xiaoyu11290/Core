import { PanelsTopLeftIcon } from "lucide-react";
import { useI18n } from "~/i18n/WebI18nContext";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import type { FileWorkspaceFocus, FileWorkspaceWidth } from "./fileWorkspaceLayout";

export function FileWorkspaceLayoutControl(props: {
  child: boolean;
  preview: boolean;
  width: FileWorkspaceWidth;
  focus: FileWorkspaceFocus;
  setFocus: (value: FileWorkspaceFocus) => void;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const label = zh ? "面板布局" : "Panel layout";
  const documentLabel = props.preview ? (zh ? "预览" : "preview") : zh ? "文件" : "file";
  const choices: [FileWorkspaceFocus, string][] = [
    ["auto", zh ? "自适应分栏" : "Automatic split"],
    ["main", zh ? "只看主对话" : "Focus main chat"],
  ];
  if (props.child) choices.push(["discussion", zh ? "只看子对话" : "Focus side chat"]);
  choices.push(["file", zh ? "只看" + documentLabel : "Focus " + documentLabel]);
  if (props.child && props.width !== "compact") {
    choices.push(
      ["main-discussion", zh ? "主对话 + 子对话" : "Main chat + side chat"],
      ["main-file", (zh ? "主对话 + " : "Main chat + ") + documentLabel],
      ["discussion-file", (zh ? "子对话 + " : "Side chat + ") + documentLabel],
    );
  }
  return (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="icon-sm" title={label} aria-label={label} />}
      >
        <PanelsTopLeftIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={props.width === "compact" && props.focus.includes("-") ? (props.focus === "main-discussion" ? "discussion" : "file") : props.focus}
          onValueChange={(value) => {
            const choice = choices.find(([id]) => id === value);
            if (choice) props.setFocus(choice[0]);
          }}
        >
          {choices.map(([id, title]) => (
            <MenuRadioItem key={id} closeOnClick value={id}>
              {title}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
