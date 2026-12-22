"use client";

import { useCallback, useSyncExternalStore } from "react";

const CHANGED = "documents:folder";

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(CHANGED, listener);
  };
}

/** The open folder lives in `?folder=`, so reload, links and the back button keep the place. */
export function useFolderParam(): [string | null, (id: string) => void] {
  const folder = useSyncExternalStore(
    subscribe,
    () => new URLSearchParams(window.location.search).get("folder"),
    () => null,
  );
  const open = useCallback((id: string) => {
    window.history.pushState(null, "", `?${new URLSearchParams({ folder: id })}`);
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return [folder, open];
}
