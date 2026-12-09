import { expect, it, vi } from "vite-plus/test";

import { START_PICK_CHANNEL } from "./GuestProtocol.ts";
import "./PickPreload.ts";

const ipcListeners = vi.hoisted(() => new Map<string, Array<(...args: unknown[]) => void>>());

vi.mock("electron", () => ({
  ipcRenderer: {
    on: (channel: string, listener: (...args: unknown[]) => void) => {
      ipcListeners.set(channel, [...(ipcListeners.get(channel) ?? []), listener]);
    },
    off: () => {},
    send: () => {},
    invoke: async () => undefined,
  },
}));

vi.mock("react-grab/primitives", () => ({ getElementContext: async () => null }));

const startAnnotation = (): ShadowRoot => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  using attachShadow = vi.spyOn(Element.prototype, "attachShadow");
  for (const listener of ipcListeners.get(START_PICK_CHANNEL) ?? []) listener({}, undefined, false);
  const shadowRoot = attachShadow.mock.results[0]?.value;
  if (!(shadowRoot instanceof ShadowRoot)) throw new Error("annotation overlay did not start");
  return shadowRoot;
};

it("switches tools from the keyboard after a toolbar button is clicked", () => {
  const shadowRoot = startAnnotation();
  const region = Array.from(shadowRoot.querySelectorAll("button")).find(
    (button) => button.textContent === "Region",
  );
  if (!region) throw new Error("Region toolbar button not found");

  region.focus();
  region.click();
  expect(document.documentElement.getAttribute("data-t3code-annotation-tool")).toBe("marquee");

  region.dispatchEvent(new KeyboardEvent("keydown", { key: "v", bubbles: true, composed: true }));

  expect(
    document.documentElement.getAttribute("data-t3code-annotation-tool"),
    "V should switch to Select while focus is on a toolbar button",
  ).toBe("select");
});

it("keeps the tool while typing a tool key in the comment", () => {
  const shadowRoot = startAnnotation();
  const comment = shadowRoot.querySelector("textarea");
  if (!comment) throw new Error("comment textarea not found");

  comment.focus();
  comment.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true, composed: true }));

  expect(document.documentElement.getAttribute("data-t3code-annotation-tool")).toBe("select");
});

it("keeps comment keystrokes away from the page's capture-phase shortcuts", () => {
  const pageShortcut = vi.fn((event: KeyboardEvent) => event.preventDefault());
  window.addEventListener("keydown", pageShortcut, { capture: true });
  const shadowRoot = startAnnotation();
  const comment = shadowRoot.querySelector("textarea");
  if (!comment) throw new Error("comment textarea not found");

  comment.focus();
  const space = new KeyboardEvent("keydown", {
    key: " ",
    code: "Space",
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  comment.dispatchEvent(space);
  window.removeEventListener("keydown", pageShortcut, { capture: true });

  expect(pageShortcut).not.toHaveBeenCalled();
  expect(space.defaultPrevented).toBe(false);
});

it("keeps the annotation when Escape dismisses an IME candidate in the comment", () => {
  const shadowRoot = startAnnotation();
  const comment = shadowRoot.querySelector("textarea");
  if (!comment) throw new Error("comment textarea not found");

  comment.value = "draft";
  comment.focus();
  comment.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      isComposing: true,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );

  expect(shadowRoot.host.isConnected).toBe(true);
  expect(comment.value).toBe("draft");
});

it("numbers picked elements and distinguishes drawn marks as selections change", () => {
  const shadow = startAnnotation();
  const first = document.createElement("button");
  const second = document.createElement("button");
  document.body.append(first, second);
  const previous = Object.getOwnPropertyDescriptor(document, "elementsFromPoint");
  Object.defineProperty(document, "elementsFromPoint", {
    configurable: true,
    value: (x: number) => [x === 20 ? first : second],
  });
  const point = (type: string, x: number, y: number, shiftKey = false) =>
    document.body.dispatchEvent(
      new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, shiftKey }),
    );
  const choose = (text: string) => {
    const button = Array.from(shadow.querySelectorAll("button")).find(
      (node) => node.textContent === text,
    );
    if (!button) throw new Error(`Missing ${text} annotation tool`);
    button.click();
  };
  const marks = () =>
    Array.from(shadow.querySelectorAll("[data-preview-mark]"), (node) => node.textContent);
  try {
    point("pointerdown", 20, 10);
    point("pointerdown", 60, 10, true);
    expect(marks()).toEqual(["1", "2"]);
    point("pointerdown", 20, 10, true);
    expect(marks()).toEqual(["1"]);
    choose("Region");
    point("pointerdown", 110, 100);
    point("pointerup", 160, 150);
    choose("Draw");
    point("pointerdown", 200, 100);
    point("pointermove", 250, 150);
    point("pointerup", 250, 150);
    expect(marks()).toEqual(["1", "R1", "D1"]);
    choose("Erase");
    point("pointerdown", 125, 125);
    expect(marks()).toEqual(["1", "D1"]);
  } finally {
    first.remove();
    second.remove();
    if (previous) Object.defineProperty(document, "elementsFromPoint", previous);
    else Reflect.deleteProperty(document, "elementsFromPoint");
  }
});
