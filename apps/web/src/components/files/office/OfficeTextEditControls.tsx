import { AuthFilesystemWriteScope, OFFICE_EDIT_MAX_BYTES } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useContext, useState } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { toastManager } from "~/components/ui/toast";
import { projectEnvironment } from "~/state/projects";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { OfficeEditSourceContext, OfficeOriginalBytesContext } from "./officeEditSource";
import {
  officeSourceDigest,
  officeBytesBase64,
  prepareOfficeTextEdit,
  type OfficeTextTarget,
} from "./officeTextEdit";
import {
  newProposalId,
  proposalPath,
  proposalPrompt,
  proposalReplacement,
  type OfficeProposal,
} from "./officeProposal";

const cls = "rounded border px-2 py-1 text-xs disabled:opacity-50";
type Props = {
  target: OfficeTextTarget;
  instruction?: string;
  proposal?: OfficeProposal | undefined;
  onRequestChange?: (prompt: string, proposal: OfficeProposal) => Promise<boolean>;
};
export function OfficeTextEditControls(props: Props) {
  const source = useContext(OfficeEditSourceContext),
    bytes = useContext(OfficeOriginalBytesContext);
  const sha = bytes && bytes.byteLength <= OFFICE_EDIT_MAX_BYTES ? officeSourceDigest(bytes) : null;
  if (
    !source ||
    !bytes ||
    !sha ||
    !source.relativePath.toLowerCase().endsWith("." + props.target.kind)
  )
    return null;
  const key = JSON.stringify([
    source.environmentId,
    source.cwd,
    source.relativePath,
    source.threadId,
    sha,
    props.target,
    props.proposal?.requestId,
    props.proposal?.sourceSha256,
  ]);
  return <Controls key={key} {...props} bytes={bytes} sha={sha} source={source} />;
}
function Controls({
  target,
  onRequestChange,
  instruction,
  source,
  bytes,
  sha,
  proposal,
}: Props & {
  source: NonNullable<React.ContextType<typeof OfficeEditSourceContext>>;
  bytes: ArrayBuffer;
  sha: string;
}) {
  const cn = useI18n().locale.startsWith("zh");
  const l = (en: string, zh: string) => (cn ? zh : en);
  const [offer, setOffer] = useState<OfficeProposal | undefined>(
    proposal?.sourceSha256 === sha ? proposal : undefined,
  );
  const [input, setInput] = useState("");
  const [manual, setManual] = useState(false);
  const [draft, setDraft] = useState<{ text: string; bytes: ArrayBuffer } | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const read = useAtomQueryRunner(projectEnvironment.readFile, {
    refresh: true,
    reportFailure: false,
  });
  const write = useAtomCommand(projectEnvironment.writeOfficeFile, { reportFailure: false });
  const run = async (action: () => Promise<void>, refreshOnFailure = false) => {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      await action();
    } catch (e) {
      if (refreshOnFailure) setDraft(null);
      const message = e instanceof Error ? e.message : String(e);
      setStatus(
        refreshOnFailure
          ? message + " " + l("Refresh the file before trying again.", "请刷新文件后重试。")
          : message,
      );
    }
    setBusy(false);
  };
  const review = (typed: boolean) =>
    run(async () => {
      setDraft(null);
      let text = input;
      if (!typed) {
        if (!offer) return;
        const res = await read({
          environmentId: source.environmentId,
          input: { cwd: source.cwd, relativePath: proposalPath(offer), allowMissing: true },
        });
        if (res._tag !== "Success") throw squashAtomCommandFailure(res);
        if (res.value.exists === false || !res.value.contents) {
          setStatus(
            l(
              "No proposal yet. Send the drafted request, then check again.",
              "尚未收到建议。先发送对话草稿，完成后再检查。",
            ),
          );
          return;
        }
        if (res.value.truncated) throw new Error("Proposal is too large.");
        text = proposalReplacement(offer, res.value.contents);
      }
      const revised = await prepareOfficeTextEdit(bytes, target, text);
      setDraft({ text, bytes: revised.bytes });
    });
  const apply = () => {
    if (!draft) return;
    if (!readEnvironmentScope(source.environmentId, AuthFilesystemWriteScope)) {
      setStatus(
        l("You no longer have permission to edit this file.", "当前已没有此文件的写入权限。"),
      );
      return;
    }
    return run(async () => {
      const res = await write({
        environmentId: source.environmentId,
        input: {
          cwd: source.cwd,
          relativePath: source.relativePath,
          expectedSha256: sha,
          contentsBase64: officeBytesBase64(draft.bytes),
        },
      });
      if (res._tag !== "Success") throw squashAtomCommandFailure(res);
      setOffer(undefined);
      setDraft(null);
      setDone(true);
      const message = l("Saved to the original file.", "已保存到原文件。");
      setStatus(message);
      // Reloading the file can unmount this popover in the same render.
      toastManager.add({ type: "success", title: message, description: source.relativePath });
      source.onApplied?.();
    }, true);
  };
  const changeInstruction = (instruction ?? input).trim();
  const request = () =>
    run(async () => {
      if (!onRequestChange || !changeInstruction) return;
      const offer = { requestId: newProposalId(), sourceSha256: sha };
      const added = await onRequestChange(
        proposalPrompt(offer, source.relativePath, source.threadId, target, changeInstruction),
        offer,
      );
      if (!added) {
        setStatus(l("Could not add the request. Try again.", "未能添加请求，请重试。"));
        return;
      }
      setOffer(offer);
      setDraft(null);
      setStatus(
        l(
          "Request added to the conversation draft. Send it, then review the proposal here.",
          "请求已加入对话草稿。发送后，回到这里审阅建议。",
        ),
      );
    });
  if (done)
    return (
      <p role="status" className="mt-2 text-xs">
        {status}
      </p>
    );
  return (
    <details
      className="mt-2 border-t pt-2 text-xs"
      open={offer || instruction !== undefined ? true : undefined}
    >
      <summary className="cursor-pointer font-medium">
        {l("Revise selected text", "修改所选文字")}
      </summary>
      <div className="mt-2 grid gap-2">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={manual || !onRequestChange}
            disabled={busy || !onRequestChange}
            onChange={(e) => {
              setManual(e.target.checked);
              setInput("");
              setDraft(null);
              setStatus("");
            }}
          />
          {l("Enter replacement directly", "直接输入替换文字")}
        </label>
        {(instruction === undefined || manual || !onRequestChange) && (
          <label>
            {manual || !onRequestChange
              ? l("Replacement text", "替换文字")
              : l("What should change?", "希望怎样修改？")}
            <textarea
              maxLength={16000}
              className="mt-1 block w-full rounded border bg-transparent p-1"
              value={input}
              disabled={busy}
              onChange={(e) => {
                setInput(e.target.value);
                setDraft(null);
              }}
            />
          </label>
        )}
        <div className="flex flex-wrap gap-1">
          {manual || !onRequestChange ? (
            <button
              type="button"
              className={cls}
              disabled={busy || input === target.text}
              onClick={() => void review(true)}
            >
              {l("Preview replacement", "预览替换")}
            </button>
          ) : (
            <button
              className={cls}
              type="button"
              disabled={busy || !changeInstruction}
              onClick={request}
            >
              {l("Draft request", "添加修改请求")}
            </button>
          )}
          {offer && (
            <button
              type="button"
              className={cls}
              disabled={busy}
              onClick={() => void review(false)}
            >
              {l("Review agent proposal", "查看助手建议")}
            </button>
          )}
        </div>
        {draft && (
          <div className="grid gap-1 rounded border p-2">
            <strong>{l("Before", "修改前")}</strong>
            <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words">{target.text}</p>
            <strong>{l("After", "修改后")}</strong>
            <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words">
              {draft.text || l("(Remove selection)", "（删除所选文字）")}
            </p>
            <button className={cls} type="button" disabled={busy} onClick={() => void apply()}>
              {l("Apply to original file", "应用到原文件")}
            </button>
          </div>
        )}
      </div>
      {status && (
        <p role="status" className="mt-1 break-words">
          {status}
        </p>
      )}
    </details>
  );
}
