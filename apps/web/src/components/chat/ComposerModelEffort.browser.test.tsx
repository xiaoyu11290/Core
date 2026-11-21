import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerEffortColumn, describeComposerEffort } from "./ComposerModelEffort";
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
  return (
    <>
      <div data-model-picker-effort>
        <ComposerEffortColumn traits={traits} />
      </div>
      <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>
    </>
  );
}

it("draws an agent's reasoning as bars and keeps its mode out of the levels", async () => {
  await using screen = await render(<Column />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");

  const slider = screen.getByRole("slider", { name: "Thinking" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  await expect.element(slider).toHaveAttribute("max", "2");
  await userEvent.tab();
  await expect.element(slider).toHaveFocus();
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.keyboard("{ArrowLeft}{Home}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
  await userEvent.click(screen.getByRole("button", { name: "Reset reasoning effort" }));
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  await expect.element(screen.getByRole("radio", { name: "Plan" })).not.toBeInTheDocument();
  const speed = screen.getByRole("button", { name: "Speed: Standard" });
  speed.element().focus();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("menuitemradio", { name: "Standard" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await expect.element(speed).toHaveFocus();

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
      <ComposerEffortColumn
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
  await userEvent.click(screen.getByRole("button", { name: "Speed · Standard" }));
  await expect
    .element(screen.getByRole("button", { name: "Speed · Fast" }))
    .toHaveAttribute("aria-pressed", "true");
  expect(JSON.parse(screen.getByRole("status").element().textContent ?? "[]")).toContainEqual({
    id: "serviceTier",
    value: "priority",
  });
  await userEvent.click(screen.getByRole("button", { name: "Speed · Fast" }));
  await expect
    .element(screen.getByRole("button", { name: "Speed · Standard" }))
    .toHaveAttribute("aria-pressed", "false");
});
it("opens the speed menu only for a model with additional tiers", async () => {
  await using screen = await render(<SpeedPicker ultrafast />, { router: false });
  await userEvent.click(screen.getByRole("button", { name: "Speed · Standard" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Ultrafast" }));
  await expect.element(screen.getByRole("button", { name: "Speed · Ultrafast" })).toBeVisible();
  expect(JSON.parse(screen.getByRole("status").element().textContent ?? "[]")).toContainEqual({
    id: "serviceTier",
    value: "ultrafast",
  });
});
