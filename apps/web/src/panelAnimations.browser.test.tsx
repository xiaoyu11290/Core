import { expect, it } from "vite-plus/test";
import { render } from "../test/render";
import { usePanelPresence } from "./panelAnimations";

function Panel({ scope, open }: { scope: string; open: boolean }) {
  const panel = usePanelPresence(open, open ? scope : null, true, scope, 300);
  return panel.present ? <aside>{panel.value}</aside> : null;
}

it("discards a closing panel when navigation leaves its thread", async () => {
  await using screen = await render(<Panel scope="first" open />);
  await screen.rerender(<Panel scope="first" open={false} />);
  await screen.rerender(<Panel scope="second" open={false} />);
  await screen.rerender(<Panel scope="first" open={false} />);
  expect(screen.getByRole("complementary").query()).toBeNull();
  await screen.rerender(<Panel scope="first" open />);
  await expect.element(screen.getByRole("complementary")).toHaveTextContent("first");
});
