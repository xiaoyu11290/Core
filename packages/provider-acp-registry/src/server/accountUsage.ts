import type { ProviderAccountUsage } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { Cookies, FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { AcpRegistrySettings } from "../settings.ts";

const Wallet = Schema.Struct({ currency: Schema.String, balance: Schema.String });
const decodeHarnessBalance = Schema.decodeUnknownOption(
  Schema.Struct({
    result: Schema.Struct({
      ok: Schema.Literal(true),
      value: Schema.Struct({
        status: Schema.Literal("ready"),
        value: Schema.Array(Wallet),
        bonusWallets: Schema.Array(Wallet),
      }),
    }),
  }),
);
const decodeApiBalance = Schema.decodeUnknownOption(
  Schema.Struct({
    balance_infos: Schema.Array(
      Schema.Struct({ currency: Schema.String, total_balance: Schema.String }),
    ),
  }),
);

export function sumWallets(wallets: ReadonlyArray<typeof Wallet.Type>) {
  const totals = new Map<string, number>();
  for (const { currency, balance } of wallets) {
    if (
      !/^[A-Z]{3}$/.test(currency) ||
      !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(balance)
    )
      continue;
    const total = (totals.get(currency) ?? 0) + Number(balance);
    if (Number.isFinite(total)) totals.set(currency, total);
  }
  return Array.from(totals, ([currency, amount]) => ({ currency, amount }));
}

const fetchHarnessBalance = Effect.fnUntraced(function* (url: string, version: string) {
  const entry = new URL(url);
  const http = yield* HttpClient.HttpClient;
  const session = yield* http.get(entry.href);
  const cookie = Cookies.toCookieHeader(session.cookies);
  if (session.status !== 303 || !cookie) return [];
  const now = yield* DateTime.now;
  const request = yield* HttpClientRequest.post(
    new URL("/api/account/getBalance", entry).href,
  ).pipe(
    HttpClientRequest.setHeader("Cookie", cookie),
    HttpClientRequest.bodyJson({
      type: "client-request",
      rpcId: "core-balance",
      method: "account/getBalance",
      payload: {
        args: {
          client: {
            version,
            locale: "en",
            timezoneOffsetSeconds: -DateTime.toDateUtc(now).getTimezoneOffset() * 60,
          },
        },
      },
    }),
  );
  const response = yield* http.execute(request);
  if (response.status !== 200) return [];
  return Option.match(decodeHarnessBalance(yield* response.json), {
    onNone: () => [],
    onSome: ({ result: { value } }) => sumWallets([...value.value, ...value.bonusWallets]),
  });
});

const fetchDeepSeekApiBalance = Effect.fnUntraced(function* (key: string) {
  const http = yield* HttpClient.HttpClient;
  const response = yield* http.get("https://api.deepseek.com/user/balance", {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (response.status !== 200) return [];
  return Option.match(decodeApiBalance(yield* response.json), {
    onNone: () => [],
    onSome: ({ balance_infos }) =>
      sumWallets(
        balance_infos.map(({ currency, total_balance }) => ({ currency, balance: total_balance })),
      ),
  });
});

const readHarnessBalance = Effect.fn("AcpRegistry.readHarnessBalance")(function* (
  settings: AcpRegistrySettings,
  environment: NodeJS.ProcessEnv,
  cwd: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const options = { cwd, env: environment, extendEnv: false, forceKillAfter: "1 second" } as const;
  const versionOutput = yield* spawner
    .spawn(ChildProcess.make(settings.commandPath, ["--version"], options))
    .pipe(
      Effect.flatMap((child) =>
        child.stdout.pipe(Stream.decodeText(), Stream.splitLines, Stream.runHead),
      ),
      Effect.scoped,
    );
  const version = Option.getOrUndefined(versionOutput)?.match(/\d+\.\d+\.\d+(?:-[\w.-]+)?/)?.[0];
  if (!version) return [];
  const host = yield* spawner.spawn(
    ChildProcess.make(
      settings.commandPath,
      ["--profile", "web", "--no-open", "--host", "127.0.0.1", "--port", "0"],
      options,
    ),
  );
  yield* host.stderr.pipe(Stream.runDrain, Effect.ignore, Effect.forkScoped);
  const launch = yield* host.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.map((line) => line.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w.-]+/)?.[0]),
    Stream.filter((url): url is string => url !== undefined),
    Stream.runHead,
  );
  if (Option.isNone(launch)) return [];
  // Authenticate only to the loopback host started above. Account credentials
  // remain inside Harness and are never copied into Core.
  return yield* fetchHarnessBalance(launch.value, version);
});

export const readDeepSeekAccountUsage = Effect.fn("AcpRegistry.readDeepSeekAccountUsage")(
  function* (settings: AcpRegistrySettings, environment: NodeJS.ProcessEnv, cwd: string) {
    const key = environment.DEEPSEEK_API_KEY?.trim();
    const balance = key
      ? fetchDeepSeekApiBalance(key)
      : readHarnessBalance(settings, environment, cwd).pipe(Effect.scoped);
    const amounts = yield* balance.pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.withTracerEnabled(false),
      Effect.timeout(key ? "20 seconds" : "90 seconds"),
      Effect.orElseSucceed(() => []),
    );
    return {
      kind: "money",
      checkedAt: DateTime.formatIso(yield* DateTime.now),
      amounts,
    } satisfies ProviderAccountUsage;
  },
);

const decodeModelCredits = Schema.decodeUnknownOption(
  Schema.Struct({
    models: Schema.Array(
      Schema.Struct({ id: Schema.String, credits: Schema.optional(Schema.String) }),
    ),
  }),
);

export function parseCreditMultiplier(credits: unknown): number | undefined {
  if (typeof credits !== "string") return undefined;
  const value = Number(credits.trim().match(/^x(\d+(?:\.\d+)?)(?:\s+credits)?$/i)?.[1]);
  return Number.isFinite(value) ? value : undefined;
}

export function readModelMultipliers(productJson: string) {
  let product: unknown;
  try {
    product = JSON.parse(productJson);
  } catch {
    return [];
  }
  return Option.match(decodeModelCredits(product), {
    onNone: () => [],
    onSome: ({ models }) =>
      models.flatMap(({ id, credits }) => {
        const multiplier = parseCreditMultiplier(credits);
        return id.trim() && multiplier !== undefined ? [{ id, multiplier }] : [];
      }),
  });
}

export const readWorkBuddyAccountUsage = Effect.fn("AcpRegistry.readWorkBuddyAccountUsage")(
  function* (settings: AcpRegistrySettings, environment: NodeJS.ProcessEnv) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = environment.WORKBUDDY_CONFIG_DIR || environment.CODEBUDDY_CONFIG_DIR;
    const bundled = environment.ACC_PRODUCT_CONFIG_PATH;
    const multipliers = new Map<string, number>();
    if (bundled) {
      const models = yield* fs.readFileString(bundled).pipe(
        Effect.map(readModelMultipliers),
        Effect.orElseSucceed(() => []),
      );
      for (const { id, multiplier } of models) multipliers.set(id, multiplier);
    }
    if (root) {
      const cache = path.join(root, "cache", "acc-product-config-v3.json");
      const models = yield* fs.readFileString(cache).pipe(
        Effect.map(readModelMultipliers),
        Effect.orElseSucceed(() => []),
      );
      for (const { id, multiplier } of models) multipliers.set(id, multiplier);
    }
    return {
      kind: "credits",
      ...settings.workBuddyCreditSnapshot,
      modelMultipliers: Object.fromEntries(multipliers),
    } satisfies ProviderAccountUsage;
  },
);
