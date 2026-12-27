"use client";

import {
  type ComponentPropsWithRef,
  createContext,
  createElement,
  type RefObject,
  useContext,
  useEffect,
  useRef,
} from "react";

/** A shell menu or utility is opening, giving the reminders window its space. */
export const PanelOpeningContext = createContext<() => void>(() => {});

export function usePanelOpening() {
  return useContext(PanelOpeningContext);
}

/** Return focus as the panel closes, while its exit animation is still playing. */
export function usePanelReturnFocus(open: boolean, returnTo?: RefObject<HTMLElement | null>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    const closing = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closing) return;
    const target = returnTo?.current ?? trigger.current;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body || active.closest("[data-exiting]")) {
        target?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [open, returnTo]);
  return trigger;
}

/** Leave the closing panel visible for its animation, with its controls already inactive. */
export function renderShellPanel(
  props: ComponentPropsWithRef<"div">,
  { isExiting }: { isExiting: boolean },
) {
  return createElement("div", { ...props, inert: isExiting });
}
