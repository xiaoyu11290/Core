import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Analytics from "./AnalyticsService.ts";

it.effect(
  "can start, record and shut down without access to identities, storage or a network client",
  () =>
    Effect.gen(function* () {
      const analytics = yield* Analytics.AnalyticsService;
      yield* analytics.record("server.boot.heartbeat");
      yield* analytics.recordOwners([{ source: "device", ownerId: "fixture" }], "client");
      yield* analytics.flush;
    }).pipe(Effect.provide(Analytics.layer)),
);
