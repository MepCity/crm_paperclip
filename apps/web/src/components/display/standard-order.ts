"use client";

import { useEffect } from "react";
import { useUiTranslations } from "@/i18n/client-provider";

const STOPS =
  'a[href],button,input:not([type="hidden"]),select,textarea,summary,iframe,[tabindex],[contenteditable="true"]';

const isShown = (element: HTMLElement) =>
  element.getClientRects().length > 0 &&
  getComputedStyle(element).visibility !== "hidden" &&
  !element.closest("[inert]");
const isOff = (element: HTMLElement) => element.matches(":disabled");

/** Controls in the order of the page, with those that are switched off. */
export function stopsIn(root: ParentNode): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(STOPS)].filter(isShown);
  const radios = new Map<string, HTMLInputElement>();
  for (const one of all)
    if (one instanceof HTMLInputElement && one.type === "radio" && one.name && one.checked)
      radios.set(one.name, one);
  return all.filter((one) => {
    if (one.hasAttribute("data-order-stand-in")) return false;
    // A group of radio buttons, a set of tabs or a menu is one stop; the arrows move inside it.
    if (one instanceof HTMLInputElement && one.type === "radio" && radios.has(one.name))
      return radios.get(one.name) === one;
    return isOff(one) || one.tabIndex >= 0;
  });
}

/**
 * Tab goes through the page from its first element to its last and does not jump over controls
 * that are switched off. A browser never gives such a control the keyboard, so an invisible
 * stand-in takes its place: it is announced with the name of the control and as unavailable.
 */
export function useStandardOrder(on: boolean) {
  const t = useUiTranslations();
  useEffect(() => {
    if (!on) return;
    let standIn: HTMLElement | null = null;
    let standsFor: HTMLElement | null = null;
    const remove = () => {
      standIn?.remove();
      standIn = null;
      standsFor = null;
    };
    const stand = (control: HTMLElement) => {
      remove();
      const box = control.getBoundingClientRect();
      const one = document.createElement("div");
      one.tabIndex = 0;
      one.setAttribute("role", "button");
      one.setAttribute("aria-disabled", "true");
      one.setAttribute("data-order-stand-in", "");
      const label =
        control.getAttribute("aria-label") ||
        (control as HTMLInputElement).labels?.[0]?.textContent ||
        control.textContent ||
        control.title;
      one.setAttribute("aria-label", (label ?? "").trim() || t("display.offControl"));
      if (control.title) one.title = control.title;
      Object.assign(one.style, {
        position: "fixed",
        left: `${box.x}px`,
        top: `${box.y}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
        outline: "2px solid var(--color-focus-ring)",
        outlineOffset: "2px",
        borderRadius: "6px",
        zIndex: "60",
        pointerEvents: "none",
      });
      // Beside the control, so a window that keeps the keyboard inside keeps the stand-in too.
      control.after(one);
      standIn = one;
      standsFor = control;
      one.addEventListener("blur", () => standIn === one && remove());
      one.focus({ preventScroll: true });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented || event.ctrlKey || event.altKey) return;
      const window = [
        ...document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"]'),
      ]
        .filter(isShown)
        .at(-1);
      const root = window?.contains(document.activeElement) ? window : document;
      const stops = stopsIn(root);
      const from = standsFor ?? (document.activeElement as HTMLElement | null);
      if (!from || from === document.body) {
        const first = event.shiftKey ? stops.at(-1) : stops[0];
        if (!first) return;
        event.preventDefault();
        if (isOff(first)) stand(first);
        else first.focus();
        return;
      }
      const place = stops.indexOf(from);
      const next = place >= 0 ? stops[place + (event.shiftKey ? -1 : 1)] : undefined;
      // Without a neighbour the browser or the window decides where the keyboard goes.
      if (!next || (!isOff(next) && !standsFor)) return;
      event.preventDefault();
      next.scrollIntoView?.({ block: "nearest" });
      if (isOff(next)) stand(next);
      else {
        remove();
        next.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      remove();
    };
  }, [on, t]);
}
