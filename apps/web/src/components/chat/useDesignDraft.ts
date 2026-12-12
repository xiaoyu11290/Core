import { useEffect, useRef, useState } from "react";
import { openDesignDraft } from "~/assets/designDraft";
import { emptyBoard, type Board } from "./designBoard";

type Status = "opening" | "ready" | "saving" | "saved" | "unavailable" | "unsaved" | "temporary";

export function useDesignDraft(key: string | undefined) {
  const [board, setBoard] = useState(emptyBoard);
  const [status, setStatus] = useState<Status>(key ? "opening" : "temporary");
  const persist = useRef<
    | {
        queue: (next: Board, typing: boolean) => void;
        flush: () => Promise<boolean>;
      }
    | undefined
  >(undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Open the thread's IndexedDB record and flush pending text before closing it.
  useEffect(() => {
    if (!key) return;
    let closed = false;
    let doc: Awaited<ReturnType<typeof openDesignDraft>> | undefined;
    let pending: Board | undefined;
    let timer: number | undefined;
    let version = 0;
    let writing = Promise.resolve(true);
    const flush = () => {
      window.clearTimeout(timer);
      if (!pending || !doc) return writing;
      const next = pending;
      const id = version;
      pending = undefined;
      writing = doc.save(next).then(
        () => {
          if (!closed && id === version) setStatus(next.items.length ? "saved" : "ready");
          return true;
        },
        () => {
          if (!closed && id === version) setStatus("unsaved");
          return false;
        },
      );
      return writing;
    };
    const hide = () => {
      if (document.hidden) flush();
    };
    void openDesignDraft(key).then(
      (draft) => {
        if (closed) {
          draft[Symbol.dispose]();
          return;
        }
        doc = draft;
        setBoard(draft.initial ?? emptyBoard);
        setStatus(draft.initial ? "saved" : "ready");
        persist.current = {
          flush,
          queue(next, typing) {
            version = version + 1;
            setStatus("saving");
            pending = next;
            window.clearTimeout(timer);
            if (typing) timer = window.setTimeout(flush, 350);
            else void flush();
          },
        };
        document.addEventListener("visibilitychange", hide);
        window.addEventListener("pagehide", flush);
      },
      () => {
        if (!closed) setStatus("unavailable");
      },
    );
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", flush);
      void flush();
      persist.current = undefined;
      doc?.[Symbol.dispose]();
    };
  }, [key]);

  function save(next: Board, typing = false) {
    setBoard(next);
    persist.current?.queue(next, typing);
  }

  return { board, status, save, flush: () => persist.current?.flush() };
}
