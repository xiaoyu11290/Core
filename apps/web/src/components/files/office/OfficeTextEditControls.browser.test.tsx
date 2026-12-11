import { EnvironmentId } from "@t3tools/contracts";
import JSZip from "jszip";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../../test/render";
import type { OfficeProposal } from "./officeProposal";
import { OfficeTextEditControls } from "./OfficeTextEditControls";
import { OfficeEditSourceContext, OfficeOriginalBytesContext } from "./officeEditSource";
const rpc = vi.hoisted(() => ({ write: vi.fn(), read: vi.fn() }));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => rpc.write }));
vi.mock("~/state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => rpc.read }));
vi.mock("~/state/projects", () => ({ projectEnvironment: { readFile: {}, writeOfficeFile: {} } }));
vi.mock("~/state/session", () => ({ readEnvironmentScope: () => true }));
it("asks the active thread, reads the bound proposal, previews without writes, and applies only on click", async () => {
  const z = new JSZip();
  for (const [key, value] of Object.entries({
    "[Content_Types].xml": "<Types/>",
    "_rels/.rels": "<Relationships/>",
    "word/document.xml":
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Old title</w:t></w:r></w:p></w:body></w:document>',
  }))
    z.file(key, value, { createFolders: false });
  const bytes = await z.generateAsync({ type: "arraybuffer" });
  const request = vi
      .fn<(s: string, proposal: OfficeProposal) => Promise<boolean>>()
      .mockResolvedValue(true),
    onApplied = vi.fn();
  const source = {
    environmentId: EnvironmentId.make("env-test"),
    cwd: "/test",
    relativePath: "notes.docx",
    threadId: "t1",
    onApplied,
  };
  const target = { kind: "docx" as const, text: "Old title" };
  const surface = (canWrite: boolean, proposal?: OfficeProposal) => (
    <OfficeEditSourceContext.Provider value={canWrite ? source : null}>
      <OfficeOriginalBytesContext.Provider value={bytes}>
        <OfficeTextEditControls target={target} proposal={proposal} onRequestChange={request} />
      </OfficeOriginalBytesContext.Provider>
    </OfficeEditSourceContext.Provider>
  );
  await using screen = await render(surface(true));
  await screen.getByText("Revise selected text", { exact: true }).click();
  await screen.getByRole("textbox").fill("Make it clearer");
  await screen.getByRole("button", { name: "Draft request" }).click();
  const prompt = request.mock.calls[0]![0],
    payload = JSON.parse(prompt.split("\n").at(-1)!);
  expect(prompt).toContain(source.threadId);
  expect(prompt).toContain("Make it clearer");
  expect(rpc.write).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(false);
  await screen.getByRole("button", { name: "Draft request" }).click();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("Could not add the request. Try again.");
  await screen.rerender(surface(false));
  await screen.rerender(surface(true));
  const review = screen.getByRole("button", { name: "Review agent proposal" });
  await expect.element(review).not.toBeInTheDocument();
  await screen.rerender(surface(false));
  await screen.rerender(surface(true, { ...payload, sourceSha256: "c".repeat(64) }));
  await expect.element(review).not.toBeInTheDocument();
  await screen.rerender(surface(false));
  await screen.rerender(surface(true, request.mock.calls[0]![1]));
  rpc.read.mockResolvedValue({
    _tag: "Success",
    value: {
      contents: JSON.stringify({ ...payload, replacement: "Clear title" }),
      truncated: false,
    },
  });
  await screen.getByRole("button", { name: "Review agent proposal" }).click();
  await expect.element(screen.getByText("Clear title", { exact: true })).toBeVisible();
  expect(rpc.write).not.toHaveBeenCalled();
  expect(rpc.read.mock.calls[0]![0].input.relativePath).toBe(
    ".core/proposals/" + payload.requestId + ".json",
  );
  rpc.write.mockResolvedValue({ _tag: "Success", value: { relativePath: source.relativePath } });
  await screen.getByRole("button", { name: "Apply to original file" }).click();
  await expect.element(screen.getByRole("status")).toHaveTextContent("Saved to the original file.");
  const arg = rpc.write.mock.calls[0]![0];
  expect(arg.input.relativePath).toBe(source.relativePath);
  expect(arg.input.expectedSha256).toBe(payload.sourceSha256);
  const revised = await JSZip.loadAsync(arg.input.contentsBase64, { base64: true });
  expect(await revised.file("word/document.xml")!.async("string")).toContain(
    "<w:t>Clear title</w:t>",
  );
  expect(onApplied).toHaveBeenCalledOnce();
});
