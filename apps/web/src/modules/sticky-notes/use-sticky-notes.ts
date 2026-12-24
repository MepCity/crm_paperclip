"use client";

import { isAppError } from "@crm/core/errors";
import {
  type NewStickyNote,
  type StickyNote,
  type StickyNoteChange,
  stickyNoteText,
} from "@crm/core/sticky-notes/model";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api/client/fetch";

export const STICKY_NOTES_PATH = "/crm/v2.2/sticky_notes";
/** A pause in typing or moving this long is saved. */
export const SAVE_MS = 600;
const RETRY_MS = 5_000;
/** The worker looks at the queue every two seconds. */
const REMINDER_MS = 4_000;
const REMINDER_AGAIN_MS = 15_000;

export interface ShownNote extends StickyNote {
  /** Grows when the text was replaced from outside, so the editor takes the new one. */
  loaded: number;
  /** Another window changed the text while this one did; the person chooses. */
  other: StickyNote | null;
  /** The last save did not work; it is tried again. */
  unsaved: string | null;
}
type Change = Omit<StickyNoteChange, "revision">;

export interface StickyNotesState {
  /** Null until they are read. */
  notes: readonly ShownNote[] | null;
  failed: boolean;
  refresh(): Promise<void>;
  create(place: NewStickyNote): Promise<ShownNote>;
  /** Shows the change at once and saves it soon, or now. */
  change(id: string, change: Change, now?: boolean): void;
  /** Sets or takes back a reminder; rejects with what the server says. */
  remind(id: string, at: string | null): Promise<void>;
  remove(id: string): Promise<void>;
  /** Ends a conflict: my text replaces the other one, or the other way round. */
  settle(id: string, keep: "mine" | "other"): void;
}

const fresh = (note: StickyNote, loaded = 0): ShownNote => ({
  ...note,
  loaded,
  other: null,
  unsaved: null,
});
const local = ({ front: _front, reminderSeen, ...rest }: Change): Partial<StickyNote> => ({
  ...rest,
  ...(rest.body === undefined ? {} : { text: stickyNoteText(rest.body) }),
  ...(reminderSeen ? { reminderSeen } : {}),
});

/** The person's notes, saved by themselves while they are worked on. */
export function useStickyNotes(orgSlug: string): StickyNotesState {
  const [notes, setNotes] = useState<readonly ShownNote[] | null>(null);
  const [failed, setFailed] = useState(false);
  const known = useRef<readonly ShownNote[]>([]);
  const waiting = useRef(new Map<string, Change>());
  const sending = useRef(new Map<string, Promise<void>>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // Counts what happens to the notes here; an answer that was asked for before is older than that.
  const clock = useRef(0);
  const touched = useRef(new Map<string, number>());
  const touch = useCallback((id: string) => {
    clock.current += 1;
    touched.current.set(id, clock.current);
  }, []);

  const put = useCallback((next: readonly ShownNote[]) => {
    known.current = next;
    setNotes(next);
  }, []);
  const update = useCallback(
    (id: string, change: (note: ShownNote) => ShownNote) =>
      put(known.current.map((note) => (note.id === id ? change(note) : note))),
    [put],
  );
  const busy = useCallback(
    (id: string) =>
      waiting.current.has(id) ||
      sending.current.has(id) ||
      known.current.some((note) => note.id === id && note.other !== null),
    [],
  );

  const refresh = useCallback(async () => {
    const asked = clock.current;
    const isNewer = (id: string) => (touched.current.get(id) ?? 0) > asked;
    try {
      const answer = (await apiFetch(orgSlug, STICKY_NOTES_PATH, { background: true })) as {
        notes?: StickyNote[];
      } | null;
      const read = Array.isArray(answer?.notes) ? answer.notes : [];
      const made = known.current.filter(
        ({ id }) => isNewer(id) && !read.some((note) => note.id === id),
      );
      put([
        ...read.flatMap((note) => {
          const mine = known.current.find(({ id }) => id === note.id);
          // Deleted here since then.
          if (!mine) return isNewer(note.id) ? [] : [fresh(note)];
          // What is not saved yet, or was saved since then, is newer than the answer.
          if (busy(note.id) || isNewer(note.id)) return [mine];
          const same = mine.revision === note.revision;
          return [
            same ? { ...fresh(note, mine.loaded), body: mine.body } : fresh(note, mine.loaded + 1),
          ];
        }),
        ...made,
      ]);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [orgSlug, put, busy]);

  const flush = useCallback(
    (id: string): Promise<void> => {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      const before = sending.current.get(id);
      // One after the other: each text names the revision before it.
      if (before) return before.then(() => flush(id));
      const change = waiting.current.get(id);
      const note = known.current.find((one) => one.id === id);
      if (!change || !note || note.other) return Promise.resolve();
      waiting.current.delete(id);
      const again = (after = RETRY_MS) => {
        clearTimeout(timers.current.get(id));
        timers.current.set(
          id,
          setTimeout(() => void flush(id), after),
        );
      };
      const work = (async () => {
        try {
          const saved = (await apiFetch(orgSlug, `${STICKY_NOTES_PATH}/${id}`, {
            method: "PATCH",
            body: change.body === undefined ? change : { ...change, revision: note.revision },
          })) as StickyNote;
          touch(id);
          const { revision, text, z } = saved;
          // Words typed since then are counted already.
          const typed = waiting.current.get(id)?.body !== undefined;
          update(id, (one) => ({
            ...one,
            revision,
            text: typed ? one.text : text,
            z,
            unsaved: null,
          }));
        } catch (error) {
          const code = isAppError(error) ? error.code : null;
          // Typed since then: the newer value wins.
          waiting.current.set(id, { ...change, ...waiting.current.get(id) });
          if (code === "not_found") {
            waiting.current.delete(id);
            put(known.current.filter((one) => one.id !== id));
          } else if (code === "conflict") {
            const answer = (await apiFetch(orgSlug, STICKY_NOTES_PATH, { background: true }).catch(
              () => null,
            )) as { notes?: StickyNote[] } | null;
            const other = answer?.notes?.find((one) => one.id === id);
            if (other && other.body === change.body) {
              // Our own save, whose answer was lost.
              update(id, (one) => ({ ...one, revision: other.revision }));
              again(0);
            } else if (other) update(id, (one) => ({ ...one, other }));
            else {
              update(id, (one) => ({ ...one, unsaved: "" }));
              again();
            }
          } else {
            const message = isAppError(error)
              ? (Object.values(
                  (error as { fieldErrors?: Record<string, string[]> }).fieldErrors ?? {},
                )[0]?.[0] ?? error.message)
              : "";
            update(id, (one) => ({ ...one, unsaved: message }));
            // A refused text stays refused until it is changed.
            if (code !== "validation") again();
          }
        } finally {
          sending.current.delete(id);
        }
      })();
      sending.current.set(id, work);
      return work;
    },
    [orgSlug, put, touch, update],
  );

  const change = useCallback(
    (id: string, part: Change, now = false) => {
      waiting.current.set(id, { ...waiting.current.get(id), ...part });
      update(id, (note) => ({
        ...note,
        ...local(part),
        ...(part.front ? { z: Math.max(...known.current.map(({ z }) => z)) + 1 } : {}),
      }));
      clearTimeout(timers.current.get(id));
      if (now) void flush(id);
      else
        timers.current.set(
          id,
          setTimeout(() => void flush(id), SAVE_MS),
        );
    },
    [flush, update],
  );

  useEffect(() => {
    void refresh();
    const later = timers.current;
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
      else for (const id of [...waiting.current.keys()]) void flush(id);
    };
    const onLeave = () => {
      for (const id of [...waiting.current.keys()]) void flush(id);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onLeave);
    window.addEventListener("focus", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onLeave);
      window.removeEventListener("focus", onVisibility);
      onLeave();
      for (const timer of later.values()) clearTimeout(timer);
    };
  }, [refresh, flush]);

  // Looks again when the next reminder is due, instead of asking the server all the time.
  const due = (notes ?? []).flatMap(({ remindAt, remindedAt }) =>
    remindAt && !remindedAt ? [Date.parse(remindAt)] : [],
  );
  const nextDue = due.length ? Math.min(...due) : null;
  useEffect(() => {
    if (nextDue === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const left = nextDue - Date.now() + REMINDER_MS;
      timer = setTimeout(
        () => {
          if (Date.now() >= nextDue) void refresh();
          wait();
        },
        // Browsers cannot wait longer than 24 days.
        Math.min(Math.max(left, REMINDER_AGAIN_MS * Number(left <= 0)), 2 ** 31 - 1),
      );
    };
    wait();
    return () => clearTimeout(timer);
  }, [nextDue, refresh]);

  return {
    notes,
    failed,
    refresh,
    change,
    async create(place) {
      const made = fresh(
        (await apiFetch(orgSlug, STICKY_NOTES_PATH, {
          method: "POST",
          body: place,
        })) as StickyNote,
      );
      touch(made.id);
      put([...known.current, made]);
      return made;
    },
    async remind(id, remindAt) {
      await flush(id);
      const saved = (await apiFetch(orgSlug, `${STICKY_NOTES_PATH}/${id}`, {
        method: "PATCH",
        body: { remindAt },
      })) as StickyNote;
      touch(id);
      update(id, (note) => ({
        ...note,
        remindAt: saved.remindAt,
        remindedAt: saved.remindedAt,
        reminderSeen: saved.reminderSeen,
      }));
    },
    async remove(id) {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      waiting.current.delete(id);
      await sending.current.get(id);
      await apiFetch(orgSlug, `${STICKY_NOTES_PATH}/${id}`, { method: "DELETE" });
      touch(id);
      put(known.current.filter((note) => note.id !== id));
    },
    settle(id, keep) {
      const note = known.current.find((one) => one.id === id);
      if (!note?.other) return;
      const { other } = note;
      if (keep === "mine") {
        update(id, (one) => ({ ...one, revision: other.revision, other: null }));
        change(id, { body: note.body }, true);
        return;
      }
      const { body: _body, ...rest } = waiting.current.get(id) ?? {};
      waiting.current.delete(id);
      touch(id);
      update(id, (one) => ({
        ...one,
        body: other.body,
        text: other.text,
        revision: other.revision,
        loaded: one.loaded + 1,
        other: null,
      }));
      if (Object.keys(rest).length) change(id, rest, true);
    },
  };
}
