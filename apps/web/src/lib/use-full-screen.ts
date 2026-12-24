"use client";

import { useCallback, useEffect, useState } from "react";

/** Covers the bars around a page. Menus and dialogs, which open in the body, stay above it. */
export const FULL_SCREEN_CLASS = "fixed inset-0 z-40 overflow-auto";

/**
 * Shows one part of a page alone. The browser is asked for the whole screen as well; where it
 * refuses, the part still fills the window. Escape leaves both.
 */
export function useFullScreen() {
  const [on, setOn] = useState(false);
  const enter = useCallback(() => {
    setOn(true);
    // The whole document: an element of its own would hide menus and dialogs, which lie outside.
    document.documentElement.requestFullscreen?.().catch(() => {});
  }, []);
  const leave = useCallback(() => {
    setOn(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);
  useEffect(() => {
    if (!on) return;
    document.documentElement.dataset.fullScreen = "";
    const changed = () => {
      if (!document.fullscreenElement) setOn(false);
    };
    const pressed = (event: KeyboardEvent) => {
      // An open menu or dialog takes the key first.
      if (event.key === "Escape" && !event.defaultPrevented) leave();
    };
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("keydown", pressed);
    return () => {
      delete document.documentElement.dataset.fullScreen;
      document.removeEventListener("fullscreenchange", changed);
      document.removeEventListener("keydown", pressed);
    };
  }, [on, leave]);
  // Another page must not stay without its browser bars.
  useEffect(
    () => () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    },
    [],
  );
  return { on, enter, leave };
}
