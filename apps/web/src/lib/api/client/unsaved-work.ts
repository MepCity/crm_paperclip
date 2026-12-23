"use client";

import { useEffect, useRef } from "react";

const held = new Set<() => boolean>();

/** Tells the client that typed work exists while `isDirty` answers yes; returns the release. */
export function holdUnsavedWork(isDirty: () => boolean): () => void {
  held.add(isDirty);
  return () => {
    held.delete(isDirty);
  };
}

/** Whether leaving the page now would lose something the user typed. */
export function hasUnsavedWork(): boolean {
  return [...held].some((isDirty) => isDirty());
}

/** Holds a window's or an editor's typed work for as long as it is shown. */
export function useUnsavedWork(dirty: boolean): void {
  const latest = useRef(dirty);
  latest.current = dirty;
  useEffect(() => holdUnsavedWork(() => latest.current), []);
}
