import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  pluginAuthorizationUrl,
  type EnvironmentId,
  type SharedPluginAuthorizeInput,
} from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { ensureLocalApi } from "../../localApi";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { pluginFailure } from "./pluginCatalog";

type Begin = Extract<SharedPluginAuthorizeInput, { action: "begin" }>;
type Attempt = { cancel: () => void };

export function usePluginAuthorization(
  environmentId: EnvironmentId,
  zh: boolean,
  refresh: () => Promise<boolean>,
) {
  const allowed = useAtomValue(
    serverEnvironment.authorizeSharedPlugin.permissionAtom(environmentId),
  );
  const send = useAtomCommand(serverEnvironment.authorizeSharedPlugin, { reportFailure: false });
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<{ url?: string }>();
  const current = useRef<Attempt | undefined>(undefined);

  const cancel = useStableCallback(() => {
    const attempt = current.current;
    current.current = undefined;
    attempt?.cancel();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release the temporary callback listener if the dialog or environment closes.
  useEffect(() => cancel, [cancel]);

  const begin = async (input: Begin) => {
    if (!allowed || current.current) return;
    const tab = window.desktopBridge ? null : window.open("", "_blank");
    if (tab) tab.opener = null;
    const attempt: Attempt = { cancel: () => tab?.close() };
    current.current = attempt;
    setPending({});
    setError(undefined);
    const start = await send({ environmentId, input });
    if (start._tag === "Failure" || start.value.status !== "pending") {
      tab?.close();
      if (current.current === attempt) {
        current.current = undefined;
        setPending(undefined);
        setError(
          pluginFailure(start._tag === "Failure" ? squashAtomCommandFailure(start) : undefined, zh),
        );
      }
      return;
    }
    const { requestId, url } = start.value;
    const request = (action: "cancel" | "wait") =>
      send({ environmentId, input: { action, id: input.id, requestId } });
    attempt.cancel = () => {
      void request("cancel");
    };
    if (current.current !== attempt) {
      attempt.cancel();
      return;
    }
    const target = URL.canParse(url) ? new URL(url) : undefined;
    if (
      !target ||
      target.username ||
      target.password ||
      target.origin + target.pathname !== pluginAuthorizationUrl(input.id)
    ) {
      tab?.close();
      cancel();
      setPending(undefined);
      setError(pluginFailure(undefined, zh));
      return;
    }
    setPending({ url });
    if (tab) tab.location.replace(url);
    else
      void ensureLocalApi()
        .shell.openExternal(url)
        .catch(() => undefined);
    const result = await request("wait");
    if (current.current !== attempt) return;
    current.current = undefined;
    setPending(undefined);
    if (result._tag === "Failure") setError(pluginFailure(squashAtomCommandFailure(result), zh));
    else await refresh();
  };
  return { allowed, begin, cancel, pending, error };
}
