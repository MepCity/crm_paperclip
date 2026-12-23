"use client";

import { useEffect } from "react";

const MINUTE = 60_000;
const USE = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

/**
 * Tells the server that somebody uses the page, and leaves it once the server ended the session.
 * Only what a person does counts: the page asks for news by itself all the time. Rendered only
 * where a policy limits idle time; the server decides, so other tabs of the session count too.
 */
export function IdleSignOut({ minutes }: { minutes: number }) {
  useEffect(() => {
    let used = Date.now();
    let told = 0;
    const tell = async (method: "GET" | "POST") => {
      const response = await fetch("/api/session", { method, cache: "no-store" }).catch(() => null);
      if (response?.status !== 401) return;
      const { pathname, search } = window.location;
      window.location.assign(`/sign-in?next=${encodeURIComponent(pathname + search)}`);
    };
    const note = () => {
      used = Date.now();
      if (used - told < MINUTE) return;
      told = used;
      void tell("POST");
    };
    const timer = setInterval(() => {
      if (Date.now() - used > minutes * MINUTE) void tell("GET");
    }, MINUTE / 2);
    for (const event of USE) window.addEventListener(event, note, { passive: true });
    return () => {
      clearInterval(timer);
      for (const event of USE) window.removeEventListener(event, note);
    };
  }, [minutes]);
  return null;
}
