import { useNavigate } from "@tanstack/react-router";
import { SHARED_PLUGIN_NAMES, type EnvironmentId, type SharedPluginId } from "@t3tools/contracts";
import { Settings2Icon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  connectionLabel,
  describePlugin,
  PlatformIcon,
  PluginLoadState,
  usePluginCatalog,
} from "./pluginCatalog";
import { PluginSearch } from "./PluginSearch";

export default function SharedPluginPicker({
  environmentId,
  close,
  insert,
}: {
  environmentId: EnvironmentId;
  close: () => void;
  insert: (text: string) => void;
}) {
  const { locale, t } = useI18n();
  const zh = locale === "zh-CN";
  const navigate = useNavigate();
  const state = usePluginCatalog(environmentId);
  const { catalog } = state;
  const [selected, setSelected] = useState<SharedPluginId>();
  const enabled = catalog?.plugins.filter((plugin) => plugin.access !== "off") ?? [];
  const active = enabled.find((p) => p.id === selected) ?? enabled[0];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{t("corePlugins.shared")}</DialogTitle>
          <DialogDescription>
            {zh
              ? "先预览，再把所选结果加入草稿。所有模型都能阅读。"
              : "Preview results and add selected items to the draft for any model."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <PluginLoadState state={state} />
          {catalog &&
            (active ? (
              <>
                <div className="space-y-2">
                  <Select
                    value={active.id}
                    onValueChange={(value) => {
                      if (value) setSelected(value);
                    }}
                  >
                    <SelectTrigger aria-label={zh ? "选择插件" : "Choose a plugin"}>
                      <SelectValue>
                        <span className="flex items-center gap-2">
                          <PlatformIcon id={active.id} />
                          {SHARED_PLUGIN_NAMES[active.id]}
                        </span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {enabled.map((plugin) => (
                        <SelectItem key={plugin.id} value={plugin.id}>
                          <PlatformIcon id={plugin.id} />
                          {SHARED_PLUGIN_NAMES[plugin.id]}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {connectionLabel(active, zh)} · {describePlugin(active.id, zh)}
                  </p>
                </div>
                <PluginSearch
                  key={active.revision}
                  environmentId={environmentId}
                  plugin={active}
                  insert={(text) => {
                    insert(text);
                    close();
                  }}
                />
              </>
            ) : (
              <p className="text-sm">
                {zh
                  ? "还没有启用共享插件。可以先试试免登录的 arXiv 或城市天气。"
                  : "Try arXiv or weather in Manage plugins. Both work without signing in."}
              </p>
            ))}
          {state.allowed && (
            <Button
              size="sm"
              variant="ghost-muted"
              onClick={() => {
                close();
                void navigate({ to: "/settings/plugins", search: { machine: environmentId } });
              }}
            >
              <Settings2Icon />
              {zh ? "管理插件" : "Manage plugins"}
            </Button>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
