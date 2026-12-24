"use client";

import { COMMAND_LIMITS, KEY_PAUSE_MS, shortcutKey } from "@crm/core/command-window/model";
import { useEffect, useRef } from "react";

/** Where letters are typed or already mean something. */
const TYPING =
  "input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=combobox], [role=menu], [role=listbox], [aria-haspopup=listbox], [role=grid], [role=tree]";
const WINDOWS = "[role=dialog], [role=alertdialog], [aria-modal=true]";

const visible = (element: Element) =>
  !element.closest("[hidden], [inert]") && (element as HTMLElement).getClientRects().length > 0;

/**
 * Runs what the person's keys mean when they are pressed one after the other. Only outside of
 * fields and windows, and never with a modifier key: those belong to the browser.
 */
export function useShortcuts(shortcuts: ReadonlyMap<string, () => void> | null) {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  const isOn = shortcuts !== null;
  useEffect(() => {
    if (!isOn) return;
    let typed = "";
    let last = 0;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Shift") return;
      const key = event.ctrlKey || event.metaKey || event.altKey ? null : shortcutKey(event.key);
      const target = event.target instanceof Element ? event.target : null;
      if (
        key === null ||
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        target?.closest(TYPING) ||
        [...document.querySelectorAll(WINDOWS)].some(visible)
      ) {
        typed = "";
        return;
      }
      typed = event.timeStamp - last <= KEY_PAUSE_MS ? typed + key : key;
      last = event.timeStamp;
      typed = typed.slice(-COMMAND_LIMITS.keys);
      const [match] = [...(latest.current ?? [])]
        .filter(([keys]) => typed.endsWith(keys))
        .sort(([a], [b]) => b.length - a.length);
      if (!match) return;
      typed = "";
      event.preventDefault();
      match[1]();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOn]);
}
