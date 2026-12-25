"use client";

import { formatDateTime } from "@crm/core/format";
import {
  STICKY_NOTE_LIMITS,
  STICKY_NOTE_SIZES,
  type StickyNoteColor,
} from "@crm/core/sticky-notes/model";
import {
  ALargeSmall,
  AlarmClock,
  Bold,
  GripHorizontal,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  type LucideIcon,
  Maximize2,
  Minus,
  MoveDiagonal2,
  Palette,
  Strikethrough,
  Trash2,
  Type,
  Underline,
} from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { NoteColorPicker } from "@/components/records/notes/note-color-picker";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { ScheduleDialog } from "@/modules/emails/schedule-dialog";
import { StickyEditor, type StickyEditorHandle } from "./note-editor";
import { BAR_HEIGHT, type Box, fit, type Room, step } from "./place";
import type { ShownNote, StickyNotesState } from "./use-sticky-notes";

/** Content colours, light by day and deep at night, so the text of the pages stays readable. */
export const NOTE_FILL: Readonly<Record<StickyNoteColor, string>> = {
  yellow: "var(--color-sticky-yellow)",
  orange: "var(--color-sticky-orange)",
  pink: "var(--color-sticky-pink)",
  purple: "var(--color-sticky-purple)",
  blue: "var(--color-sticky-blue)",
  green: "var(--color-sticky-green)",
  gray: "var(--color-sticky-gray)",
  white: "var(--color-sticky-white)",
};
/** The colours to choose from; older notes keep one of the others. */
export const OFFERED_COLORS = ["yellow", "pink", "green", "blue"] as const;
// The muted text of the pages is too weak on a colour.
const TOOL = "size-7 shrink-0 text-text!";
const HANDLE =
  "flex touch-none items-center justify-center rounded-sm text-text outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";

export function StickyNoteCard({
  note,
  box,
  title,
  room,
  rank,
  isTop,
  focus,
  state,
  onDelete,
}: {
  note: ShownNote;
  box: Box;
  title: string;
  room: Room;
  /** Its place in the pile, from 1. */
  rank: number;
  isTop: boolean;
  /** Changes when the text is to get the focus. */
  focus: number;
  state: StickyNotesState;
  onDelete: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const editor = useRef<StickyEditorHandle>(null);
  const from = useRef<{ x: number; y: number; box: Box; last: Box | null } | null>(null);
  const [liveBox, setLiveBox] = useState<Box | null>(null);
  const [asking, setAsking] = useState(false);
  const hints = useId();
  const { id } = note;
  const shown = liveBox ?? box;

  useEffect(() => {
    if (focus) editor.current?.focus();
  }, [focus]);

  const drag = (kind: "move" | "resize") => {
    const compute = (x: number, y: number, start: Box) =>
      kind === "move"
        ? fit({ ...start, x: start.x + x, y: start.y + y }, room)
        : fit(
            {
              ...start,
              width: Math.min(start.width + x, room.width - start.x),
              height: Math.min(start.height + y, room.height - start.y),
            },
            room,
          );
    const save = (next: Box) => {
      // The size it has in a small window is not the one it was given.
      state.change(id, kind === "move" ? { x: next.x, y: next.y } : next);
    };
    return {
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        from.current = { x: event.clientX, y: event.clientY, box: shown, last: null };
        setLiveBox(shown);
      },
      onPointerMove: (event: PointerEvent) => {
        const start = from.current;
        if (!start) return;
        const next = compute(event.clientX - start.x, event.clientY - start.y, start.box);
        start.last = next;
        setLiveBox(next);
      },
      onPointerUp: () => {
        const finished = from.current;
        from.current = null;
        setLiveBox(null);
        if (finished?.last) save(finished.last);
      },
      onPointerCancel: () => {
        from.current = null;
        setLiveBox(null);
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        const by = step(event.key, event.shiftKey);
        if (!by) return;
        event.preventDefault();
        save(compute(by.x, by.y, shown));
      },
    };
  };
  const tool = (label: string, Icon: LucideIcon, command: string) => (
    <Button
      variant="icon"
      size="compact"
      className={TOOL}
      aria-label={label}
      onPress={() => editor.current?.command(command)}
    >
      <Icon className="size-4" aria-hidden />
    </Button>
  );
  const long = note.text.length;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for the controls of a form.
    <div
      role="group"
      aria-label={t("stickyNotes.note", { title })}
      data-testid="sticky-note"
      // Text colours somebody chose were chosen on a light note.
      data-written
      data-color={note.color}
      className="pointer-events-auto absolute flex flex-col rounded-md border border-border shadow-lg"
      style={{
        left: shown.x,
        top: shown.y,
        width: shown.width,
        height: note.minimized ? BAR_HEIGHT : shown.height,
        zIndex: rank,
        backgroundColor: NOTE_FILL[note.color],
      }}
      onFocusCapture={() => {
        if (!isTop) state.change(id, { front: true });
      }}
      onPointerDownCapture={() => {
        if (!isTop) state.change(id, { front: true });
      }}
    >
      <span id={`${hints}-move`} className="sr-only">
        {t("stickyNotes.moveHint")}
      </span>
      <span id={`${hints}-size`} className="sr-only">
        {t("stickyNotes.resizeHint")}
      </span>
      <header className="flex shrink-0 items-center border-b border-text/10 px-1">
        <button
          type="button"
          className={`${HANDLE} h-8 min-w-0 flex-1 cursor-move`}
          aria-label={t("stickyNotes.move")}
          aria-describedby={`${hints}-move`}
          {...drag("move")}
        >
          {note.minimized ? (
            <span className="truncate px-1 text-sm">{title}</span>
          ) : (
            <GripHorizontal className="size-4" aria-hidden />
          )}
        </button>
        <PickerTool label={t("stickyNotes.color")} icon={Palette}>
          {(close) => (
            <ul className="grid grid-cols-4 gap-2">
              {OFFERED_COLORS.map((color) => (
                <li key={color}>
                  <button
                    type="button"
                    aria-label={t(`stickyNotes.colors.${color}`)}
                    title={t(`stickyNotes.colors.${color}`)}
                    aria-pressed={note.color === color}
                    className="size-8 rounded-full border border-border outline-none focus-visible:ring-2 focus-visible:ring-focus-ring aria-pressed:border-2 aria-pressed:border-primary"
                    style={{ backgroundColor: NOTE_FILL[color] }}
                    onClick={() => {
                      state.change(id, { color }, true);
                      close();
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </PickerTool>
        <Button
          variant="icon"
          size="compact"
          className={TOOL}
          aria-label={t("stickyNotes.reminder")}
          onPress={() => setAsking(true)}
        >
          <AlarmClock
            className={`size-4 ${note.remindAt && !note.remindedAt ? "text-primary" : ""}`}
            aria-hidden
          />
        </Button>
        <Button
          variant="icon"
          size="compact"
          className={TOOL}
          aria-label={t("stickyNotes.delete")}
          onPress={onDelete}
        >
          <Trash2 className="size-4" aria-hidden />
        </Button>
        <Button
          variant="icon"
          size="compact"
          className={TOOL}
          aria-label={t(note.minimized ? "stickyNotes.restore" : "stickyNotes.minimise")}
          onPress={() => state.change(id, { minimized: !note.minimized }, true)}
        >
          {note.minimized ? (
            <Maximize2 className="size-4" aria-hidden />
          ) : (
            <Minus className="size-4" aria-hidden />
          )}
        </Button>
      </header>
      {note.minimized ? null : (
        <>
          <div
            role="toolbar"
            aria-label={t("stickyNotes.formatting")}
            className="flex shrink-0 flex-wrap items-center border-b border-text/10 p-0.5"
          >
            <MenuTrigger>
              <Button
                variant="icon"
                size="compact"
                className={TOOL}
                aria-label={t("stickyNotes.size")}
              >
                <ALargeSmall className="size-4" aria-hidden />
              </Button>
              <Menu
                aria-label={t("stickyNotes.size")}
                onAction={(size) => editor.current?.command("fontSize", String(size))}
              >
                {(["small", "normal", "large", "huge"] as const).map((size) => (
                  <MenuItem key={size} id={STICKY_NOTE_SIZES[size]}>
                    {t(`stickyNotes.sizes.${size}`)}
                  </MenuItem>
                ))}
              </Menu>
            </MenuTrigger>
            {tool(t("stickyNotes.bold"), Bold, "bold")}
            {tool(t("stickyNotes.italic"), Italic, "italic")}
            {tool(t("stickyNotes.underline"), Underline, "underline")}
            {tool(t("stickyNotes.strike"), Strikethrough, "strikeThrough")}
            {(
              [
                ["fontColor", Type, "foreColor"],
                ["highlight", Highlighter, "hiliteColor"],
              ] as const
            ).map(([label, icon, command]) => (
              <PickerTool key={command} label={t(`stickyNotes.${label}`)} icon={icon}>
                {(close) => (
                  <NoteColorPicker
                    label={t(`stickyNotes.${label}`)}
                    allowNone={command === "hiliteColor"}
                    onPick={(value) => {
                      editor.current?.command(command, value || "transparent");
                      close();
                    }}
                    onClose={close}
                  />
                )}
              </PickerTool>
            ))}
            {tool(t("stickyNotes.bullets"), List, "insertUnorderedList")}
            {tool(t("stickyNotes.numbers"), ListOrdered, "insertOrderedList")}
          </div>
          {note.other ? (
            <div role="alert" className="border-b border-text/10 px-3 py-2 text-sm text-text">
              {t("stickyNotes.other")}
              <span className="mt-1 flex gap-2">
                <Button size="sm" variant="secondary" onPress={() => state.settle(id, "mine")}>
                  {t("stickyNotes.keepMine")}
                </Button>
                <Button size="sm" variant="secondary" onPress={() => state.settle(id, "other")}>
                  {t("stickyNotes.takeOther")}
                </Button>
              </span>
            </div>
          ) : null}
          <StickyEditor
            key={note.loaded}
            ref={editor}
            label={t("stickyNotes.text")}
            placeholder={t("stickyNotes.placeholder")}
            isEmpty={!note.text && !/<li/i.test(note.body)}
            initial={note.body}
            onChange={(body) => state.change(id, { body })}
          />
          {note.unsaved === null ? null : (
            <p role="alert" className="shrink-0 px-3 py-1 text-sm text-danger">
              {note.unsaved || t("stickyNotes.unsaved")}
            </p>
          )}
          {note.remindAt || long > STICKY_NOTE_LIMITS.text * 0.9 ? (
            <p className="flex shrink-0 justify-between gap-2 px-3 py-1 text-xs text-text">
              <span>
                {note.remindedAt
                  ? t("stickyNotes.reminded", { at: formatDateTime(note.remindedAt, format) })
                  : note.remindAt
                    ? t("stickyNotes.reminderAt", { at: formatDateTime(note.remindAt, format) })
                    : null}
              </span>
              {long > STICKY_NOTE_LIMITS.text * 0.9 ? (
                <span>
                  {t("stickyNotes.characters", { count: long, max: STICKY_NOTE_LIMITS.text })}
                </span>
              ) : null}
            </p>
          ) : null}
          <button
            type="button"
            className={`${HANDLE} absolute right-0 bottom-0 size-6 cursor-nwse-resize`}
            aria-label={t("stickyNotes.resize")}
            aria-describedby={`${hints}-size`}
            {...drag("resize")}
          >
            <MoveDiagonal2 className="size-4" aria-hidden />
          </button>
        </>
      )}
      {asking ? (
        <ScheduleDialog
          title={t("stickyNotes.reminderTitle")}
          confirmLabel={t("stickyNotes.reminderSave")}
          {...(note.remindAt && !note.remindedAt ? { at: note.remindAt } : {})}
          onSchedule={async (at) => {
            await state.remind(id, at);
            setAsking(false);
          }}
          onClose={() => setAsking(false)}
          {...(note.remindAt
            ? {
                extra: {
                  label: t("stickyNotes.reminderRemove"),
                  onPress: async () => {
                    await state.remind(id, null);
                    setAsking(false);
                  },
                },
              }
            : {})}
        />
      ) : null}
    </div>
  );
}

function PickerTool({
  label,
  icon: Icon,
  children,
}: {
  label: string;
  icon: LucideIcon;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PopoverTrigger isOpen={open} onOpenChange={setOpen}>
      <Button variant="icon" size="compact" className={TOOL} aria-label={label}>
        <Icon className="size-4" aria-hidden />
      </Button>
      <Popover title={label} hideTitle placement="bottom">
        {children(() => setOpen(false))}
      </Popover>
    </PopoverTrigger>
  );
}
