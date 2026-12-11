import type {
  EnvironmentContextRecord,
  PreviewAnnotationPayload,
  ThreadContextRecord,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";

import type { ComposerFileAttachment, ComposerImageAttachment } from "../../composerDraftStore";
import {
  fileContextReference,
  previewAnnotationContextId,
  reviewCommentContextId,
} from "../../lib/composerContextRecords";
import type { TerminalContextDraft } from "../../lib/terminalContext";
import type { ReviewCommentContext } from "../../reviewCommentContext";

interface RetainedAnnotation<T> {
  annotation: T;
  image: ComposerImageAttachment | undefined;
}

export interface RetainedAttachmentContextPayloads {
  files: Map<string, ComposerFileAttachment>;
  previewAnnotations: Map<string, RetainedAnnotation<PreviewAnnotationPayload>>;
  reviewComments: Map<string, RetainedAnnotation<ReviewCommentContext>>;
}

export interface RetainedContextPayloads extends RetainedAttachmentContextPayloads {
  terminals: Map<string, TerminalContextDraft>;
  threads: Map<string, ThreadContextRecord>;
  environments: Map<string, EnvironmentContextRecord>;
}

function createRetainedContextPayloads(): RetainedContextPayloads {
  return {
    terminals: new Map(),
    reviewComments: new Map(),
    threads: new Map(),
    environments: new Map(),
    files: new Map(),
    previewAnnotations: new Map(),
  };
}

// Deleted chips keep their payloads until their draft's undo history ends.
export function useRetainedContextPayloads(draftTargetKey: string): RetainedContextPayloads {
  const [draft, setDraft] = useState(() => ({
    targetKey: draftTargetKey,
    payloads: createRetainedContextPayloads(),
  }));
  if (draft.targetKey !== draftTargetKey) {
    setDraft({ targetKey: draftTargetKey, payloads: createRetainedContextPayloads() });
  }
  const retained = draft.payloads;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the retained payload maps when the draft target changes or the composer unmounts
  useEffect(
    () => () => {
      for (const payloads of Object.values(retained)) payloads.clear();
    },
    [retained],
  );
  return retained;
}

export function reconcileAttachmentContextReferences(input: {
  referencedContextIds: ReadonlySet<string>;
  files: ReadonlyArray<ComposerFileAttachment>;
  images: ReadonlyArray<ComposerImageAttachment>;
  previewAnnotations: ReadonlyArray<PreviewAnnotationPayload>;
  reviewComments: readonly ReviewCommentContext[];
  retained: RetainedAttachmentContextPayloads;
}): {
  filesToRemove: string[];
  filesToRestore: ComposerFileAttachment[];
  annotationIdsToRemove: string[];
  annotationsToRestore: RetainedAnnotation<PreviewAnnotationPayload>[];
  reviewIdsToRemove: string[];
  reviewsToRestore: RetainedAnnotation<ReviewCommentContext>[];
} {
  const liveFileContextIds = new Set<string>(
    input.files.map((file) => fileContextReference(file).contextId),
  );
  const filesToRemove: string[] = [];
  for (const file of input.files) {
    const contextId = fileContextReference(file).contextId;
    if (input.referencedContextIds.has(contextId)) continue;
    input.retained.files.set(contextId, file);
    filesToRemove.push(file.id);
  }
  const filesToRestore = [...input.referencedContextIds].flatMap((contextId) => {
    if (liveFileContextIds.has(contextId)) return [];
    const file = input.retained.files.get(contextId);
    return file ? [file] : [];
  });

  const imagesById = new Map(input.images.map((image) => [image.id, image]));
  function reconcile<T extends { id: string }>(
    entries: readonly T[],
    retained: Map<string, RetainedAnnotation<T>>,
    getId: (id: string) => string,
    hasCrop: (item: T) => boolean,
  ) {
    const live = new Set<string>();
    const remove: string[] = [];
    for (const annotation of entries) {
      const id = getId(annotation.id);
      live.add(id);
      if (input.referencedContextIds.has(id)) continue;
      retained.set(id, {
        annotation,
        image: hasCrop(annotation) ? imagesById.get(annotation.id) : undefined,
      });
      remove.push(annotation.id);
    }
    const restore: RetainedAnnotation<T>[] = [];
    for (const id of input.referencedContextIds) {
      if (live.has(id)) continue;
      const payload = retained.get(id);
      if (payload) restore.push(payload);
    }
    return { remove, restore };
  }

  const previews = reconcile(
    input.previewAnnotations,
    input.retained.previewAnnotations,
    previewAnnotationContextId,
    () => true,
  );
  const reviews = reconcile(
    input.reviewComments,
    input.retained.reviewComments,
    reviewCommentContextId,
    (note) => note.sectionId.startsWith("visual:"),
  );
  return {
    filesToRemove,
    filesToRestore,
    annotationIdsToRemove: previews.remove,
    annotationsToRestore: previews.restore,
    reviewIdsToRemove: reviews.remove,
    reviewsToRestore: reviews.restore,
  };
}
