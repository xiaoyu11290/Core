// @effect-diagnostics nodeBuiltinImport:off - One ephemeral loopback listener per native OAuth flow.
import * as NodeHttp from "node:http";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { pluginError } from "./results.ts";

function reply(response: NodeHttp.ServerResponse, status: number, title: string, detail: string) {
  response.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    Connection: "close",
  });
  response.end(
    '<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Core</title>' +
      "<style>:root{color-scheme:light dark;font:16px system-ui}body{display:grid;min-height:90vh;place-items:center}main{max-width:26rem;padding:2rem}b{color:#42a36c}h1{font-size:1.6rem}p{opacity:.74;line-height:1.65}</style>" +
      "<main><b>Core</b><h1>" +
      title +
      "</h1><p>" +
      detail +
      "</p></main></html>",
  );
}

export const openCallback = Effect.fn("PluginOAuth.openCallback")(function* (
  state: string,
  issuer: string,
  localhost: boolean,
) {
  const returned = Promise.withResolvers<{
    code: string | null;
    response: NodeHttp.ServerResponse;
  }>();
  let used = false;
  let redirect: URL | undefined;
  const server = yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        new Promise<NodeHttp.Server>((resolve, reject) => {
          const listener = NodeHttp.createServer(
            { requestTimeout: 10_000, headersTimeout: 8_000 },
            (req, res) => {
              const raw = req.url ?? "";
              const url =
                redirect && raw.startsWith("/") && URL.canParse(raw, redirect.href)
                  ? new URL(raw, redirect)
                  : undefined;
              const params = url?.searchParams;
              if (
                !redirect ||
                req.method !== "GET" ||
                req.headers.host !== redirect.host ||
                !url ||
                url.origin !== redirect.origin ||
                url.pathname !== redirect.pathname ||
                !params ||
                params.getAll("state").length !== 1 ||
                params.get("state") !== state ||
                params.getAll("iss").length > 1 ||
                (params.has("iss") && params.get("iss") !== issuer) ||
                params.getAll("code").length + params.getAll("error").length !== 1 ||
                used
              ) {
                reply(res, 400, "无法验证这次授权", "请从 Core 的插件设置重新打开授权页。");
                return;
              }
              used = true;
              returned.resolve({ code: params.get("code"), response: res });
            },
          );
          listener.on("error", reject);
          listener.listen(0, "127.0.0.1", () => resolve(listener));
        }),
      catch: () => pluginError("callback"),
    }),
    (listener) =>
      Effect.sync(() => {
        listener.close();
        listener.closeAllConnections();
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") return yield* pluginError("callback");
  redirect = new URL(
    (localhost ? "http://localhost:" : "http://127.0.0.1:") +
      address.port +
      (localhost ? "/" : "/oauth/callback"),
  );
  const receive = Effect.gen(function* () {
    const { response, code } = yield* Effect.promise(() => returned.promise);
    const zh = !(response.req.headers["accept-language"] ?? "zh").startsWith("en");
    yield* Effect.addFinalizer((exit) =>
      Effect.sync(() => {
        if (Exit.isSuccess(exit)) {
          reply(
            response,
            200,
            zh ? "已连接到 Core" : "Connected to Core",
            zh
              ? "授权已完成。可以关闭此页面，回到 Core 试用插件。"
              : "You can close this page and return to Core to try the plugin.",
          );
        } else {
          reply(
            response,
            400,
            zh ? "授权没有完成" : "Connection failed",
            zh
              ? "请回到 Core 查看原因或重新连接。"
              : "Return to Core to review the error or try again.",
          );
        }
      }),
    );
    if (!code) return yield* pluginError("authorization-denied");
    return code;
  });
  return { redirectUri: redirect.href, receive };
});
