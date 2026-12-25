"use client";

import { useEffect, useRef } from "react";
import { holdUnsavedWork } from "./unsaved-work-state";

export { hasUnsavedWork, holdUnsavedWork } from "./unsaved-work-state";

/** Holds a window's or an editor's typed work for as long as it is shown. */
export function useUnsavedWork(dirty: boolean): void {
  const latest = useRef(dirty);
  latest.current = dirty;
  useEffect(() => holdUnsavedWork(() => latest.current), []);
}
