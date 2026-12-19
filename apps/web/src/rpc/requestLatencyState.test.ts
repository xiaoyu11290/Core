import { WS_METHODS } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import {
  acknowledgeRpcRequest,
  subscribeSlowRpcAckRequests,
  trackRpcRequestSent,
} from "./requestLatencyState";

it("lets the maintenance indicator cover a long install while other slow RPCs still warn", () => {
  vi.useFakeTimers();
  let pending: string[] = [];
  const unsubscribe = subscribeSlowRpcAckRequests(
    (requests) => {
      pending = requests.map((request) => request.tag);
    },
    (environment) => environment === "local",
  );
  try {
    trackRpcRequestSent(
      "install",
      WS_METHODS.serverUpdateProvider,
      "server.updateProvider",
      "local",
    );
    trackRpcRequestSent("remote", WS_METHODS.serverUpdateProvider, "unreported update", "remote");
    trackRpcRequestSent("board", WS_METHODS.coreTaskBoard);
    trackRpcRequestSent("refresh", WS_METHODS.vcsRefreshStatus);
    vi.advanceTimersByTime(15_000);
    expect(pending).toEqual([WS_METHODS.coreTaskBoard]);
    acknowledgeRpcRequest("board");
    vi.advanceTimersByTime(105_000);
    expect(pending).toEqual(["unreported update", WS_METHODS.vcsRefreshStatus]);
    acknowledgeRpcRequest("remote");
    acknowledgeRpcRequest("refresh");
    vi.advanceTimersByTime(410_000);
    expect(pending).toEqual([]);
    vi.advanceTimersByTime(30 * 60_000);
    expect(pending).toEqual([WS_METHODS.serverUpdateProvider]);
    acknowledgeRpcRequest("install");
    expect(pending).toEqual([]);
  } finally {
    unsubscribe();
    for (const id of ["install", "board", "refresh", "remote"]) acknowledgeRpcRequest(id);
    vi.useRealTimers();
  }
});
