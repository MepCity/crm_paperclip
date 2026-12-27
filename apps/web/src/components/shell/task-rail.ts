"use client";

import { createContext, useContext, useLayoutEffect } from "react";

export const TaskRailContext = createContext<((active: boolean) => void) | null>(null);

/** Fold the desktop rail while a task shares its URL with the page that launched it. */
export function useTaskRail(active: boolean) {
  const setActive = useContext(TaskRailContext);
  useLayoutEffect(() => {
    if (!setActive || !active) return;
    setActive(true);
    return () => setActive(false);
  }, [active, setActive]);
}
