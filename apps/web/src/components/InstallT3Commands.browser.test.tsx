import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import type { ResolvedAppLocale } from "@t3tools/shared/appLocale";

import { render } from "../../test/render";
import { WebI18nContext } from "../i18n/WebI18nContext";
import { translateWebMessage } from "../i18n/messages";
import { InstallT3Commands } from "./InstallT3Commands";

function instructions(locale: ResolvedAppLocale, command: string) {
  return (
    <WebI18nContext
      value={{
        locale,
        appLocale: locale,
        setAppLocale: () => undefined,
        t: (key, values) => translateWebMessage(locale, key, values),
      }}
    >
      <InstallT3Commands command={command} />
    </WebI18nContext>
  );
}

it("links to Core releases and copies the unchanged connection command in either language", async () => {
  const command = "t3 connect link --host='My host {name}'";
  await using screen = await render(instructions("zh-CN", command));
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await expect
    .element(screen.getByRole("link", { name: "下载 Core" }))
    .toHaveAttribute("href", "https://github.com/xiaoyu11290/Core/releases");
  await userEvent.click(screen.getByRole("button", { name: "复制命令" }));
  await vi.waitFor(() => expect(write).toHaveBeenLastCalledWith(command));
  await screen.rerender(instructions("en", command));
  await expect
    .element(screen.getByRole("link", { name: "Download Core" }))
    .toHaveAttribute("href", "https://github.com/xiaoyu11290/Core/releases");
  await userEvent.click(screen.getByRole("button", { name: "Copy command" }));
  await vi.waitFor(() => expect(write).toHaveBeenLastCalledWith(command));
});
