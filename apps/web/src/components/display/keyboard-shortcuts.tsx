"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { moduleListDefaultPath, orgBasePath } from "@/lib/crm-paths";
import { clashesWithCommands, useCommandKeys } from "@/lib/display/command-keys";
import { createMatcher, isTypingIn, keysInUse, pressOf } from "@/lib/display/shortcuts";
import { useDisplay } from "./display-provider";
import { LandmarkMenu } from "./landmarks";
import { ShortcutsDialog } from "./shortcuts-dialog";

/** The person's keyboard shortcuts on the pages of an organization, off until switched on. */
export function KeyboardShortcuts({ orgSlug }: { orgSlug: string }) {
  const [open, setOpen] = useState<"shortcuts" | "landmarks" | null>(null);
  useShortcuts(orgSlug, setOpen);
  return (
    <>
      <LandmarkMenu
        isOpen={open === "landmarks"}
        onOpenChange={(shown) => setOpen(shown ? "landmarks" : null)}
      />
      <ShortcutsDialog
        orgSlug={orgSlug}
        isOpen={open === "shortcuts"}
        onOpenChange={(shown) => setOpen(shown ? "shortcuts" : null)}
      />
    </>
  );
}

const isShown = (one: Element) => one.getClientRects().length > 0;
const isInactive = (one: Element) => Boolean(one.closest("[inert],[aria-hidden='true']"));
/** Whether a window lies over this element and keeps everybody away from it. */
const isBehindWindow = (one: Element) =>
  isInactive(one) ||
  [...document.querySelectorAll("[aria-modal='true']")].some(
    (window) => !isInactive(window) && isShown(window) && !window.contains(one),
  );

/** Presses the control of the page that carries `data-shortcut`; false when there is none. */
function press(action: string): boolean {
  const control = [...document.querySelectorAll<HTMLElement>(`[data-shortcut="${action}"]`)].find(
    (one) => !one.matches(":disabled,[aria-disabled=true]") && isShown(one) && !isBehindWindow(one),
  );
  if (!control) return false;
  control.focus();
  control.click();
  return true;
}

function useShortcuts(orgSlug: string, show: (open: "shortcuts" | "landmarks") => void) {
  const { settings } = useDisplay();
  const router = useRouter();
  const { shortcuts, landmarks, shortcutKeys } = settings;
  const commandKeys = useCommandKeys();
  const latest = useRef({ router, show });
  latest.current = { router, show };

  useEffect(() => {
    if (!shortcuts && !landmarks) return;
    const all = keysInUse(shortcutKeys);
    const keys = shortcuts ? all : { landmarks: all.landmarks ?? "" };
    if (!landmarks) keys.landmarks = "";
    // The command window keeps its own keys; an action on the same ones waits for others.
    for (const [action, wanted] of Object.entries(keys))
      if (clashesWithCommands(wanted, commandKeys)) keys[action] = "";
    const matcher = createMatcher(() => keys);
    const run = (action: string, covered: boolean): boolean => {
      const { router, show } = latest.current;
      // An open window keeps its page; a control inside of it may still be pressed.
      if (covered) return press(action);
      if (action === "showShortcuts") show("shortcuts");
      else if (action === "landmarks") show("landmarks");
      else if (action === "home") router.push(orgBasePath(orgSlug));
      else if (action.startsWith("tab:"))
        router.push(moduleListDefaultPath(orgSlug, action.slice(4)));
      else return press(action);
      return true;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const target = event.target;
      // Enter in a plain field saves the form it stands in.
      if (
        shortcuts &&
        event.key === "Enter" &&
        target instanceof HTMLInputElement &&
        isTypingIn(target) &&
        target.getAttribute("role") !== "combobox" &&
        target.getAttribute("aria-expanded") !== "true" &&
        target.closest("[data-record-form-shell] form")
      ) {
        if (press("save")) event.preventDefault();
        return;
      }
      const pressed = pressOf(event);
      if (!pressed) return;
      const plain = !/^(ctrl|alt)\+/.test(pressed);
      // Keys of an open window or menu belong to it; a passing notice (in its region) is none.
      const covered = [
        ...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"]'),
      ].some((one) => !isInactive(one) && !one.closest('[role="region"]'));
      if (plain && (isTypingIn(target) || covered)) {
        matcher.clear();
        return;
      }
      const { action, waiting } = matcher.press(pressed, event.timeStamp);
      // A letter that may begin a sequence can also begin one of the command window.
      if (
        (action && run(action, covered)) ||
        (waiting && !/^(shift\+)?[\p{L}\p{N}]$/u.test(pressed))
      )
        event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [orgSlug, shortcuts, landmarks, shortcutKeys, commandKeys]);
}
