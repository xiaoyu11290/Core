import { useAtom } from "@effect/atom-react";
import type { ReactNode } from "react";
import { CoreConversationsScreen } from "../../core/CoreWorkspace";
import { allChatsAtom, corePhone } from "../../core/corePhone";

export function AndroidConversationList({ children }: { children: ReactNode }) {
  const [allChats, setAllChats] = useAtom(allChatsAtom);
  return corePhone && !allChats ? (
    <CoreConversationsScreen allChats={() => setAllChats(true)} />
  ) : (
    children
  );
}
