"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { moduleListDefaultPath, orgBasePath } from "@/lib/crm-paths";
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

/** Presses the control of the page that carries `data-shortcut`; false when there is none. */
function press(action: string): boolean {
  const control = [...document.querySelectorAll<HTMLElement>(`[data-shortcut="${action}"]`)].find(
    (one) => !one.matches(":disabled,[aria-disabled=true]") && one.getClientRects().length,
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
  const latest = useRef({ router, show });
  latest.current = { router, show };

  useEffect(() => {
    if (!shortcuts && !landmarks) return;
    const all = keysInUse(shortcutKeys);
    const keys = shortcuts ? all : { landmarks: all.landmarks ?? "" };
    if (!landmarks) keys.landmarks = "";
    const matcher = createMatcher(() => keys);
    const run = (action: string): boolean => {
      const { router, show } = latest.current;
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
      ].some((one) => !one.closest('[role="region"]'));
      if (plain && (isTypingIn(target) || covered)) {
        matcher.clear();
        return;
      }
      const { action, waiting } = matcher.press(pressed, event.timeStamp);
      if ((action && run(action)) || waiting) event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [orgSlug, shortcuts, landmarks, shortcutKeys]);
}
