export type MarkdownWriteProblem = "conflict" | "failed";
type Guard = { base: string; problem: MarkdownWriteProblem | null };

/** Base is what the user edited, never a later disk read or the optimistic draft. */
export function createMarkdownSaveGuard() {
  const pending = new Map<string, Guard>();
  const listeners = new Set<() => void>();
  const publish = () => {
    for (const listener of listeners) listener();
  };
  return {
    subscribe(f: () => void) {
      listeners.add(f);
      return () => {
        listeners.delete(f);
      };
    },
    observeEdit(key: string, before: string) {
      if (!pending.has(key)) pending.set(key, { base: before, problem: null });
    },
    base(key: string) {
      return pending.get(key)?.base;
    },
    problem(key: string) {
      return pending.get(key)?.problem ?? null;
    },
    acknowledged(key: string, written: string, done: boolean) {
      const record = pending.get(key);
      if (!record) return;
      if (done) pending.delete(key);
      else {
        record.base = written;
        record.problem = null;
      }
      publish();
    },
    failed(key: string, conflict: boolean) {
      const record = pending.get(key);
      if (!record) return;
      record.problem = conflict ? "conflict" : "failed";
      publish();
    },
    discard(key: string) {
      pending.delete(key);
      publish();
    },
  };
}
