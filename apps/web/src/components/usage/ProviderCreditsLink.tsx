import { isWebUrl } from "../../browser/webUrl";
import { useI18n } from "../../i18n/WebI18nContext";
import { ensureLocalApi } from "../../localApi";

export function ProviderCreditsLink({ url }: { readonly url: string }) {
  const { locale } = useI18n();
  if (!isWebUrl(url)) return null;
  return (
    <button
      type="button"
      className="shrink-0 rounded-sm text-xs font-medium text-primary hover:underline focus-visible:outline-2"
      onClick={() => void ensureLocalApi().shell.openExternal(url)}
    >
      {locale === "zh-CN" ? "查看官网积分" : "View credits online"}
    </button>
  );
}
