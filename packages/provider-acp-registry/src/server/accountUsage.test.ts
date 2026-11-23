import { expect, it } from "vite-plus/test";
import { readModelMultipliers, sumWallets } from "./accountUsage.ts";

it("sums recharge and bonus wallets only within the same currency", () => {
  expect(
    sumWallets([
      { currency: "CNY", balance: "9.25" },
      { currency: "USD", balance: "0E-16" },
      { currency: "CNY", balance: ".75" },
      { currency: "USD", balance: "Infinity" },
      { currency: "?", balance: "999" },
    ]),
  ).toEqual([
    { currency: "CNY", amount: 10 },
    { currency: "USD", amount: 0 },
  ]);
});

it("preserves zero and decimal vendor multipliers by exact model ID", () => {
  expect(
    readModelMultipliers(
      JSON.stringify({
        models: [
          { id: "hy-free", credits: "x0.00" },
          { id: "glm", credits: "x0.69 credits" },
          { id: "glm-preview", credits: "" },
          { id: "another", credits: "0.69 per request" },
        ],
      }),
    ),
  ).toEqual([
    { id: "hy-free", multiplier: 0 },
    { id: "glm", multiplier: 0.69 },
  ]);
  expect(readModelMultipliers("{")).toEqual([]);
});
