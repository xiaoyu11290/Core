import type { TerminalSummary } from "@t3tools/contracts";
import type { ResolvedAppLocale } from "./appLocale.ts";

function terminalNumber(terminalId: string): string | undefined {
  return /^term(?:inal)?-(\d+)(?:-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})?$/i.exec(
    terminalId,
  )?.[1];
}

export function getTerminalLabel(terminalId: string, locale: ResolvedAppLocale = "en"): string {
  const numericSuffix = terminalNumber(terminalId);
  if (numericSuffix) {
    return locale === "zh-CN" ? `终端 ${numericSuffix}` : `Terminal ${numericSuffix}`;
  }

  return terminalId;
}

export function resolveTerminalSessionLabel(
  terminalId: string,
  summary:
    | (Pick<TerminalSummary, "label"> & { readonly hasRunningSubprocess?: boolean })
    | null
    | undefined,
  locale: ResolvedAppLocale = "en",
): string {
  const trimmed = summary?.label?.trim();
  if (trimmed && (summary?.hasRunningSubprocess || trimmed !== getTerminalLabel(terminalId))) {
    return trimmed;
  }
  return getTerminalLabel(terminalId, locale);
}

/** Append a UUID when metadata is unavailable to avoid reusing unseen host sessions. */
export function nextTerminalId(
  existingTerminalIds: ReadonlyArray<string>,
  uniqueSuffix?: string,
): string {
  const usedNumbers = new Set(existingTerminalIds.map(terminalNumber));
  let nextIndex = 1;
  while (usedNumbers.has(String(nextIndex))) {
    nextIndex += 1;
  }

  return `term-${nextIndex}${uniqueSuffix === undefined ? "" : `-${uniqueSuffix}`}`;
}
