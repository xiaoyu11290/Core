import { PanelsTopLeftIcon } from "lucide-react";
import { useI18n } from "~/i18n/WebI18nContext";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import type { FileWorkspaceFocus } from "./fileWorkspaceLayout";

export function FileWorkspaceLayoutControl(props: {
  child: boolean;
  preview: boolean;
  focus: FileWorkspaceFocus;
  setFocus: (value: FileWorkspaceFocus) => void;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const label = zh ? "面板布局" : "Panel layout";
  return (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="icon-sm" title={label} aria-label={label} />}
      >
        <PanelsTopLeftIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={props.focus}
          onValueChange={(value) => {
            if (value === "auto" || value === "main" || value === "discussion" || value === "file")
              props.setFocus(value);
          }}
        >
          <MenuRadioItem closeOnClick value="auto">
            {zh ? "自适应分栏" : "Automatic split"}
          </MenuRadioItem>
          <MenuRadioItem closeOnClick value="main">
            {zh ? "只看主对话" : "Focus main chat"}
          </MenuRadioItem>
          {props.child && (
            <MenuRadioItem closeOnClick value="discussion">
              {zh ? "只看子对话" : "Focus side chat"}
            </MenuRadioItem>
          )}
          <MenuRadioItem closeOnClick value="file">
            {props.preview ? (zh ? "只看预览" : "Focus preview") : zh ? "只看文件" : "Focus file"}
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
