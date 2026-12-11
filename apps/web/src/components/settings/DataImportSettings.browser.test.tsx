import { RegistryContext } from "@effect/atom-react";
import { Atom, AtomRegistry } from "effect/reactivity";
import {
  EnvironmentId,
  type AgentDataTransferInput,
  type AgentDataTransferResult,
  type NativeDataEntry,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { AppSources } from "./DataImportSettings";

type Success = { _tag: "Success"; value: AgentDataTransferResult };
const { transfer } = vi.hoisted(() => ({
  transfer: vi.fn<(request: { input: AgentDataTransferInput }) => Promise<Success>>(),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => transfer }));
vi.mock("../../state/projects", async (original) => {
  const actual = await original<typeof import("../../state/projects")>();
  return {
    ...actual,
    projectEnvironment: {
      ...actual.projectEnvironment,
      transferAgentData: { permissionAtom: () => permission },
    },
  };
});
vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => false,
}));
vi.mock("../../onboarding/useProjectScans", () => ({ useProjectScans: () => [] }));
vi.mock("../onboarding/WelcomePage", () => ({
  useProjectImport: () => ({ candidates: [] }),
}));

const environmentId = EnvironmentId.make("test-import");
const permission = Atom.make(true);
const a: NativeDataEntry = {
  id: "a".repeat(64),
  name: "A.md",
  kind: "memory",
  source: "codex",
  imported: true,
};
const b = { ...a, id: "b".repeat(64), name: "B.md" };
const pending = { ...a, id: "c".repeat(64), name: "C.md", imported: false };
function success(
  entries: readonly NativeDataEntry[],
  extras: Partial<AgentDataTransferResult> = {},
): Success {
  return { _tag: "Success", value: { entries, warnings: [], imported: 0, skipped: 0, ...extras } };
}
function queueRead() {
  const reads = new Map<string, (response: Success) => void>();
  transfer.mockImplementation(async ({ input }) => {
    if (input.action === "scan") return success([a, b, pending]);
    if (input.action === "read") return new Promise((resolve) => reads.set(input.id, resolve));
    throw Error("unexpected import");
  });
  return async (entry: NativeDataEntry) => {
    const resolve = reads.get(entry.id);
    expect(resolve).toBeDefined();
    await act(() => resolve!(success([], { body: "Contents of " + entry.name })));
  };
}
function nativeSession() {
  const registry = AtomRegistry.make();
  return {
    ui: (
      <RegistryContext.Provider value={registry}>
        <AppSources environmentId={environmentId} supported memoryOnly />
      </RegistryContext.Provider>
    ),
    setAccess: (granted: boolean) => act(() => registry.set(permission, granted)),
    [Symbol.dispose]() {
      transfer.mockReset();
      registry.dispose();
    },
  };
}

it("keeps the last selected preview when older reads finish late", async () => {
  using session = nativeSession();
  const finish = queueRead();
  await using screen = await render(session.ui);
  await screen.getByRole("button", { name: "Codex" }).click();
  await screen.getByText("View imported records").click();
  await screen.getByRole("button", { name: a.name }).click();
  await screen.getByRole("button", { name: b.name }).click();
  await finish(b);
  await finish(a);
  expect(screen.container.querySelector("pre")?.textContent).toBe("Contents of B.md");
});

it("does not reopen a collapsed source when its pending read returns", async () => {
  using session = nativeSession();
  const finish = queueRead();
  await using screen = await render(session.ui);
  const source = screen.getByRole("button", { name: "Codex" });
  await source.click();
  await screen.getByText("View imported records").click();
  await screen.getByRole("button", { name: a.name }).click();
  await source.click();
  await finish(a);
  expect(screen.container.querySelector("pre")).toBeNull();
});

it("drops previously read material when access is withdrawn and granted again", async () => {
  using session = nativeSession();
  const finish = queueRead();
  await using screen = await render(session.ui);
  await screen.getByRole("button", { name: "Codex" }).click();
  await screen.getByText("View imported records").click();
  await screen.getByRole("button", { name: a.name }).click();
  await finish(a);
  expect(screen.container.querySelector("pre")?.textContent).toBe("Contents of A.md");
  await session.setAccess(false);
  await expect.element(screen.getByText("This connection lacks import access.")).toBeVisible();
  expect(screen.container.querySelector("pre")).toBeNull();
  await session.setAccess(true);
  await expect.element(screen.getByRole("button", { name: "Codex" })).toBeVisible();
  expect(screen.container.querySelector("pre")).toBeNull();
});

it("keeps the import result when an earlier scan completes afterwards", async () => {
  using session = nativeSession();
  const old = success([a, b, pending]);
  let scanCount = 0;
  let finishScan!: (response: Success) => void;
  transfer.mockImplementation(async ({ input }) => {
    if (input.action === "scan") {
      if (++scanCount === 1) return old;
      return new Promise((resolve) => {
        finishScan = resolve;
      });
    }
    if (input.action === "import")
      return success([a, b, { ...pending, imported: true }], { imported: 1 });
    throw Error("unexpected read");
  });
  await using screen = await render(session.ui);
  await screen.getByRole("button", { name: "Codex" }).click();
  await screen.getByRole("button", { name: "Refresh" }).click();
  await screen.getByRole("button", { name: "Import", exact: true }).click();
  await expect
    .element(screen.getByRole("button", { name: "Imported", exact: true }))
    .toBeDisabled();
  await act(() => finishScan(old));
  expect(screen.container.textContent).toContain("3 records · 3 imported");
  expect(scanCount).toBe(2);
});

it("reports a rejected preview without an uncaught promise or stale content", async () => {
  using session = nativeSession();
  transfer.mockImplementation(async ({ input }) => {
    if (input.action === "scan") return success([a]);
    throw Error("offline");
  });
  await using screen = await render(session.ui);
  await screen.getByRole("button", { name: "Codex" }).click();
  await screen.getByText("View imported records").click();
  await screen.getByRole("button", { name: a.name }).click();
  await expect.element(screen.getByText("Could not read this record.")).toBeVisible();
  expect(screen.container.querySelector("pre")).toBeNull();
});

it("does not publish a delayed import after access has been withdrawn", async () => {
  using session = nativeSession();
  let finishImport!: (response: Success) => void;
  transfer.mockImplementation(async ({ input }) => {
    if (input.action === "scan") return success([pending]);
    if (input.action === "import")
      return new Promise((resolve) => {
        finishImport = resolve;
      });
    throw Error("unexpected read");
  });
  await using screen = await render(session.ui);
  await screen.getByRole("button", { name: "Codex" }).click();
  await screen.getByRole("button", { name: "Import", exact: true }).click();
  await session.setAccess(false);
  await expect.element(screen.getByText("This connection lacks import access.")).toBeVisible();
  await act(() => finishImport(success([{ ...pending, imported: true }], { imported: 1 })));
  expect(screen.container.textContent).not.toContain("Imported 1, skipped 0.");
  expect(screen.container.textContent).not.toContain("Importing…");
});
