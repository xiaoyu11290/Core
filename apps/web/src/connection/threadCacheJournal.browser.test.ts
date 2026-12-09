import {
  Persistence,
  StoredOrchestrationThreadSnapshot,
  makeStoredThreadSnapshotEncoder,
} from "@t3tools/client-runtime/platform";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { makeThreadProjectionFixture } from "../test-fixtures";
import { randomUUID } from "../lib/utils";
import * as ConnectionStorage from "./storage";

const projection = makeThreadProjectionFixture();
const id = projection.thread.id;
const snapshot = (snapshotSequence: number, title = String(snapshotSequence)) => ({
  snapshotSequence,
  projection: { ...projection, thread: { ...projection.thread, title } },
});
const openWindow = Layer.build(Layer.fresh(ConnectionStorage.layer)).pipe(
  Effect.map((ctx) => Context.get(ctx, Persistence.EnvironmentCacheStore)),
);
const env = () => EnvironmentId.make(`thread-journal-${randomUUID()}`);
const acquire = (
  tab: typeof Persistence.EnvironmentCacheStore.Service,
  environment: EnvironmentId,
) => tab.threadCacheFences!.acquire(environment, id);
const current = (
  tab: typeof Persistence.EnvironmentCacheStore.Service,
  environment: EnvironmentId,
) =>
  tab
    .loadThread(environment, id)
    .pipe(Effect.map((stored) => Option.getOrNull(stored)?.snapshotSequence ?? null));

// An older app opens the original database version and deals only in its original string key.
function legacySlot(environment: EnvironmentId, put?: string, thread = id) {
  return Effect.promise(
    () =>
      new Promise<string | undefined>((resolve, reject) => {
        const open = indexedDB.open("t3code:connection-runtime", 5);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("thread", put === undefined ? "readonly" : "readwrite");
          const store = tx.objectStore("thread"),
            key = `${environment}:${thread}`;
          const request = put === undefined ? store.get(key) : store.put(put, key);
          tx.oncomplete = () => {
            db.close();
            resolve(request.result as string | undefined);
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
  );
}

describe("shared IndexedDB thread histories", () => {
  it.effect(
    "keeps cursor 20 when another independent connection later flushes 15, including cold reads",
    () =>
      Effect.gen(function* () {
        const a = yield* openWindow,
          b = yield* openWindow,
          environment = env();
        const aFence = yield* acquire(a, environment),
          bFence = yield* acquire(b, environment);
        yield* a.saveThread(environment, snapshot(20), aFence);
        yield* b.saveThread(environment, snapshot(15), bFence);
        expect(yield* current(yield* openWindow, environment)).toBe(20);
        // An older cursor's attempted removal must not invalidate another window's more recent write.
        expect(yield* b.threadCacheFences!.reset(environment, id, bFence, 15, 0)).toBeNull();
        expect(yield* current(a, environment)).toBe(20);
      }),
  );

  it.effect("keeps a same-cursor repair when another window later closes with the stale body", () =>
    Effect.gen(function* () {
      const a = yield* openWindow,
        b = yield* openWindow,
        environment = env();
      yield* a.saveThread(environment, snapshot(20, "pending"));
      const left = yield* acquire(a, environment),
        right = yield* acquire(b, environment);
      yield* a.saveThread(environment, snapshot(20, "settled"), left);
      yield* b.saveThread(environment, snapshot(20, "pending"), right);
      const durable = Option.getOrThrow(yield* (yield* openWindow).loadThread(environment, id));
      expect(durable.projection.thread.title).toBe("settled");
      yield* a.saveThread(environment, snapshot(20, "settled again"), left);
      expect(Option.getOrThrow(yield* b.loadThread(environment, id)).projection.thread.title).toBe(
        "settled again",
      );
    }),
  );

  it.effect(
    "allows authoritative 20→3 and rejects a queued predecessor at 25 even after the restore",
    () =>
      Effect.gen(function* () {
        const a = yield* openWindow,
          b = yield* openWindow,
          environment = env();
        const oldFence = yield* acquire(b, environment);
        yield* b.saveThread(environment, snapshot(20), oldFence);
        const before = yield* acquire(a, environment);
        const restored = yield* a.threadCacheFences!.reset(environment, id, before, 20, 3);
        expect(restored).not.toBeNull();
        yield* a.saveThread(environment, snapshot(3, "restored"), restored!);
        yield* b.saveThread(environment, snapshot(25, "old DB"), oldFence);
        yield* b.removeThread(environment, id, oldFence);
        expect(yield* b.loadThread(environment, id, oldFence)).toEqual(Option.none());
        expect(yield* current(yield* openWindow, environment)).toBe(3);
        yield* a.saveThread(environment, snapshot(4), restored!);
        expect(yield* current(b, environment)).toBe(4);
      }),
  );

  it.effect(
    "forget fences old writers and permits a newly opened history without evicting another environment",
    () =>
      Effect.gen(function* () {
        const a = yield* openWindow,
          b = yield* openWindow,
          environment = env(),
          other = env();
        const stale = yield* acquire(b, environment);
        yield* b.saveThread(environment, snapshot(20), stale);
        yield* a.saveThread(other, snapshot(9));
        yield* a.clear(environment);
        yield* b.saveThread(environment, snapshot(25), stale);
        expect(yield* current(b, environment)).toBeNull();
        expect(yield* current(b, other)).toBe(9);
        const fresh = yield* acquire(a, environment);
        yield* a.saveThread(environment, snapshot(1), fresh);
        yield* b.saveThread(environment, snapshot(30), stale);
        expect(yield* current(b, environment)).toBe(1);
      }),
  );

  it.effect(
    "keeps delimiter-bearing environment/thread pairs separate through a legacy migration and forget",
    () =>
      Effect.gen(function* () {
        const a = yield* openWindow,
          base = env(),
          nested = EnvironmentId.make(`${base}:child`);
        const aId = ThreadId.make("child:leaf"),
          bId = ThreadId.make("leaf");
        const row = (threadId: ThreadId, seq: number) => ({
          snapshotSequence: seq,
          projection: { ...projection, thread: { ...projection.thread, id: threadId } },
        });
        yield* a.threadCacheFences!.acquire(nested, bId);
        const old = Option.getOrThrow(
          yield* makeStoredThreadSnapshotEncoder({ format: "full" })({
            environmentId: nested,
            threadId: bId,
            snapshot: row(bId, 9),
          }),
        );
        yield* legacySlot(nested, old, bId);
        yield* a.saveThread(base, row(aId, 12));
        expect(Option.getOrThrow(yield* a.loadThread(base, aId)).snapshotSequence).toBe(12);
        expect(Option.getOrThrow(yield* a.loadThread(nested, bId)).snapshotSequence).toBe(9);
        yield* a.clear(base);
        expect(yield* a.loadThread(base, aId)).toEqual(Option.none());
        expect(Option.getOrThrow(yield* a.loadThread(nested, bId)).snapshotSequence).toBe(9);
        yield* a.saveThread(nested, row(bId, 10));
        expect(yield* legacySlot(nested, undefined, bId)).toBeUndefined();
        yield* a.saveThread(base, row(aId, 13));
        yield* a.clear(nested);
        expect(Option.getOrThrow(yield* a.loadThread(base, aId)).snapshotSequence).toBe(13);
        expect(yield* a.loadThread(nested, bId)).toEqual(Option.none());
      }),
  );

  it.effect(
    "oversize is a fenced eviction, not unconditional deletion; encoding failure leaves a committed row intact",
    () =>
      Effect.gen(function* () {
        const a = yield* openWindow,
          b = yield* openWindow,
          environment = env();
        const stale = yield* acquire(b, environment);
        yield* a.saveThread(environment, snapshot(20));
        const huge = "x".repeat(4 * 1024 * 1024 + 1);
        yield* b.saveThread(environment, snapshot(15, huge), stale);
        expect(yield* current(a, environment)).toBe(20);
        yield* a.saveThread(environment, snapshot(21, huge));
        expect(yield* current(a, environment)).toBeNull();
        yield* b.saveThread(environment, snapshot(20), stale);
        expect(yield* current(a, environment)).toBeNull();
        yield* a.saveThread(environment, snapshot(22));
        const bad = snapshot(23);
        const invalid = {
          ...bad,
          projection: { ...bad.projection, updatedAt: "not a DateTime" as never },
        };
        expect(Option.isNone(yield* Effect.option(b.saveThread(environment, invalid, stale)))).toBe(
          true,
        );
        expect(yield* current(yield* openWindow, environment)).toBe(22);
      }),
  );

  it.effect(
    "commits only lightweight metadata reads on a hot save; a real transaction abort cannot publish half a write",
    () =>
      Effect.gen(function* () {
        const tab = yield* openWindow,
          environment = env();
        const lease = yield* acquire(tab, environment);
        yield* tab.saveThread(environment, snapshot(20), lease);
        const get = IDBObjectStore.prototype.get;
        const put = IDBObjectStore.prototype.put;
        const keys: unknown[] = [];
        try {
          IDBObjectStore.prototype.get = function (key) {
            if (this.name === "thread") keys.push(key);
            return get.call(this, key);
          };
          yield* tab.saveThread(environment, snapshot(21), lease);
          expect(keys).toEqual([[environment], [environment, id]]);
          IDBObjectStore.prototype.put = function (value, key) {
            const request = put.call(this, value, key);
            if (this.name === "thread" && key === `${environment}:${id}`) this.transaction.abort();
            return request;
          };
          expect(
            Option.isNone(yield* Effect.option(tab.saveThread(environment, snapshot(22), lease))),
          ).toBe(true);
        } finally {
          IDBObjectStore.prototype.get = get;
          IDBObjectStore.prototype.put = put;
        }
        expect(yield* current(tab, environment)).toBe(21);
        expect((yield* acquire(tab, environment)).sequence).toBe(21);
        yield* tab.saveThread(environment, snapshot(22), lease);
        expect(yield* current(tab, environment)).toBe(22);
      }),
  );

  it.effect(
    "opens legacy v5 rows, preserves their cursor, remains readable by v5 and fails closed on unfenced legacy overwrites",
    () =>
      Effect.gen(function* () {
        const a = yield* openWindow,
          environment = env();
        yield* acquire(a, environment);
        const encoded = Option.getOrThrow(
          yield* makeStoredThreadSnapshotEncoder({ format: "full" })({
            environmentId: environment,
            threadId: id,
            snapshot: snapshot(20),
          }),
        );
        yield* legacySlot(environment, encoded);
        expect(yield* current(a, environment)).toBe(20);
        yield* a.saveThread(environment, snapshot(15));
        expect(yield* current(a, environment)).toBe(20);
        yield* a.saveThread(environment, snapshot(21));
        const raw = yield* legacySlot(environment);
        const oldDecoder = Schema.decodeUnknownEffect(
          Schema.fromJsonString(StoredOrchestrationThreadSnapshot),
        );
        expect((yield* oldDecoder(raw)).snapshot.snapshotSequence).toBe(21);
        yield* legacySlot(environment, encoded);
        expect(yield* current(a, environment)).toBeNull();
        yield* a.clear(environment);
        yield* legacySlot(environment, encoded);
        expect(yield* current(a, environment)).toBeNull();
      }),
  );
});
