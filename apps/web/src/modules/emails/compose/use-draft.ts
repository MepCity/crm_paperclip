"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type DraftContent, draftsChanged, type MailDraftsPort } from "./drafts-port";

const SAVE_AFTER_MS = 800;
const RETRY_AFTER_MS = 5000;

export type DraftStatus =
  | { state: "none" }
  | { state: "saving" }
  | { state: "saved"; at: string }
  | { state: "failed" };

/**
 * Stores the message while it is written. Saves run one at a time, so an older text can never
 * replace a newer one, and a failed save is tried again until it succeeds.
 */
export function useDraft(port: MailDraftsPort, id: string, storedAt?: string) {
  const [status, setStatus] = useState<DraftStatus>(
    storedAt ? { state: "saved", at: storedAt } : { state: "none" },
  );
  const stored = useRef(storedAt !== undefined);
  const next = useRef<DraftContent | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closed = useRef(false);
  /** Why the last save failed. */
  const failure = useRef<unknown>(null);

  /** Stores what is waiting; true when nothing is left unsaved. */
  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current);
    if (running.current) return running.current;
    if (!next.current) return Promise.resolve(true);
    const run = async () => {
      while (next.current && !closed.current) {
        const content = next.current;
        setStatus({ state: "saving" });
        try {
          const { updatedAt } = await port.save(id, content);
          stored.current = true;
          if (next.current === content) next.current = null;
          setStatus({ state: "saved", at: updatedAt });
        } catch (error) {
          failure.current = error;
          setStatus({ state: "failed" });
          if (!closed.current) timer.current = setTimeout(() => void flush(), RETRY_AFTER_MS);
          return false;
        }
      }
      return true;
    };
    running.current = run().finally(() => {
      running.current = null;
    });
    return running.current;
  }, [port, id]);

  const change = useCallback(
    (content: DraftContent) => {
      if (closed.current) return;
      next.current = content;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
    },
    [flush],
  );

  /** Stores `content` now, also when nothing was changed yet. */
  const store = useCallback(
    async (content: DraftContent) => {
      next.current = content;
      // A save already under way may end with the older text; the loop then takes this one.
      return flush();
    },
    [flush],
  );

  const discard = useCallback(async () => {
    clearTimeout(timer.current);
    next.current = null;
    await running.current;
    if (stored.current) await port.discard(id);
    closed.current = true;
    draftsChanged();
  }, [port, id]);

  useEffect(() => {
    closed.current = false;
    const leave = () => {
      if (next.current && !closed.current) port.saveOnExit(id, next.current);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      // The page moved on inside the app with the window still open.
      leave();
      closed.current = true;
      clearTimeout(timer.current);
      draftsChanged();
    };
  }, [port, id]);

  return { status, exists: stored.current, change, flush, store, discard, failure };
}
