import {
  ORCHESTRATION_THREAD_CACHE_SCHEMA_VERSION,
  Persistence,
} from "@t3tools/client-runtime/platform";
import { randomUUID } from "../lib/utils";

type Fence = Persistence.ThreadCacheFence;
// Only this storage adapter updates a lease, and only after a successful transaction. The state
// layer retains it by reference across queue sleeps and finalizers.
class Lease implements Fence {
  constructor(
    readonly environmentGeneration: string | null,
    readonly threadGeneration: string | null,
    public sequence: number,
    public revision: string | null,
  ) {}
}
interface Head {
  readonly generation: string | null;
  readonly sequence: number;
  /** Null marks a freshly reset generation. Evictions get their own revision as well. */
  readonly revision: string | null;
}
interface Rows {
  readonly store: IDBObjectStore;
  readonly fence: Fence;
  readonly head: Head | undefined;
  readonly headKey: IDBValidKey;
  readonly legacyKey: string;
  readonly bodyKey: IDBValidKey;
}
const STORE = "thread";
const revisionPrefix = (revision: string) => `{"_coreCacheRevision":"${revision}",`;

// Composite keys cannot collide with the full-format JSON bodies at legacy string keys.
// No IndexedDB upgrade: an older app can still open v5 and decode the additive body field.
function inTransaction<A>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, done: (value: A) => void) => void,
): Promise<A> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    let result: A;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new Error("Thread cache transaction aborted"));
    try {
      run(tx.objectStore(STORE), (value) => {
        result = value;
      });
    } catch (cause) {
      tx.abort();
      reject(cause);
    }
  });
}

function withRows<A>(
  db: IDBDatabase,
  env: string,
  thread: string,
  mode: IDBTransactionMode,
  use: (rows: Rows, done: (value: A) => void) => void,
): Promise<A> {
  return inTransaction(db, mode, (store, done) => {
    const headKey = [env, thread];
    const environment = store.get([env]);
    const header = store.get(headKey);
    // A single transaction captures a coherent pair; IDB requests run in queue order.
    header.onsuccess = () => {
      const head: Head | undefined = header.result;
      const fence = {
        environmentGeneration: environment.result ?? null,
        threadGeneration: head?.generation ?? null,
        sequence: head?.sequence ?? 0,
        revision: head?.revision ?? null,
      };
      const legacyKey = `${env}:${thread}`;
      // A delimiter in either ID can alias a different (environment, thread).
      // Use a compound body key in that case, never a second copy of a multi-MB payload.
      const bodyKey = env.includes(":") || thread.includes(":") ? [env, thread, "body"] : legacyKey;
      use({ store, head, fence, headKey, legacyKey, bodyKey }, done);
    };
  });
}

function withHighWater(
  rows: Rows,
  env: string,
  thread: string,
  use: (sequence: number, migrateLegacy?: string) => void,
) {
  if (rows.head || rows.fence.environmentGeneration !== null) return use(rows.fence.sequence);
  // First write after upgrading only: do not replace an existing legacy payload with a lower
  // sequence. Ordinary writes read two small metadata rows, not the multi-MB snapshot.
  const legacy = rows.store.get(rows.legacyKey);
  legacy.onsuccess = () => {
    let sequence = 0;
    let migrateLegacy: string | undefined;
    if (typeof legacy.result === "string") {
      try {
        const record = JSON.parse(legacy.result);
        if (
          record?.schemaVersion === ORCHESTRATION_THREAD_CACHE_SCHEMA_VERSION &&
          record.environmentId === env &&
          record.threadId === thread &&
          record.snapshot?.projection?.thread?.id === thread &&
          Number.isSafeInteger(record.snapshot?.snapshotSequence)
        ) {
          sequence = record.snapshot.snapshotSequence;
          if (rows.bodyKey !== rows.legacyKey) migrateLegacy = rows.legacyKey;
        }
      } catch {
        /* A malformed legacy cache is disposable. */
      }
    }
    use(sequence, migrateLegacy);
  };
}

export function acquireThreadFence(db: IDBDatabase, env: string, thread: string): Promise<Fence> {
  return withRows(db, env, thread, "readonly", ({ fence }, done) =>
    done(
      new Lease(
        fence.environmentGeneration,
        fence.threadGeneration,
        fence.sequence,
        fence.revision ?? null,
      ),
    ),
  );
}

export function readThreadBody(
  db: IDBDatabase,
  env: string,
  thread: string,
  expected?: Fence | null,
): Promise<string | undefined> {
  return withRows(
    db,
    env,
    thread,
    "readonly",
    ({ store, fence, head, bodyKey, legacyKey }, done) => {
      if (
        expected === null ||
        (expected && !Persistence.sameThreadCacheGeneration(expected, fence)) ||
        (head ? head.revision === null : fence.environmentGeneration !== null)
      )
        return done(undefined);
      const body = store.get(head ? bodyKey : legacyKey);
      body.onsuccess = () => {
        const raw: unknown = body.result;
        const valid =
          typeof raw === "string" &&
          (!head || (head.revision !== null && raw.startsWith(revisionPrefix(head.revision))));
        // A commit may have landed between acquire and load. A repair can compare against the
        // revision of the body it actually read (not merely the earlier header).
        if (valid && expected instanceof Lease && head && head.sequence >= expected.sequence) {
          expected.sequence = head.sequence;
          expected.revision = head.revision;
        }
        // A pre-upgrade window can write the old string key but cannot stamp the current revision.
        done(valid ? raw : undefined);
      };
    },
  );
}

export async function commitThreadBody(
  db: IDBDatabase,
  env: string,
  thread: string,
  expected: Fence,
  expectedRevision: string | null,
  sequence: number,
  body: string | null,
): Promise<void> {
  const committed = await withRows<string | undefined>(
    db,
    env,
    thread,
    "readwrite",
    (rows, done) => {
      if (!Persistence.sameThreadCacheGeneration(expected, rows.fence)) return done(undefined);
      withHighWater(rows, env, thread, (highWater, migrateLegacy) => {
        if (
          sequence < highWater ||
          (sequence === highWater && rows.head && rows.head.revision !== expectedRevision)
        )
          return done(undefined);
        const revision = randomUUID();
        const head: Head = { generation: rows.fence.threadGeneration, sequence, revision };
        if (migrateLegacy !== undefined) rows.store.delete(migrateLegacy);
        rows.store.put(head, rows.headKey);
        if (body === null) rows.store.delete(rows.bodyKey);
        else rows.store.put(revisionPrefix(revision) + body.slice(1), rows.bodyKey);
        done(revision);
      });
    },
  );
  if (committed !== undefined && expected instanceof Lease && sequence >= expected.sequence) {
    expected.sequence = sequence;
    expected.revision = committed;
  }
}

/** A bad record is disposable, never whatever another window may have saved in its place. */
export function discardUnchangedThreadBody(
  db: IDBDatabase,
  env: string,
  thread: string,
  raw: string,
): Promise<void> {
  return withRows(db, env, thread, "readwrite", ({ store, head, bodyKey, legacyKey }, done) => {
    const key = head ? bodyKey : legacyKey;
    const present = store.get(key);
    present.onsuccess = () => {
      if (present.result === raw) store.delete(key);
      done();
    };
  });
}

/** Rotating the thread marker fences already queued/sleeping writers, even at a higher cursor. */
export function resetThreadFence(
  db: IDBDatabase,
  env: string,
  thread: string,
  expected: Fence | undefined,
  observedThrough: number,
  nextSequence: number,
): Promise<Fence | null> {
  return withRows(db, env, thread, "readwrite", (rows, done) => {
    if (expected && !Persistence.sameThreadCacheGeneration(expected, rows.fence)) return done(null);
    withHighWater(rows, env, thread, (highWater, migrateLegacy) => {
      // Never let a delayed reply based on an older view delete a later committed history.
      if (highWater > observedThrough) return done(null);
      if (migrateLegacy !== undefined) rows.store.delete(migrateLegacy);
      const generation = randomUUID();
      rows.store.put(
        { generation, sequence: nextSequence, revision: null } satisfies Head,
        rows.headKey,
      );
      rows.store.delete(rows.bodyKey);
      done(new Lease(rows.fence.environmentGeneration, generation, nextSequence, null));
    });
  });
}

export function clearThreadEnvironment(db: IDBDatabase, env: string): Promise<void> {
  return inTransaction(db, "readwrite", (store, done) => {
    const prefix = `${env}:`;
    const legacy = store.openKeyCursor(IDBKeyRange.bound(prefix, `${env};`, false, true));
    legacy.onsuccess = () => {
      const cursor = legacy.result;
      if (!cursor) return;
      const key = String(cursor.primaryKey);
      if (!env.includes(":") && !key.slice(prefix.length).includes(":")) {
        store.delete(key);
      } else {
        // A:B:C may be env A's thread B:C or env A:B's thread C. Inspect only ambiguous
        // legacy rows; forgetting one account must not remove another environment's history.
        const body = store.get(key);
        body.onsuccess = () => {
          try {
            if (typeof body.result === "string" && JSON.parse(body.result)?.environmentId === env)
              store.delete(key);
          } catch {
            /* Unowned legacy garbage must not be attributed to this account. */
          }
        };
      }
      cursor.continue();
    };
    store.delete(IDBKeyRange.bound([env], [env, []]));
    store.put(randomUUID(), [env]);
    done();
  });
}
