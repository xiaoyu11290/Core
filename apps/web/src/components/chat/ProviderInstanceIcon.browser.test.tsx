import { expect, it } from "vite-plus/test";
import { ProviderDriverKind } from "@t3tools/contracts";
import { render } from "../../../test/render";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { harnessIcon } from "../../deepSeekHarness";
import codeBuddyIcon from "../../assets/codebuddy.svg";
import workBuddyIcon from "../../assets/workbuddy.svg";

it.each([
  ["deepseek-harness", harnessIcon],
  ["codebuddy", codeBuddyIcon],
  ["workbuddy", workBuddyIcon],
])("uses the bundled %s logo for historical tasks and replaces a failed image", async (id, src) => {
  await using screen = await render(
    <ProviderInstanceIcon
      driverKind={ProviderDriverKind.make("acpRegistry")}
      instanceId={id}
      acpRegistryIconUrl="https://example.invalid/stale-icon.svg"
      displayName={id}
      size="compact"
      showBadge
    />,
  );
  const image = screen.container.querySelector("img");
  expect(image?.getAttribute("src")).toBe(src);
  image!.dispatchEvent(new Event("error"));
  await expect.poll(() => screen.container.querySelector("img")).toBeNull();
  expect(screen.container.querySelector("svg")).not.toBeNull();
});
