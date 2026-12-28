"use client";

import { isAppError } from "@crm/core/errors";
import { STICKY_NOTE_LIMITS } from "@crm/core/sticky-notes/model";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePanelOpening } from "@/components/shell/panel-opening";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { STICKY_NOTES_EVENT, type StickyNotesRequest } from "./events";
import { fit, layoutNotes, placeOfNew, type Room } from "./place";
import { OFFERED_COLORS, StickyNoteCard } from "./sticky-note";
import { type ShownNote, useStickyNotes } from "./use-sticky-notes";

const TITLE_LENGTH = 60;

function roomNow(): Room {
  const bar = document.querySelector<HTMLElement>("[data-shell-utilities]")?.offsetHeight ?? 0;
  const clientWidth = document.documentElement.clientWidth;
  return {
    width: clientWidth > 0 ? Math.min(window.innerWidth, clientWidth) : window.innerWidth,
    height: window.innerHeight - bar,
  };
}

/** The bottom-bar button, and the layer over the page with all notes of the person. */
export function StickyNotesTool({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const state = useStickyNotes(orgSlug);
  const { notes, change } = state;
  const [open, setOpen] = useState(false);
  const panelOpening = usePanelOpening();
  const [room, setRoom] = useState<Room | null>(null);
  const [focus, setFocus] = useState<{ id: string; count: number } | null>(null);
  const [asked, setAsked] = useState<ShownNote | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLElement>(null);
  /** The layer takes the focus when it opens: what lies behind it is not next. */
  const [entered, setEntered] = useState(0);
  const making = useRef(false);

  useEffect(() => {
    const measure = () => setRoom(roomNow());
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    if (entered) layer.current?.focus();
  }, [entered]);

  const titleOf = (note: Pick<ShownNote, "text">) => {
    // Without the sign of a list, which may stand alone in front of nothing.
    const lines = note.text
      .split("\n")
      .map((line) => line.replace(/^\s*(-|\d+\.)(\s|$)/, "").trim());
    return lines.find(Boolean)?.slice(0, TITLE_LENGTH) || t("stickyNotes.untitled");
  };
  const focusOn = useCallback(
    (id: string) => setFocus((before) => ({ id, count: (before?.count ?? 0) + 1 })),
    [],
  );
  const reveal = () => {
    panelOpening();
    setOpen(true);
    setEntered((count) => count + 1);
    void state.refresh();
  };
  const hide = () => {
    setOpen(false);
    // Looked at: the sign on the button goes when the layer closes.
    for (const note of notes ?? [])
      if (!note.reminderSeen) change(note.id, { reminderSeen: true }, true);
    button.current?.focus();
  };
  const show = (note: ShownNote) => {
    setOpen(true);
    change(
      note.id,
      {
        minimized: false,
        front: true,
        ...(note.reminderSeen ? {} : { reminderSeen: true as const }),
      },
      true,
    );
    focusOn(note.id);
  };
  async function create() {
    if (making.current) return;
    if ((notes?.length ?? 0) >= STICKY_NOTE_LIMITS.notes) {
      toast({ variant: "danger", title: t("stickyNotes.full", { max: STICKY_NOTE_LIMITS.notes }) });
      return;
    }
    making.current = true;
    setOpen(true);
    try {
      const newest = notes?.at(-1);
      const made = await state.create({
        ...placeOfNew(notes ?? [], room ?? roomNow()),
        color: OFFERED_COLORS.find((color) => color === newest?.color) ?? "yellow",
      });
      focusOn(made.id);
    } catch (error) {
      toast({
        variant: "danger",
        title:
          isAppError(error) && error.code === "conflict"
            ? error.message
            : t("stickyNotes.createFailed"),
      });
    } finally {
      making.current = false;
    }
  }
  async function remove(note: ShownNote) {
    try {
      await state.remove(note.id);
      // The question gives the focus back to the deleted note when it is gone from the page.
      setTimeout(() => button.current?.focus(), 50);
    } catch {
      toast({ variant: "danger", title: t("stickyNotes.deleteFailed") });
    }
  }
  const askRemove = (note: ShownNote) => {
    if (note.text) setAsked(note);
    else void remove(note);
  };

  // The newest functions answer, without listening again after every key stroke in a note.
  const answer = useRef<(request: StickyNotesRequest) => void>(() => {});
  answer.current = (request) => {
    if (request.action === "create") void create();
    else if (request.action === "list") reveal();
    else {
      const note = notes?.find(({ id }) => id === request.id);
      if (note) show(note);
      else toast({ variant: "danger", title: t("serverErrors.messages.stickyNoteGone") });
    }
  };
  useEffect(() => {
    const listen = (event: Event) =>
      answer.current((event as CustomEvent<StickyNotesRequest>).detail);
    window.addEventListener(STICKY_NOTES_EVENT, listen);
    return () => window.removeEventListener(STICKY_NOTES_EVENT, listen);
  }, []);

  const pile = [...(notes ?? [])].sort((a, b) => a.z - b.z).map(({ id }) => id);
  const boxes = useMemo(() => (room ? layoutNotes(notes ?? [], room) : null), [notes, room]);
  const unseen = (notes ?? []).filter(({ reminderSeen }) => !reminderSeen).length;
  return (
    <>
      <Button
        ref={button}
        variant="icon"
        size="compact"
        className="relative"
        aria-expanded={open}
        onPress={() => (open ? hide() : reveal())}
        aria-label={
          unseen
            ? `${t("stickyNotes.title")}, ${t("stickyNotes.unseen", { count: unseen })}`
            : t("stickyNotes.title")
        }
      >
        <Icons.stickyNote aria-hidden className="size-4" />
        {unseen ? (
          <span
            aria-hidden
            data-testid="sticky-note-badge"
            className="absolute -top-1.5 -right-2 min-w-4 rounded-full bg-danger px-1 text-center text-xs text-danger-text"
          >
            {String(unseen)}
          </span>
        ) : null}
      </Button>
      {open && room
        ? createPortal(
            // Above the page and its menu bar, below the bottom bar, the chat and every window.
            <section
              ref={layer}
              tabIndex={-1}
              aria-label={t("stickyNotes.title")}
              data-testid="sticky-notes"
              // The window of the reminders goes behind the layer.
              data-sticky-notes
              className="fixed inset-x-0 top-0 z-[33] overflow-x-hidden overflow-y-auto outline-none print:hidden"
              style={{ bottom: Math.max(0, window.innerHeight - room.height) }}
            >
              <button
                type="button"
                aria-label={t("stickyNotes.close")}
                className="fixed inset-0 size-full cursor-default bg-overlay/50"
                onClick={hide}
              />
              {state.failed && !notes ? (
                <p
                  role="alert"
                  className="absolute top-6 left-6 rounded-md bg-surface p-4 text-md text-danger"
                >
                  {t("stickyNotes.loadFailed")}{" "}
                  <Button variant="ghost" size="sm" onPress={() => void state.refresh()}>
                    {t("stickyNotes.retry")}
                  </Button>
                </p>
              ) : null}
              {(notes ?? []).map((note) => (
                <StickyNoteCard
                  key={note.id}
                  note={note}
                  box={boxes?.get(note.id) ?? fit(note, room)}
                  title={titleOf(note)}
                  room={room}
                  rank={pile.indexOf(note.id) + 1}
                  isTop={pile.at(-1) === note.id}
                  focus={focus?.id === note.id ? focus.count : 0}
                  state={state}
                  onDelete={() => askRemove(note)}
                />
              ))}
              <Button
                variant="primary"
                size="compact"
                className="fixed right-6 size-12 min-w-0 rounded-full!"
                style={{ bottom: window.innerHeight - room.height + 24, zIndex: pile.length + 1 }}
                aria-label={t("stickyNotes.create")}
                isDisabled={notes === null}
                onPress={() => void create()}
              >
                <Icons.plus aria-hidden className="size-5" />
              </Button>
            </section>,
            document.body,
          )
        : null}
      <ConfirmDialog
        tone="danger"
        title={t("stickyNotes.deleteTitle")}
        message={t("stickyNotes.deleteText")}
        details={asked ? <p className="mb-3 truncate font-semibold">{titleOf(asked)}</p> : null}
        confirmLabel={t("stickyNotes.deleteConfirm")}
        cancelLabel={t("common.actions.cancel")}
        isOpen={asked !== null}
        onOpenChange={(next) => {
          if (!next) setAsked(null);
        }}
        onConfirm={() => (asked ? remove(asked) : undefined)}
      />
    </>
  );
}
