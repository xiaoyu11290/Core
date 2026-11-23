import type { ProviderAccountUsage } from "@t3tools/contracts";

export function formatCreditMultiplier(multiplier: number, locale: string) {
  return `×${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(multiplier)}`;
}

export function formatProviderAccountUsage(usage: ProviderAccountUsage, locale: string): string {
  const chinese = locale.startsWith("zh");
  if (usage.kind === "credits") {
    return usage.amount === undefined
      ? chinese
        ? "积分待记录"
        : "Credits not recorded"
      : chinese
        ? `${Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(usage.amount)} 积分`
        : `${Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(usage.amount)} credits`;
  }
  return (
    usage.amounts
      .map(({ currency, amount }) => {
        const format = Intl.NumberFormat(locale, { style: "currency", currency });
        return amount > 0 && amount < 0.01 && format.resolvedOptions().maximumFractionDigits === 2
          ? `<${format.format(0.01)}`
          : format.format(amount);
      })
      .join(" · ") || (chinese ? "余额暂不可用" : "Balance unavailable")
  );
}
