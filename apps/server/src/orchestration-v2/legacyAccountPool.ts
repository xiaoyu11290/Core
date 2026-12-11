// Historic PR #6 work must not be dispatched by the newer runtime, even when
// an old message was accepted into the queue before the account pool retired.
export function isRetiredAccountPoolContinuation(id: string): boolean {
  return id.startsWith("account-failover:");
}

export const RETIRED_ACCOUNT_POOL_CONTINUATION =
  "Backup account switching has been retired. Retry explicitly using the original connection, or choose a separate Agent connection.";

export const RETIRED_ACCOUNT_POOL_ROUTE_UNAVAILABLE =
  "The previous account is unavailable. No other account was used. Reconnect the original account in Agent connections, or explicitly choose a separate connection.";
