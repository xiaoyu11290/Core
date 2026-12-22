import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";
import { CoreConversationsScreen } from "../../core/CoreWorkspace";
import { allChatsAtom, corePhone } from "../../core/corePhone";

export function useCoreConversationList() {
  const allChats = useAtomValue(allChatsAtom);
  return corePhone && !allChats;
}

export function AndroidConversationList({ children }: { children: ReactNode }) {
  const setAllChats = useAtomSet(allChatsAtom);
  return useCoreConversationList() ? (
    <CoreConversationsScreen allChats={() => setAllChats(true)} />
  ) : (
    children
  );
}
