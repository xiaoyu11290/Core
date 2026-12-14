import { useContext } from "react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  CoreProjectTimeline,
  ProjectReportTargets,
  ProjectWorkerTargets,
} from "./coreProjectTimeline";
import { ProjectWorkerLink } from "./ProjectWorkerLink";
import { translateChatSource } from "~/i18n/chatSourceMessages";
import { useI18n } from "~/i18n/WebI18nContext";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import {
  formatHostedThreadLink,
  guessThreadLinkRef,
  threadLinkCandidates,
  type ThreadLink,
  unknownThreadLinkLabel,
} from "@t3tools/shared/threadLinks";

import { configuredHostedAppUrl } from "../../hostedPairing";
import { useThreadRefs, useThreadShell } from "../../state/entities";
import { useEnvironmentIdentities } from "../../state/environments";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { UnresolvedChip } from "../contextChipParts";
import { ThreadContextChip } from "../ThreadContextChip";

/** `label` is the link's written text; an autolink has none. */
export function MarkdownThreadLink(props: {
  readonly environmentId: EnvironmentId;
  readonly host?: ScopedThreadRef | undefined;
  readonly link: ThreadLink;
  readonly label: string | null;
}) {
  const { locale } = useI18n();
  const workers = useContext(ProjectWorkerTargets);
  const reportTargets = useContext(ProjectReportTargets);
  const projectConversation = useContext(CoreProjectTimeline) === "brief";
  const candidates = threadLinkCandidates(props.link, props.environmentId);
  const writtenRef = candidates[0]!;
  const written = useThreadShell(writtenRef);
  // A linked machine's threads are reachable only through its server, not from this client.
  const reachable = useEnvironmentIdentities().some(
    (environment) => environment.environmentId === writtenRef.environmentId,
  );
  const lookup = useEnvironmentQuery(
    written === null && reachable
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId: writtenRef.environmentId,
          input: { threadIds: candidates.map((ref) => ref.threadId) },
        })
      : null,
  );
  const settled = lookup.isSuccess && !lookup.isPending;
  const target =
    written !== null
      ? { ref: writtenRef, metadata: written }
      : (candidates.flatMap((ref) => {
          const metadata = lookup.data?.[ref.threadId];
          return metadata ? [{ ref, metadata }] : [];
        })[0] ?? null);
  const missing = target === null && (settled || !reachable);
  const guess = missing && props.link.environmentId === null;
  const refs = useThreadRefs(guess);
  const remoteRef = guess
    ? guessThreadLinkRef(
        props.link,
        refs.filter((ref) => ref.environmentId !== writtenRef.environmentId),
      )
    : null;
  const remote = useThreadShell(remoteRef);
  const resolved = target ?? (remoteRef && remote ? { ref: remoteRef, metadata: remote } : null);
  const ref = resolved?.ref ?? writtenRef;
  const key = scopedThreadKey(ref);
  const worker = workers.get(key);
  const report = reportTargets?.get(key);
  if (missing && resolved === null && !worker && !report) {
    const unknown = translateChatSource(
      locale,
      unknownThreadLinkLabel(props.link, props.environmentId),
    );
    return <UnresolvedChip label={props.label ?? unknown} tooltip={unknown} />;
  }
  const title =
    resolved?.metadata.title.trim() ||
    report?.title ||
    props.label ||
    translateChatSource(locale, "Thread");
  if (worker || report) {
    const host =
      props.host ?? (worker && { environmentId: props.environmentId, threadId: worker.threadId });
    return (
      <ProjectWorkerLink
        {...(host ? { host } : {})}
        target={ref}
        assignment={report?.assignment}
        title={title}
        status={report?.status ?? worker?.status ?? "idle"}
        appearance={projectConversation ? "plain" : "chip"}
        size={projectConversation || report ? "compact" : undefined}
        driver={report?.driver ?? worker?.driver}
        providerInstanceId={report?.providerInstanceId ?? worker?.providerInstanceId}
        model={report?.model}
        shell={written ?? remote}
        copyMarkdown={formatHostedThreadLink(ref, title, configuredHostedAppUrl())}
      />
    );
  }
  return (
    <ThreadContextChip
      record={{ ...ref, title }}
      projectId={resolved?.metadata.projectId ?? null}
      copyMarkdown={formatHostedThreadLink(ref, title, configuredHostedAppUrl())}
    />
  );
}
