import "~/index.css";
import {
  EnvironmentId,
  type ProjectEntry,
  ProjectId,
  ProjectListEntriesError,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { ProjectWorkspaceFiles } from "./ProjectWorkspaceFiles";

const { fileAccess, listEntries, searchEntries, projectThreads } = vi.hoisted(() => ({
  fileAccess: vi.fn(),
  listEntries: vi.fn(),
  searchEntries: vi.fn(),
  projectThreads: vi.fn(),
}));
vi.mock("~/state/filesystem", () => ({ useFilesystemReadAccess: fileAccess }));
vi.mock("~/state/entities", () => ({ useThreadShellsForProjectRefs: projectThreads }));
vi.mock("~/state/projects", () => ({ projectEnvironment: { listEntries, searchEntries } }));
vi.mock("~/state/queries", () => ({
  PROJECT_PATH_SEARCH_DEBOUNCE_MS: 120,
  useDebouncedValue: <A,>(value: A) => value,
  useProjectPathSearch: ({ cwd, query }: { cwd: string; query: string }) => ({
    entries:
      cwd === "/library" && query === "forecast"
        ? [{ path: "reports/Forecast.xlsx", kind: "file" }]
        : [],
    searchedQuery: query,
    isPending: false,
    error: null,
  }),
}));

function setup(project: string) {
  fileAccess.mockReset().mockReturnValue({ canReadFiles: true, isPending: false, error: null });
  projectThreads.mockReset().mockReturnValue([]);
  const folders = new Map<string, readonly ProjectEntry[]>([
    [
      "/project/",
      [
        { path: "Brief.docx", kind: "file" },
        { path: "references", kind: "directory" },
      ],
    ],
    ["/project/references", [{ path: "references/Results.pdf", kind: "file" }]],
    ["/library/", [{ path: "reports", kind: "directory" }]],
    ["/library/reports", [{ path: "reports/Forecast.xlsx", kind: "file" }]],
  ]);
  const read = vi.fn((folder: string) => {
    if (!folder.endsWith("/[index]")) return folders.get(folder);
    const prefix = folder.slice(0, -"[index]".length);
    return [...folders.entries()].flatMap(([key, entries]) =>
      key.startsWith(prefix) ? entries : [],
    );
  });
  const truncatedFolders = new Set<string>();
  const query = Atom.family((folder: string) =>
    Atom.make(
      Effect.suspend(() => {
        const entries = read(folder);
        return entries
          ? Effect.succeed({ entries, truncated: truncatedFolders.has(folder) })
          : Effect.fail(
              new ProjectListEntriesError({ cwd: folder, failure: "directory_list_failed" }),
            );
      }),
    ),
  );
  listEntries
    .mockReset()
    .mockImplementation(({ input }) => query(`${input.cwd}/${input.directoryPath ?? "[index]"}`));
  searchEntries.mockReset();
  return {
    folders,
    truncatedFolders,
    read,
    projectId: ProjectId.make(project),
    projectName: "Research",
    workspaceRoot: "/project",
    threadRef: { environmentId: EnvironmentId.make(project), threadId: ThreadId.make("first") },
    additionalFolders: ["/library"],
    onOpenFile: vi.fn(),
    onManageFolders: vi.fn(),
  };
}

it("discovers newly created output folders and updates their expanded contents while retaining source files", async () => {
  const { folders, read, ...props } = setup("workspace-generated");
  // Mount the live refresh clock at the same time as its interval.
  using _timers = fakeTimers({ now: 1_000_000 });
  await using screen = await render(<ProjectWorkspaceFiles {...props} view="context" />);
  const sources = screen.getByRole("region", { name: "Source files" });
  const generated = screen.getByRole("region", { name: "Generated files" });
  await expect.element(generated.getByText("No generated files yet.")).toBeVisible();
  await sources.getByRole("button", { name: "references", exact: true }).click();
  await sources.getByRole("button", { name: "Results.pdf", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenLastCalledWith("references/Results.pdf");
  expect(read).not.toHaveBeenCalledWith("/project/artifacts");

  folders.set("/project/", [
    ...folders.get("/project/")!,
    { path: "artifacts", kind: "directory" },
  ]);
  folders.set("/project/artifacts", [{ path: "artifacts/figures", kind: "directory" }]);
  folders.set("/project/artifacts/figures", []);
  await screen.rerender(
    <ProjectWorkspaceFiles {...props} view="context" workspaceMutationId="agent-created-figures" />,
  );
  await generated.getByRole("button", { name: "figures", exact: true }).click();
  await expect.element(generated.getByText("This folder is empty.")).toBeVisible();
  expect(sources.getByText("figures", { exact: true }).elements()).toHaveLength(0);
  expect(sources.getByText("artifacts", { exact: true }).elements()).toHaveLength(0);
  expect(generated.getByText("Results.pdf", { exact: true }).elements()).toHaveLength(0);

  folders.set("/project/artifacts/figures", [
    { path: "artifacts/figures/Table.xlsx", kind: "file" },
  ]);
  await act(() => vi.advanceTimersByTime(30_000));
  await generated.getByRole("button", { name: "Table.xlsx", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenLastCalledWith("artifacts/figures/Table.xlsx");
  await generated.getByRole("button", { name: /Pin to custom views.*Table.xlsx/ }).click();
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="context" visible={false} />);
  const readsWhileHidden = read.mock.calls.length;
  await act(() => vi.advanceTimersByTime(60_000));
  expect(read).toHaveBeenCalledTimes(readsWhileHidden);
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="views" />);
  await screen.getByRole("button", { name: "Table.xlsx", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenLastCalledWith("artifacts/figures/Table.xlsx");
});

it("exposes a project worker's checkout outputs once and keeps linked reference folders as sources", async () => {
  const { folders, read, ...props } = setup("workspace-worktree");
  projectThreads.mockReturnValue([
    { worktreePath: "/checkouts/worker", latestRun: null },
    { worktreePath: "/checkouts/worker/", latestRun: null },
    { worktreePath: "/checkouts/removed", deletedAt: "2026-01-01", latestRun: null },
  ]);
  folders.set("/checkouts/worker/", [{ path: "artifacts", kind: "directory" }]);
  folders.set("/checkouts/worker/artifacts", [{ path: "artifacts/Summary.pdf", kind: "file" }]);
  folders.set("/library/", [{ path: "artifacts", kind: "directory" }]);
  folders.set("/library/artifacts", [{ path: "artifacts/Reference.docx", kind: "file" }]);
  await using screen = await render(<ProjectWorkspaceFiles {...props} view="context" />);
  const generated = screen.getByRole("region", { name: "Generated files" });
  expect(generated.getByRole("button", { name: "removed", exact: true }).elements()).toHaveLength(
    0,
  );
  expect(read).not.toHaveBeenCalledWith("/checkouts/worker/");
  await generated.getByRole("button", { name: "worker", exact: true }).click();
  await generated.getByRole("button", { name: "Summary.pdf", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenLastCalledWith("/checkouts/worker/artifacts/Summary.pdf");
  await generated.getByRole("button", { name: /Pin to custom views.*Summary.pdf/ }).click();
  const sources = screen.getByRole("region", { name: "Source files" });
  await sources.getByRole("button", { name: "Manage project folders", exact: true }).click();
  expect(props.onManageFolders).toHaveBeenCalledOnce();
  await sources.getByRole("button", { name: "library", exact: true }).click();
  await sources.getByRole("button", { name: "artifacts", exact: true }).click();
  await sources.getByRole("button", { name: "Reference.docx", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenLastCalledWith("/library/artifacts/Reference.docx");
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="views" />);
  await screen.getByRole("button", { name: "Summary.pdf", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenLastCalledWith("/checkouts/worker/artifacts/Summary.pdf");
  await screen.rerender(
    <ProjectWorkspaceFiles
      {...props}
      workspaceRoot="/checkouts/worker"
      projectRoot="/project"
      view="views"
    />,
  );
  await screen.getByRole("button", { name: "Summary.pdf", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenLastCalledWith("artifacts/Summary.pdf");
  expect(read).not.toHaveBeenCalledWith("/project/artifacts");
});

it("keeps pins across project chats, isolates other projects and environments, and supports removal", async () => {
  const props = setup("workspace-primary");
  await using screen = await render(<ProjectWorkspaceFiles {...props} view="context" />);
  await screen.getByRole("button", { name: /Pin to custom views.*Brief.docx/ }).click();

  const secondChat = { ...props.threadRef, threadId: ThreadId.make("second") };
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="views" threadRef={secondChat} />);
  await screen.getByRole("button", { name: "Brief.docx", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenCalledWith("Brief.docx");

  await screen.rerender(
    <ProjectWorkspaceFiles {...props} view="views" projectId={ProjectId.make("workspace-other")} />,
  );
  await expect.element(screen.getByText("No custom views yet")).toBeVisible();
  await screen.rerender(
    <ProjectWorkspaceFiles
      {...props}
      view="views"
      threadRef={{ ...secondChat, environmentId: EnvironmentId.make("other") }}
    />,
  );
  await expect.element(screen.getByText("No custom views yet")).toBeVisible();

  fileAccess.mockReturnValue({ canReadFiles: false, isPending: false, error: null });
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="views" />);
  await expect.element(screen.getByText("This connection cannot read host files.")).toBeVisible();
  expect(screen.getByText("Brief.docx").elements()).toHaveLength(0);

  fileAccess.mockReturnValue({ canReadFiles: true, isPending: false, error: null });
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="views" />);
  await screen.getByRole("button", { name: /Remove from custom views.*Brief.docx/ }).click();
  await expect.element(screen.getByText("No custom views yet")).toBeVisible();
});

it("pins nested files from a linked source and stops exposing them when that source is removed", async () => {
  const props = setup("workspace-linked");
  await using screen = await render(<ProjectWorkspaceFiles {...props} view="views" />);
  await screen.getByRole("button", { name: "Pin a file" }).click();
  await page.getByRole("combobox", { name: "Source folders" }).click();
  await page.getByRole("option", { name: "library", exact: true }).click();
  await page.getByRole("combobox", { name: "Search files..." }).fill("forecast");
  await expect.element(page.getByText("Forecast.xlsx", { exact: true })).toBeVisible();
  await userEvent.keyboard("{Enter}");

  await screen.getByRole("button", { name: "Forecast.xlsx", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenCalledWith("/library/reports/Forecast.xlsx");
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="views" additionalFolders={[]} />);
  await expect.element(screen.getByText("No custom views yet")).toBeVisible();
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="views" />);
  await screen.getByRole("button", { name: /Remove from custom views.*Forecast.xlsx/ }).click();
});

it("searches unopened folders, filters across sources and outputs, and remembers layout and sort per project", async () => {
  const { folders, read, ...props } = setup("context-options");
  folders.set("/project/", [
    ...folders.get("/project/")!,
    { path: "links.url", kind: "file" },
    { path: "artifacts", kind: "directory" },
  ]);
  folders.set("/project/artifacts", [
    { path: "artifacts/Later.png", kind: "file", modifiedAt: 50_000 },
    { path: "artifacts/Recent.png", kind: "file", modifiedAt: 90_000 },
  ]);
  folders.set("/library/reports", [
    ...folders.get("/library/reports")!,
    { path: "reports/Photo.png", kind: "file" },
  ]);
  await using screen = await render(<ProjectWorkspaceFiles {...props} view="context" />);
  expect(read).not.toHaveBeenCalledWith("/library/[index]");
  const options = screen.getByRole("button", { name: "View options" });
  const sources = screen.getByRole("region", { name: "Source files" });
  const outputs = screen.getByRole("region", { name: "Generated files" });
  await options.click();
  const images = page.getByRole("menuitemradio", { name: "Images", exact: true });
  for (const [label, count] of [
    ["Images", "3"],
    ["Documents", "3"],
    ["Artifacts", "2"],
    ["Links", "1"],
  ] as const) {
    await expect
      .element(page.getByRole("menuitemradio", { name: label, exact: true }))
      .toHaveAccessibleDescription(count);
  }
  await images.click();
  await expect
    .element(sources.getByRole("button", { name: "Brief.docx", exact: true }))
    .not.toBeInTheDocument();
  await sources.getByRole("button", { name: "Photo.png", exact: true }).click();
  expect(props.onOpenFile).toHaveBeenLastCalledWith("/library/reports/Photo.png");
  await options.click();
  await page.getByRole("menuitemradio", { name: "Small icons", exact: true }).click();
  await expect.element(outputs.getByRole("list").first()).toHaveAttribute("data-layout", "icons");
  await options.click();
  await page.getByRole("menuitemradio", { name: "Date modified", exact: true }).click();
  await expect
    .poll(() =>
      outputs
        .getByRole("button", { name: /^(Recent|Later)\.png$/ })
        .elements()
        .map((button) => button.getAttribute("aria-label")),
    )
    .toEqual(["Recent.png", "Later.png"]);
  await screen.getByRole("button", { name: "Search context", exact: true }).click();
  const search = screen.getByRole("searchbox", { name: "Search context" });
  await search.fill("repoRTs/photo");
  await expect
    .element(sources.getByRole("button", { name: "Photo.png", exact: true }))
    .toBeVisible();
  await expect
    .element(outputs.getByRole("button", { name: "Recent.png", exact: true }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: "Search context" })).toHaveFocus();
  await options.click();
  await page.getByRole("menuitemradio", { name: "Grid", exact: true }).click();
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="views" />);
  await screen.rerender(<ProjectWorkspaceFiles {...props} view="context" />);
  await options.click();
  await expect
    .element(page.getByRole("menuitemradio", { name: "Grid", exact: true }))
    .toHaveAttribute("aria-checked", "true");
  await expect
    .element(page.getByRole("menuitemradio", { name: "Date modified", exact: true }))
    .toHaveAttribute("aria-checked", "true");
  await userEvent.keyboard("{Escape}");
  await screen.rerender(
    <ProjectWorkspaceFiles {...props} projectId={ProjectId.make("fresh-context")} view="context" />,
  );
  await options.click();
  await expect
    .element(page.getByRole("menuitemradio", { name: "List", exact: true }))
    .toHaveAttribute("aria-checked", "true");
});

it("finds files outside a partial source index and restores the open folders after search", async () => {
  const { folders, truncatedFolders, ...props } = setup("context-partial-index");
  truncatedFolders.add("/project/[index]");
  folders.set("/project/references", [
    { path: "references/Older-Notes.pdf", kind: "file", modifiedAt: 1_000 },
  ]);
  const found = Atom.make(
    Effect.succeed({
      entries: [
        { path: "references/Older-Notes.pdf", kind: "file" as const, modifiedAt: 1_000 },
        { path: "research/Newer-Notes.pdf", kind: "file" as const, modifiedAt: 5_000 },
      ],
      truncated: false,
    }),
  );
  searchEntries.mockReturnValue(found);
  await using screen = await render(<ProjectWorkspaceFiles {...props} view="context" />);
  const sources = screen.getByRole("region", { name: "Source files" });
  const folder = sources.getByRole("button", { name: "references", exact: true });
  await folder.click();
  const options = screen.getByRole("button", { name: "View options", exact: true });
  await options.click();
  await expect
    .element(page.getByRole("menuitemradio", { name: "Documents", exact: true }))
    .toHaveAccessibleDescription(/\+$/);
  await page.getByRole("menuitemradio", { name: "Date modified", exact: true }).click();
  await screen.getByRole("button", { name: "Search context", exact: true }).click();
  await screen.getByRole("searchbox").fill("Notes");
  const hits = sources.getByRole("button", { name: /^(Older|Newer)-Notes\.pdf$/ });
  await expect
    .poll(() => hits.elements().map((button) => button.getAttribute("aria-label")))
    .toEqual(["Newer-Notes.pdf", "Older-Notes.pdf"]);
  expect(searchEntries).toHaveBeenCalledWith({
    environmentId: props.threadRef.environmentId,
    input: { cwd: "/project", query: "Notes", kind: "file", limit: 200, includeModifiedAt: true },
  });
  await hits.first().click();
  expect(props.onOpenFile).toHaveBeenCalledWith("research/Newer-Notes.pdf");
  await screen.getByRole("searchbox").fill("");
  await expect.element(folder).toHaveAttribute("aria-expanded", "true");
  await expect
    .element(sources.getByRole("button", { name: "Older-Notes.pdf", exact: true }))
    .toBeVisible();
});
