"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  DISPLAY_ATTRIBUTES,
  type DisplayPatch,
  type DisplaySettings,
  displayAttributes,
  isPersonalPage,
  STANDARD,
  withPatch,
} from "@/lib/display/model";
import { DisplayEffects } from "./display-effects";
import { type DisplayWords, wordStyle } from "./display-words";

const ADDRESS = "/api/personal-settings/display";
const CHANNEL = "crm-display-settings";
/** A slider sends its last place, not every step. */
const SAVE_AFTER_MS = 250;
/** A page that was asked for before the change must not bring the old choice back. */
const TRUST_OWN_CHANGE_MS = 10_000;

type Display = {
  settings: DisplaySettings;
  change(patch: DisplayPatch): void;
  /** Shows choices without keeping them; null ends it. */
  tryOut(patch: DisplayPatch | null): void;
  adopt(userId: string | null, settings: DisplaySettings): void;
};

const DisplayContext = createContext<Display>({
  settings: STANDARD,
  change: () => {},
  tryOut: () => {},
  adopt: () => {},
});

/** The person's look and accessibility settings, and the way to change them. */
export const useDisplay = () => useContext(DisplayContext);

/**
 * Keeps the settings of the signed-in person on the page root. The server already wrote them there
 * for the first paint (`app/layout.tsx`); this follows changes made here, in other tabs, and on
 * other devices as soon as the page is asked for again.
 */
export function DisplayProvider({
  userId,
  initial,
  words,
  children,
}: {
  userId: string | null;
  initial: DisplaySettings | null;
  words: DisplayWords;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const applies = isPersonalPage(usePathname() ?? "");
  const [owner, setOwner] = useState(userId);
  const [kept, setSettings] = useState(initial ?? STANDARD);
  const [trial, tryOut] = useState<DisplayPatch | null>(null);
  const settings = useMemo(() => (trial ? withPatch(kept, trial) : kept), [kept, trial]);
  const waiting = useRef<DisplayPatch>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const changedAt = useRef(0);
  const shownFor = useRef(userId);
  const channel = useRef<BroadcastChannel | null>(null);
  const recent = useRef<DisplayPatch>({});

  const adopt = useCallback((id: string | null, next: DisplaySettings) => {
    const same = shownFor.current === id;
    if (same && Date.now() - changedAt.current < TRUST_OWN_CHANGE_MS) return;
    // What the person before changed is not a change of this one.
    if (!same) {
      waiting.current = {};
      recent.current = {};
      changedAt.current = 0;
    }
    shownFor.current = id;
    setOwner(id);
    setSettings(next);
  }, []);
  const signedIn = useRef(userId);
  useLayoutEffect(() => {
    if (userId && initial) adopt(userId, initial);
    // Signed out without loading the document again: the next person starts without a look.
    else if (signedIn.current) adopt(null, STANDARD);
    signedIn.current = userId;
  }, [userId, initial, adopt]);

  const send = useCallback(async () => {
    clearTimeout(timer.current);
    const patch = waiting.current;
    if (!Object.keys(patch).length) return;
    waiting.current = {};
    try {
      const answer = await fetch(ADDRESS, {
        method: "PUT",
        credentials: "same-origin",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!answer.ok) throw new Error(String(answer.status));
    } catch {
      toast({ variant: "danger", title: t("display.saveFailed") });
      // What is stored is what the next page shows, so this one shows it too.
      const stored = await fetch(ADDRESS, { cache: "no-store" }).catch(() => null);
      if (stored?.ok && !Object.keys(waiting.current).length) setSettings(await stored.json());
    }
  }, [t]);
  const change = useCallback(
    (patch: DisplayPatch) => {
      changedAt.current = Date.now();
      setSettings((now) => withPatch(now, patch));
      waiting.current = { ...waiting.current, ...patch };
      recent.current = { ...recent.current, ...patch };
      channel.current?.postMessage({ owner, patch });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void send(), SAVE_AFTER_MS);
    },
    [owner, send],
  );
  useEffect(() => {
    const leave = () => void send();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [send]);

  useEffect(() => {
    if (!owner || typeof BroadcastChannel === "undefined") return;
    const open = new BroadcastChannel(CHANNEL);
    channel.current = open;
    open.onmessage = ({ data }: MessageEvent<{ owner: string; patch: DisplayPatch | null }>) => {
      if (data.owner !== owner) return;
      if (!data.patch) {
        const fresh = Date.now() - changedAt.current < TRUST_OWN_CHANGE_MS;
        if (fresh && Object.keys(recent.current).length)
          open.postMessage({ owner, patch: recent.current });
        return;
      }
      const { patch } = data;
      changedAt.current = Date.now();
      recent.current = { ...recent.current, ...patch };
      setSettings((now) => withPatch(now, patch));
    };
    // A tab that was still loading missed what the others have just changed.
    open.postMessage({ owner, patch: null });
    return () => {
      open.close();
      channel.current = null;
    };
  }, [owner]);

  // The first version kept text size and contrast in the browser, for each organization.
  useEffect(() => {
    if (!owner) return;
    const patch = takeOldChoices(owner);
    if (patch) change(patch);
  }, [owner, change]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const wanted = applies ? displayAttributes(settings) : {};
    for (const name of DISPLAY_ATTRIBUTES) {
      const value = wanted[name];
      if (value === undefined) root.removeAttribute(name);
      else if (root.getAttribute(name) !== value) root.setAttribute(name, value);
    }
    for (const [name, value] of Object.entries(wordStyle(words)))
      root.style.setProperty(name, value);
  }, [applies, settings, words]);

  const value = useMemo(() => ({ settings, change, tryOut, adopt }), [settings, change, adopt]);
  return (
    <DisplayContext.Provider value={value}>
      {children}
      {applies && owner ? <DisplayEffects /> : null}
    </DisplayContext.Provider>
  );
}

/** Choices made inside are only shown; `keep` makes them real, and leaving takes them back. */
export function DisplayTrial({
  start = {},
  children,
}: {
  start?: DisplayPatch;
  children: (keep: () => void) => ReactNode;
}) {
  const outer = useDisplay();
  const { change, tryOut } = outer;
  const [draft, setDraft] = useState(start);
  useEffect(() => tryOut(draft), [draft, tryOut]);
  useEffect(() => () => tryOut(null), [tryOut]);
  const value = useMemo(
    () => ({
      ...outer,
      change: (patch: DisplayPatch) => setDraft((now) => ({ ...now, ...patch })),
    }),
    [outer],
  );
  return (
    <DisplayContext.Provider value={value}>{children(() => change(draft))}</DisplayContext.Provider>
  );
}

/** Hands the settings over after a sign-in that did not load the document again. */
export function DisplaySeed({ userId, settings }: { userId: string; settings: DisplaySettings }) {
  const { adopt } = useDisplay();
  useLayoutEffect(() => adopt(userId, settings), [adopt, userId, settings]);
  return null;
}

/** Reads and removes the choices of the first version; null when there are none. */
function takeOldChoices(owner: string): DisplayPatch | null {
  try {
    const patch: DisplayPatch = {};
    for (const key of Object.keys(localStorage)) {
      const found = /^crm:pref:.+:([^:]+):accessibility:(text-size|contrast)$/.exec(key);
      if (found?.[1] !== owner) continue;
      const old: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
      if (old === "large") patch.textSize = "large";
      if (old === "larger") patch.textSize = "largest";
      if (old === "high") patch.contrast = "high";
      localStorage.removeItem(key);
    }
    return Object.keys(patch).length ? patch : null;
  } catch {
    return null;
  }
}
