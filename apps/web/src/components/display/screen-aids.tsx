"use client";

import { useEffect, useRef, useState } from "react";
import { NOTIFICATION_ARRIVED } from "@/lib/display/events";
import { useDisplay } from "./display-provider";

const MOST_LETTERS = 300;

/** The text a pointer rests on: the nearest element with words of its own. */
function textAt(x: number, y: number): string {
  const under = document.elementFromPoint?.(x, y);
  if (under instanceof HTMLInputElement || under instanceof HTMLTextAreaElement)
    return under.type === "password" ? "" : under.value || under.placeholder;
  for (let one = under; one && one !== document.body; one = one.parentElement) {
    const own = [...one.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
    );
    if (own) return (one.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, MOST_LETTERS);
    if (one.matches("button,a,[role=button],[role=link]"))
      return (one.getAttribute("aria-label") ?? one.textContent ?? "").trim();
  }
  return "";
}

/** Shows the text under the pointer larger while Alt (Option) is held. */
export function Magnifier() {
  const [shown, setShown] = useState<{ text: string; x: number; y: number } | null>(null);
  const place = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const look = () => {
      const { x, y } = place.current;
      const text = textAt(x, y);
      setShown(text ? { text, x, y } : null);
    };
    const move = (event: PointerEvent) => {
      place.current = { x: event.clientX, y: event.clientY };
      if (event.altKey) look();
      else setShown(null);
    };
    const down = (event: KeyboardEvent) => event.key === "Alt" && look();
    const away = () => setShown(null);
    const up = (event: KeyboardEvent) => event.key === "Alt" && away();
    window.addEventListener("pointermove", move);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", away);
    };
  }, []);
  if (!shown) return null;
  const below = shown.y < window.innerHeight / 2;
  return (
    <div
      aria-hidden
      data-magnifier
      className="pointer-events-none fixed z-[70] max-h-[45vh] max-w-xl overflow-hidden rounded-lg border-2 border-primary bg-surface px-4 py-3 text-3xl leading-snug text-text-strong shadow-lg"
      style={{
        left: Math.max(8, Math.min(shown.x + 12, window.innerWidth - 588)),
        ...(below ? { top: shown.y + 24 } : { bottom: window.innerHeight - shown.y + 24 }),
      }}
    >
      {shown.text}
    </div>
  );
}

const WINDOWS = {
  small: { height: 80, width: 600, mask: 60 },
  medium: { height: 160, width: 900, mask: 60 },
  large: { height: 280, width: 1300, mask: 60 },
} as const;

/** Darkens everything but a window around the pointer. */
export function ReadingFocus() {
  const { settings } = useDisplay();
  const [place, setPlace] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    // Until the pointer moves; the server knows no window.
    setPlace({ x: window.innerWidth / 2, y: window.innerHeight / 3 });
    const move = (event: PointerEvent) => setPlace({ x: event.clientX, y: event.clientY });
    // Without a pointer the window follows the control that holds the keyboard.
    const focus = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLElement) || !event.target.matches(":focus-visible")) return;
      const box = event.target.getBoundingClientRect();
      setPlace({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("focusin", focus);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("focusin", focus);
    };
  }, []);
  const { focusSize, focusHeight, focusWidth, focusMask } = settings;
  const { height, width, mask } =
    focusSize === "custom"
      ? { height: focusHeight, width: focusWidth, mask: focusMask }
      : WINDOWS[focusSize];
  if (!place) return null;
  const { x, y } = place;
  return (
    <div
      aria-hidden
      data-reading-focus={focusSize}
      className="pointer-events-none fixed z-[65] rounded-lg"
      style={{
        left: x - width / 2,
        top: y - height / 2,
        width,
        height,
        boxShadow: `0 0 0 300vmax rgb(0 0 0 / ${mask}%)`,
      }}
    />
  );
}

/** Two slow flashes: far below the three a second that can cause a seizure. */
export const FLASHES = { count: 2, lit: 350, dark: 450 } as const;

/** Flashes the page when a notification arrives. */
export function ScreenFlash() {
  const [lit, setLit] = useState(false);
  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    const flash = () => {
      for (const timer of timers) clearTimeout(timer);
      const step = FLASHES.lit + FLASHES.dark;
      timers = Array.from({ length: FLASHES.count }, (_, index) => [
        setTimeout(() => setLit(true), index * step),
        setTimeout(() => setLit(false), index * step + FLASHES.lit),
      ]).flat();
    };
    window.addEventListener(NOTIFICATION_ARRIVED, flash);
    return () => {
      for (const timer of timers) clearTimeout(timer);
      window.removeEventListener(NOTIFICATION_ARRIVED, flash);
    };
  }, []);
  return lit ? (
    <div
      aria-hidden
      data-screen-flash
      className="pointer-events-none fixed inset-0 z-[75] bg-accent-yellow/60"
    />
  ) : null;
}
