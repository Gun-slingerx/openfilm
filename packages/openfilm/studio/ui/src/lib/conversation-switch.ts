/** A conversation can be read before its editing document is ready. Keep that document inert. */
import { useSyncExternalStore } from 'react';
type State = { busy: boolean; empty?: boolean; error?: string };
let state: State = { busy: false };
const listeners = new Set<() => void>();
export function setConversationSwitch(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}
export function useConversationSwitch(): State {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => state);
}
