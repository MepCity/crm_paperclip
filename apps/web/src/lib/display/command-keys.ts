import { keysClash, shortcutKey } from "@crm/core/command-window/model";
import { useSyncExternalStore } from "react";

/*
 * The command window has keys of its own (ADR 0058) that also work outside of fields. It tells
 * them here while they are switched on, so that no key ever does two things (ADR 0061).
 */
const NONE: readonly string[] = [];
let live = NONE;
const listeners = new Set<() => void>();

export function setCommandKeys(keys: readonly string[]) {
  if (keys.join(" ") === live.join(" ")) return;
  live = keys;
  for (const tell of listeners) tell();
}
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => listeners.delete(tell);
};
/** Keys the command window listens to now, such as `cc`. */
export const useCommandKeys = () =>
  useSyncExternalStore(
    subscribe,
    () => live,
    () => NONE,
  );

/** Keys such as `z c` the way the command window hears them; null when it does not. */
function heard(keys: string): string | null {
  const presses = keys.split(" ").map((press) => shortcutKey(press.replace(/^shift\+/, "")));
  return presses.includes(null) ? null : presses.join("");
}
/** Whether keys of a page shortcut and of the command window would get in each other's way. */
export function clashesWithCommands(keys: string, commands: readonly string[]): boolean {
  const own = keys ? heard(keys) : null;
  return own !== null && commands.some((one) => keysClash(own, one));
}
