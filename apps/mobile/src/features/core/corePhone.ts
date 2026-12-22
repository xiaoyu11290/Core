import Constants from "expo-constants";
import { Atom } from "effect/reactivity";

export const corePhone =
  Constants.expoConfig?.extra?.iosPersonalTeamBuild === true ||
  Constants.expoConfig?.extra?.androidPersonalBuild === true ||
  (process.env.EXPO_PUBLIC_CORE_MOBILE === "1" && __DEV__);
export const newConversationTitle = corePhone ? "New chat" : "New thread";
export const restoreConversationAtom = Atom.make(true).pipe(Atom.keepAlive);
export const allChatsAtom = Atom.make(false).pipe(Atom.keepAlive);
