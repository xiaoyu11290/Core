import { CoreProjectError, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { useCoreProject } from "./useCoreProject";

const fixture = vi.hoisted(() => ({ open: vi.fn(), readProject: vi.fn(), removal: vi.fn() }));
vi.mock("../state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => fixture.open,
}));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  readProject: fixture.readProject,
  waitForProjectRemoval: fixture.removal,
}));

it.each(["success", "failure", "before shell update"] as const)(
  "ignores a late project-open %s after removal but handles the next live project",
  async (outcome) => {
    const id = ProjectId.make("demo");
    const environment = EnvironmentId.make("home");
    const next = EnvironmentId.make("other");
    const navigate = vi.fn(async () => {});
    const onError = vi.fn();
    let finish!: (result: AtomCommandResult<ThreadId, Error>) => void;
    const pending = new Promise<AtomCommandResult<ThreadId, Error>>((resolve) => {
      finish = resolve;
    });
    fixture.removal.mockReset().mockResolvedValueOnce(true).mockResolvedValue(false);
    fixture.open.mockReset().mockReturnValueOnce(pending);
    fixture.readProject
      .mockReset()
      .mockReturnValue({ id, environmentId: environment, archivedAt: null });
    const failure = AsyncResult.failure<ThreadId, Error>(
      Cause.fail(
        new CoreProjectError({
          message: "Project unavailable",
          ...(outcome === "before shell update" ? { reason: "project-not-found" as const } : {}),
        }),
      ),
    );
    const result = outcome === "success" ? AsyncResult.success(ThreadId.make("root")) : failure;
    let opened: Promise<ThreadId | null> | undefined;
    function Project({ host }: { host: EnvironmentId }) {
      const open = useCoreProject(navigate, onError);
      return (
        <button
          type="button"
          onClick={() => {
            opened = open(host, id);
          }}
        >
          Open
        </button>
      );
    }
    await using screen = await render(<Project host={environment} />);
    const trigger = screen.getByRole("button", { name: "Open" });
    await trigger.click();
    expect(fixture.open).toHaveBeenCalledOnce();
    if (outcome !== "before shell update") fixture.readProject.mockReturnValue(null);
    finish(result);
    expect(await opened).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    fixture.readProject.mockReturnValue({ id, environmentId: next, archivedAt: null });
    fixture.open.mockResolvedValueOnce(result);
    await screen.rerender(<Project host={next} />);
    await trigger.click();
    await opened;
    if (outcome === "success") {
      expect(navigate).toHaveBeenCalledExactlyOnceWith({ environmentId: next, threadId: "root" });
    } else {
      expect(onError).toHaveBeenCalledExactlyOnceWith("Project unavailable");
    }
  },
);
