import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import {
  peekPairingTokenFromUrl,
  stripPairingTokenFromUrl,
  submitServerAuthCredential,
} from "../environments/primary";
import { useI18n } from "../i18n/WebI18nContext";

export const Route = createFileRoute("/pair")({
  beforeLoad: ({ context }) => {
    const { authGateState } = context;
    if (authGateState.status !== "requires-auth") throw redirect({ to: "/", replace: true });
    return { authGateState };
  },
  component: PairRoute,
});

function PairRoute() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { authGateState } = Route.useRouteContext();
  const [token] = useState(peekPairingTokenFromUrl);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState(authGateState.errorMessage ?? "");
  const [busy, setBusy] = useState(false);
  const submitted = useRef(false);
  async function submit(value: string) {
    setBusy(true);
    setError("");
    try {
      await submitServerAuthCredential(value);
      router.history.replace("/");
      router.history.flush();
      window.location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("pairing.authenticationFailed"));
      setBusy(false);
    }
  }
  const pairFromLink = useEffectEvent(submit);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exchange the URL credential once, including across Strict Mode effect replays
  useEffect(() => {
    if (!token || submitted.current) return;
    submitted.current = true;
    stripPairingTokenFromUrl();
    void pairFromLink(token);
  }, [token]);
  const zh = locale === "zh-CN";
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={t("pairing.title")}
        description={
          authGateState.auth.bootstrapMethods.includes("one-time-token")
            ? t("pairing.auth.tokenOnly")
            : t("pairing.auth.desktopOnly")
        }
      />
      <form
        aria-busy={busy}
        className="mt-5 grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && typed.trim()) void submit(typed.trim());
        }}
      >
        <label htmlFor="pair-token" className="text-sm font-medium">
          {t("pairing.token.label")}
        </label>
        <Input
          id="pair-token"
          type="password"
          placeholder={t("pairing.token.placeholder")}
          autoComplete="off"
          spellCheck={false}
          value={typed}
          disabled={busy}
          onChange={(event) => setTyped(event.target.value)}
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button disabled={busy || !typed.trim()} type="submit">
          {busy ? t("pairing.submitting") : zh ? "连接" : "Connect"}
        </Button>
      </form>
    </StandalonePage>
  );
}
