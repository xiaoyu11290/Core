import { expect, it } from "vite-plus/test";
import { makeNetworkPathTracker, mobileApplicationActiveWakeup } from "./app-state-wakeups";

it("probes a returning path even if the phone reconnects to the same Wi-Fi", () => {
  const changed = makeNetworkPathTracker();
  const wifi = { type: "WIFI", isConnected: true };
  expect(changed(wifi)).toBe(false);
  expect(changed(wifi)).toBe(false);
  expect(changed({ isConnected: false })).toBe(false);
  expect(changed({})).toBe(false);
  expect(changed(wifi)).toBe(true);
  expect(changed(wifi)).toBe(false);
  expect(changed({ type: "CELLULAR", isConnected: true })).toBe(true);
  expect(changed({ isConnected: true })).toBe(false);
  expect(changed(wifi)).toBe(true);
  expect(mobileApplicationActiveWakeup(1000, 1500)).toBe("application-active-probe");
  expect(mobileApplicationActiveWakeup(1000, 21000)).toBe("application-active-long");
});
