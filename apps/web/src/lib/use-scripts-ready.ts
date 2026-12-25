import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * False in the server's page and until the browser runs the component. A form whose button works
 * before that is sent by the browser itself: the page loads again and what was typed is gone.
 */
export function useScriptsReady(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}
