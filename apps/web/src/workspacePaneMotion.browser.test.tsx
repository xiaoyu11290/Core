import { useState } from "react";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../test/render";
import { __setClientSettingsForTests } from "./hooks/useSettings";
import { useWorkspacePaneMotion } from "./workspacePaneMotion";

function Workspace() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState("first");
  const prepare = useWorkspacePaneMotion(container, thread);
  return (
    <>
      <button
        onClick={() => {
          prepare(open ? "collapse" : "restore", "file");
          setOpen(!open);
        }}
      >
        Toggle pane
      </button>
      <button onClick={() => setOpen(!open)}>Automatic reflow</button>
      <button
        onClick={() => {
          prepare(open ? "collapse" : "restore", "file");
          setOpen(!open);
          setThread("other");
        }}
      >
        Switch owner
      </button>
      <div ref={setContainer} style={{ display: "flex", width: 800 }}>
        <div data-workspace-motion-pane="main" style={{ flex: 1 }}>
          Main
        </div>
        <div hidden={!open} data-workspace-motion-pane="file" style={{ width: 280 }}>
          File
        </div>
      </div>
    </>
  );
}

it("animates deliberate changes only within their own workspace, not automatic reflow or explicit off", async () => {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, panelAnimationDurationMs: 175 });
  using animations = vi.spyOn(Element.prototype, "animate");
  await using screen = await render(<Workspace />, { router: false });
  const toggle = screen.getByRole("button", { name: "Toggle pane" });
  await toggle.click();
  const file = screen.container.querySelector("[data-workspace-motion-pane=file]");
  expect(animations.mock.contexts).toContain(file);
  animations.mockClear();
  await toggle.click();
  expect(animations.mock.contexts).not.toContain(
    screen.container.querySelector("[data-workspace-motion-pane=main]"),
  );
  animations.mockClear();
  await screen.getByRole("button", { name: "Automatic reflow" }).click();
  await screen.getByRole("button", { name: "Switch owner" }).click();
  await act(() =>
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, panelAnimationDurationMs: 0 }),
  );
  await toggle.click();
  expect(animations).not.toHaveBeenCalled();
});
