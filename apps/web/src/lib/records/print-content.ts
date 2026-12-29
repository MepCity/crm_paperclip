"use client";

import { createContext, useContext, useEffect, useId } from "react";

/** Record sections rendered on paper expand their tables and leave out interactive controls. */
export const PrintContent = createContext(false);
export const PrintTableTitle = createContext<string | undefined>(undefined);
export const usePrintContent = () => useContext(PrintContent);

export type PrintLoad = "loading" | "error" | "ready";
/** Takes what a list with a loader of its own has; the page is printed when all are there. */
export const PrintLoads = createContext<((id: string, load: PrintLoad) => void) | null>(null);
export function usePrintLoad(load: PrintLoad) {
  const report = useContext(PrintLoads);
  const id = useId();
  useEffect(() => {
    report?.(id, load);
    return () => report?.(id, "ready");
  }, [report, id, load]);
}
