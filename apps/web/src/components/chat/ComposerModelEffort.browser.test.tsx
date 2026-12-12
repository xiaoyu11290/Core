import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import {
  ComposerModelOptionsColumn,
  describeComposerEffort,
  ComposerEffortLevels,
} from "./ComposerModelEffort";
import type { TraitsSelectionInput } from "./TraitsPicker";

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Column() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = traitsInput(options, (next) => setOptions(next ?? []));
  const { detail } = describeComposerEffort(traits);
  return (
    <>
      <output aria-label="Model summary">{detail}</output>
      <div data-model-picker-effort>
        <ComposerEffortLevels traits={traits} />
        <ComposerModelOptionsColumn traits={traits} />
      </div>
    </>
  );
}

it("sends the advertised persistent effort and can reset it without changing speed", async () => {
  const change = vi.fn();
  const input = {
    ...traitsInput([{ id: "serviceTier", value: "priority" }], change),
    provider: ProviderDriverKind.make("codex"),
    instanceId: ProviderInstanceId.make("codex"),
    model: "example",
    models: [
      {
        slug: "example",
        name: "Example",
        isCustom: false,
        capabilities: createModelCapabilities({
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              currentValue: "medium",
              options: [
                { id: "medium", label: "Medium", isDefault: true },
                { id: "persistent", label: "Persistent" },
              ],
            },
            {
              id: "serviceTier",
              label: "Speed",
              type: "select",
              options: [
                { id: "default", label: "Standard" },
                { id: "priority", label: "Fast" },
              ],
            },
          ],
        }),
      },
    ],
  } satisfies TraitsSelectionInput;
  await using screen = await render(<ComposerEffortLevels traits={input} />);
  const slider = page.getByRole("slider", { name: "Reasoning" });
  slider.element().focus();
  await userEvent.keyboard("{End}");
  const saved = change.mock.calls[0]![0] as ReadonlyArray<ProviderOptionSelection>;
  expect(saved).toContainEqual({ id: "reasoningEffort", value: "persistent" });
  expect(saved).toContainEqual({ id: "serviceTier", value: "priority" });
  await screen.rerender(<ComposerEffortLevels traits={{ ...input, modelOptions: saved }} />);
  await expect.element(slider).toHaveAccessibleDescription(/more quota/);
  await page.getByRole("button", { name: "Reset reasoning effort" }).click();
  expect(change.mock.calls.at(-1)![0]).not.toContainEqual({
    id: "reasoningEffort",
    value: "persistent",
  });
  expect(change.mock.calls.at(-1)![0]).toContainEqual({ id: "serviceTier", value: "priority" });
});

it("edits reasoning and other provider options in one model picker", async () => {
  await using screen = await render(<Column />, { router: false }); // no routes involved
  const slider = page.getByRole("slider", { name: "Thinking" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  expect(slider.element().closest("section")!.hasAttribute("data-highest-effort")).toBe(false);
  await expect.element(slider).toHaveAttribute("max", "2");
  slider.element().focus();
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  expect(slider.element().closest("section")!.hasAttribute("data-highest-effort")).toBe(true);
  await userEvent.keyboard("{ArrowLeft}{Home}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
  expect(slider.element().closest("section")!.hasAttribute("data-highest-effort")).toBe(false);
  await userEvent.click(page.getByRole("button", { name: "Reset reasoning effort" }));
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  await expect.element(screen.getByRole("radio", { name: "Plan" })).not.toBeInTheDocument();
  const speed = page.getByRole("button", { name: "Speed: Standard" });
  speed.element().focus();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("menuitemradio", { name: "Standard" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await expect.element(speed).toHaveFocus();

  await expect
    .element(screen.getByRole("status", { name: "Model summary" }))
    .toHaveTextContent("Medium · Standard");
  const advanced = screen.getByRole("button", { name: "Advanced runtime options" });
  await expect.element(advanced).toHaveAttribute("aria-expanded", "false");
  await expect
    .element(screen.getByRole("switch", { name: "Auto-approve tools" }))
    .not.toBeInTheDocument();
  await userEvent.click(advanced);
  await expect.element(advanced).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(screen.getByText("Auto-approve tools"));
  await expect
    .element(screen.getByRole("switch", { name: "Auto-approve tools" }))
    .toHaveAttribute("aria-checked", "true");

  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it("follows the pointer between marked effort levels, catches nearby and saves once on release", async () => {
  const save = vi.fn<(options: ReadonlyArray<ProviderOptionSelection> | undefined) => void>();
  await using screen = await render(<ComposerEffortLevels traits={traitsInput([], save)} />, {
    router: false,
  });
  const slider = screen.getByRole("slider", { name: "Thinking" });
  await userEvent.hover(slider);
  const input = slider.element() as HTMLInputElement;
  const fill = input.parentElement!.querySelector(".core-effort-fill")!;
  const marks = Array.from(input.list?.options ?? []);
  expect(marks.map((mark) => mark.value)).toEqual(["0", "1", "2"]);
  const bounds = input.getBoundingClientRect();
  const frame = window.frameElement?.getBoundingClientRect();
  const pointer = (type: "mousePressed" | "mouseMoved" | "mouseReleased", fraction: number) =>
    cdp().send("Input.dispatchMouseEvent", {
      type,
      x: (frame?.left ?? 0) + bounds.left + bounds.width * fraction,
      y: (frame?.top ?? 0) + bounds.top + bounds.height / 2,
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount: 1,
    });

  await pointer("mousePressed", 0.5);
  try {
    for (const [index, mark] of marks.entries()) {
      const dot = mark.getBoundingClientRect();
      expect(dot.width).toBeGreaterThan(0);
      const center = dot.left + dot.width / 2;
      const inward = index === marks.length - 1 ? -1 : 1;
      await pointer("mouseMoved", (center - bounds.left + 2 * inward) / bounds.width);
      expect(input.valueAsNumber).toBe(index);
      expect(Math.abs(fill.getBoundingClientRect().right - center)).toBeLessThan(1);
      const outside = center + 8 * inward;
      await pointer("mouseMoved", (outside - bounds.left) / bounds.width);
      expect(Math.abs(fill.getBoundingClientRect().right - outside)).toBeLessThan(1);
    }
    for (const [fraction, level] of [
      [0.59, "Medium"],
      [0.84, "High"],
      [0.18, "Low"],
      [0.86, "High"],
    ] as const) {
      await pointer("mouseMoved", fraction);
      const cursorX = bounds.left + bounds.width * fraction;
      expect(input.valueAsNumber).not.toBe(Math.round(input.valueAsNumber));
      expect(Math.abs(fill.getBoundingClientRect().right - cursorX)).toBeLessThan(2);
      await expect.element(slider).toHaveAttribute("aria-valuetext", level);
    }
    expect(save).not.toHaveBeenCalled();
  } finally {
    await pointer("mouseReleased", 0.86);
  }
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0]![0]).toContainEqual({ id: "thought_level", value: "high" });
});

function SpeedPicker({ ultrafast }: { ultrafast: boolean }) {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const base = traitsInput(options, (next) => setOptions(next ?? []));
  const descriptors = models[0]!.capabilities!.optionDescriptors!;
  const speed = {
    id: "serviceTier",
    label: "Speed",
    type: "select" as const,
    currentValue: "default",
    options: [
      { id: "default", label: "Standard" },
      { id: "priority", label: "Fast" },
      ...(ultrafast ? [{ id: "ultrafast", label: "Ultrafast" }] : []),
    ],
  };
  return (
    <>
      <ComposerEffortLevels
        traits={{
          ...base,
          models: [
            {
              ...models[0]!,
              capabilities: createModelCapabilities({
                optionDescriptors: [descriptors[1]!, speed],
              }),
            },
          ],
        }}
      />
      <output>{JSON.stringify(options)}</output>
    </>
  );
}
it("toggles a two-speed model immediately and writes its provider tier", async () => {
  await using screen = await render(<SpeedPicker ultrafast={false} />, { router: false });
  await userEvent.click(page.getByRole("button", { name: "Speed · Standard" }));
  await expect
    .element(page.getByRole("button", { name: "Speed · Fast" }))
    .toHaveAttribute("aria-pressed", "true");
  expect(JSON.parse(screen.getByRole("status").element().textContent ?? "[]")).toContainEqual({
    id: "serviceTier",
    value: "priority",
  });
  await userEvent.click(page.getByRole("button", { name: "Speed · Fast" }));
  await expect
    .element(page.getByRole("button", { name: "Speed · Standard" }))
    .toHaveAttribute("aria-pressed", "false");
});
it("opens the speed menu only for a model with additional tiers", async () => {
  await using screen = await render(<SpeedPicker ultrafast />, { router: false });
  await userEvent.click(page.getByRole("button", { name: "Speed · Standard" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Ultrafast" }));
  await expect.element(page.getByRole("button", { name: "Speed · Ultrafast" })).toBeVisible();
  expect(JSON.parse(screen.getByRole("status").element().textContent ?? "[]")).toContainEqual({
    id: "serviceTier",
    value: "ultrafast",
  });
});
