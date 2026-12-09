import { EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { render } from "../../test/render";
import { ProjectFavicon, type ProjectFaviconProject } from "./ProjectFavicon";

it("keeps the same decorative monochrome folder for saved artwork and automatic image paths", async () => {
  const project: ProjectFaviconProject = {
    environmentId: EnvironmentId.make("test"),
    workspaceRoot: "/project",
    title: "Project",
    faviconPath: "custom.svg",
    projectIcon: null,
  };
  const view = (projectIcon: ProjectFaviconProject["projectIcon"]) => (
    <ProjectFavicon project={{ ...project, projectIcon }} className="size-5" />
  );
  await using screen = await render(view(null));
  const folder = screen.container.querySelector("svg.lucide-folder[aria-hidden=true]");
  expect(folder).not.toBeNull();
  for (const saved of [
    { kind: "emoji", emoji: "🌱" },
    { kind: "monogram", text: "PR", color: "blue" },
    { kind: "lucide", name: "leaf", color: "green" },
    null,
  ] as const) {
    await screen.rerender(view(saved));
    expect(screen.container.querySelector("svg")).toBe(folder);
    expect(folder?.getAttribute("stroke")).toBe("currentColor");
    expect(folder?.classList.contains("text-icon-muted")).toBe(true);
    expect(screen.container.querySelector("img,[data-slot=project-monogram]")).toBeNull();
    expect(screen.container.textContent).toBe("");
  }
});
