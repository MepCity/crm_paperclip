"use client";

import { useCallback, useEffect, useRef } from "react";

/** Marks the extra history entry that lets the guard see the browser's Back button. */
export const LEAVE_GUARD_STATE_KEY = "crmLeaveGuard";

export interface LeaveRequest {
  /** Carries out the navigation the user asked for. */
  leave: () => void;
  /** Restores the guard after the user chose to stay. */
  stay: () => void;
}

export interface LeaveGuardOptions {
  /** Whether leaving now would lose changes. Read on every attempt, never cached. */
  isDirty: () => boolean;
  /** Opens the "unsaved changes" question. */
  ask: (request: LeaveRequest) => void;
  /** Moves the app to an in-app path (the router push the form already uses). */
  navigate: (path: string) => void;
}

function isGuardEntry(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    (state as Record<string, unknown>)[LEAVE_GUARD_STATE_KEY] === true
  );
}

/** The in-app path an ordinary left click on this anchor would open, or null when it stays here. */
export function guardedLinkTarget(event: MouseEvent): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target instanceof Element ? event.target : null;
  const anchor = target?.closest("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.hasAttribute("download")) return null;
  if (anchor.target && anchor.target !== "_self") return null;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search) {
    return null;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Asks before a changed form is left by an in-app link, the browser's Back button or a reload.
 * Links and Back open the app's own question; a reload or tab close can only use the browser's.
 * While the form is changed, one extra history entry sits on top of the form's own, so Back lands
 * on the form's entry first and can be answered; `release` removes that entry again before the
 * form navigates on its own (save, confirmed leave), so history keeps no duplicate of the form.
 */
export function useLeaveGuard({ isDirty, ask, navigate }: LeaveGuardOptions) {
  const options = useRef({ isDirty, ask, navigate });
  options.current = { isDirty, ask, navigate };
  const armed = useRef(false);
  const releasing = useRef<(() => void) | null>(null);

  const arm = useCallback(() => {
    if (armed.current || isGuardEntry(window.history.state)) {
      armed.current = true;
      return;
    }
    window.history.pushState({ [LEAVE_GUARD_STATE_KEY]: true }, "");
    armed.current = true;
  }, []);

  const release = useCallback(
    () =>
      new Promise<void>((resolve) => {
        if (!isGuardEntry(window.history.state)) {
          armed.current = false;
          resolve();
          return;
        }
        const timer = window.setTimeout(() => {
          releasing.current = null;
          resolve();
        }, 1000);
        releasing.current = () => {
          window.clearTimeout(timer);
          releasing.current = null;
          // The router may hear this step after the guard does; navigating before it has would be
          // undone by its return to the form's entry.
          window.setTimeout(resolve);
        };
        armed.current = false;
        window.history.back();
      }),
    [],
  );

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (!options.current.isDirty()) return;
      const path = guardedLinkTarget(event);
      if (path === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      options.current.ask({
        leave: () => {
          void release().then(() => options.current.navigate(path));
        },
        stay: () => {},
      });
    }

    function onPopState(event: PopStateEvent) {
      if (releasing.current) {
        releasing.current();
        return;
      }
      if (isGuardEntry(event.state)) {
        armed.current = true;
        return;
      }
      if (!armed.current) return;
      armed.current = false;
      if (!options.current.isDirty()) {
        window.history.back();
        return;
      }
      options.current.ask({
        leave: () => window.history.back(),
        stay: () => arm(),
      });
    }

    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (!options.current.isDirty()) return;
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [arm, release]);

  return { arm, release };
}
