"use client";

import { isAppError } from "@crm/core/errors";
import { formatDateTime } from "@crm/core/format";
import { STICKY_NOTE_LIMITS } from "@crm/core/sticky-notes/model";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { STICKY_NOTES_EVENT, type StickyNotesRequest } from "./events";
import { placeOfNew, type Room } from "./place";
import { NOTE_FILL, StickyNoteCard } from "./sticky-note";
import { type ShownNote, useStickyNotes } from "./use-sticky-notes";

const TITLE_LENGTH = 60;

function roomNow(): Room {
  const bar = document.querySelector<HTMLElement>("[data-shell-utilities]")?.offsetHeight ?? 0;
  return { width: window.innerWidth, height: window.innerHeight - bar };
}

/** The bottom-bar button with the list of a person's notes, and the notes over the page. */
export function StickyNotesTool({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const format = useFormat();
  const state = useStickyNotes(orgSlug);
  const { notes, change } = state;
  const [open, setOpen] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);
  const [focus, setFocus] = useState<{ id: string; count: number } | null>(null);
  const [asked, setAsked] = useState<ShownNote | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const making = useRef(false);

  useEffect(() => {
    const measure = () => setRoom(roomNow());
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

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
  const show = (note: ShownNote) => {
    setOpen(false);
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
    setOpen(false);
    try {
      const newest = notes?.at(-1);
      const made = await state.create({
        ...placeOfNew(notes?.length ?? 0, room ?? roomNow()),
        color: newest?.color ?? "yellow",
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
    else if (request.action === "list") setOpen(true);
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

  const visible = useMemo(() => (notes ?? []).filter(({ minimized }) => !minimized), [notes]);
  const pile = [...visible].sort((a, b) => a.z - b.z).map(({ id }) => id);
  const unseen = (notes ?? []).filter(({ reminderSeen }) => !reminderSeen).length;
  const full = (notes?.length ?? 0) >= STICKY_NOTE_LIMITS.notes;
  return (
    <>
      <PopoverTrigger
        isOpen={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void state.refresh();
          // Looked at: the sign on the button goes when the list closes.
          else
            for (const note of notes ?? [])
              if (!note.reminderSeen) change(note.id, { reminderSeen: true }, true);
        }}
      >
        <Button
          ref={button}
          variant="icon"
          size="compact"
          className="relative"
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
        <Popover title={t("stickyNotes.title")} placement="top end" contentClassName="w-80">
          <p className="mb-3 text-sm text-text-muted">{t("stickyNotes.intro")}</p>
          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            isDisabled={full || notes === null}
            onPress={() => void create()}
          >
            <Icons.plus aria-hidden className="mr-2 size-4" />
            {t("stickyNotes.create")}
          </Button>
          {full ? (
            <p className="mt-2 text-sm text-text">
              {t("stickyNotes.full", { max: STICKY_NOTE_LIMITS.notes })}
            </p>
          ) : null}
          {state.failed && !notes ? (
            <p role="alert" className="mt-3 text-md text-danger">
              {t("stickyNotes.loadFailed")}{" "}
              <Button variant="ghost" size="sm" onPress={() => void state.refresh()}>
                {t("stickyNotes.retry")}
              </Button>
            </p>
          ) : null}
          {notes?.length === 0 ? (
            <p className="mt-3 text-md text-text-muted">{t("stickyNotes.empty")}</p>
          ) : null}
          {notes?.length ? (
            <>
              <p className="mt-3 text-sm text-text-muted">
                {t("stickyNotes.count", { count: notes.length, max: STICKY_NOTE_LIMITS.notes })}
              </p>
              <ul className="mt-1 max-h-72 overflow-auto">
                {[...notes].reverse().map((note) => {
                  const title = titleOf(note);
                  return (
                    <li key={note.id} className="flex items-center gap-2 border-t border-border">
                      <button
                        type="button"
                        aria-label={t("stickyNotes.show", { title })}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-2 text-left hover:bg-surface-hover"
                        onClick={() => show(note)}
                      >
                        <span
                          aria-hidden
                          className="size-4 shrink-0 rounded-sm border border-border"
                          style={{ backgroundColor: NOTE_FILL[note.color] }}
                        />
                        <span className="min-w-0">
                          <span
                            className={`block truncate text-md ${note.reminderSeen ? "text-text" : "font-semibold text-danger"}`}
                          >
                            {title}
                          </span>
                          <span className="block text-sm text-text-muted">
                            {note.remindAt
                              ? t(
                                  note.remindedAt
                                    ? "stickyNotes.reminded"
                                    : "stickyNotes.reminderAt",
                                  {
                                    at: formatDateTime(note.remindedAt ?? note.remindAt, format),
                                  },
                                )
                              : t(note.minimized ? "stickyNotes.minimised" : "stickyNotes.onPage")}
                          </span>
                        </span>
                      </button>
                      <Button
                        variant="icon"
                        size="compact"
                        className="size-7 shrink-0"
                        aria-label={t("stickyNotes.deleteNamed", { title })}
                        onPress={() => {
                          setOpen(false);
                          askRemove(note);
                        }}
                      >
                        <Icons.close aria-hidden className="size-4" />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
        </Popover>
      </PopoverTrigger>
      {room && visible.length > 0
        ? createPortal(
            // Above the page and its menu bar, below the bottom bar, the chat and every window.
            <section
              aria-label={t("stickyNotes.title")}
              data-testid="sticky-notes"
              className="pointer-events-none fixed inset-0 z-[33] print:hidden"
            >
              {visible.map((note) => (
                <StickyNoteCard
                  key={note.id}
                  note={note}
                  title={titleOf(note)}
                  room={room}
                  rank={pile.indexOf(note.id) + 1}
                  isTop={pile.at(-1) === note.id}
                  focus={focus?.id === note.id ? focus.count : 0}
                  state={state}
                  onDelete={() => askRemove(note)}
                  onMinimise={() => {
                    change(note.id, { minimized: true }, true);
                    button.current?.focus();
                  }}
                />
              ))}
            </section>,
            document.body,
          )
        : null}
      <ConfirmDialog
        tone="danger"
        title={t("stickyNotes.deleteTitle")}
        message={t("stickyNotes.deleteText")}
        details={asked ? <p className="mb-3 truncate font-semibold">{titleOf(asked)}</p> : null}
        confirmLabel={t("common.actions.delete")}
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
