"use client";

import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";

const COLUMNS = 12;
const ROW_HEIGHT = 120;
const GAP = 12;
const DRAG_TYPE = "application/x-dashboard-component";
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Card chrome controls shown on hover or focus without hiding them from keyboard or touch. */
export const CARD_HOVER_CONTROL =
  "opacity-0 transition-opacity duration-(--duration-card-controls) group-hover/card:opacity-100 group-focus-within/card:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100";

export interface GridItem {
  id: string;
  /** Twelfths of the width, and rows of the grid. */
  width: number;
  height: number;
}
const resized = <T extends GridItem>(item: T, width: number, height: number): T => ({
  ...item,
  width: clamp(width, 2, COLUMNS),
  height: clamp(height, 1, 6),
});
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(clamp(to, 0, next.length), 0, item);
  return next;
}

export interface GridEditing<T> {
  onChange(items: T[]): void;
  onEdit(item: T): void;
  onClone?(item: T): void;
  /** Offers moving and resizing in the menu too, not only with the handle and by dragging. */
  arrange?: boolean;
}

/** Cards in twelve columns. With `editing` they can be moved, resized, changed and deleted. */
export function GridFrame<T extends GridItem>({
  items,
  titleOf,
  heading,
  tools,
  entries,
  alone = null,
  deleteMessage,
  editing,
  children,
}: {
  items: readonly T[];
  titleOf(item: T): string;
  /** Stands in place of the title; null keeps the title. */
  heading?(item: T, title: string): ReactNode;
  /** Buttons before the menu of a card. */
  tools?(item: T, title: string): ReactNode;
  /** Further entries of the menu of a card, which people who only look get too. */
  entries?: ((item: T, title: string) => ReactNode) | undefined;
  /** The only card on paper. */
  alone?: string | null;
  deleteMessage(title: string): string;
  editing: GridEditing<T> | null;
  children(item: T): ReactNode;
}) {
  const t = useUiTranslations();
  const grid = useRef<HTMLDivElement>(null);
  const [deleting, setDeleting] = useState<T | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  /** Size under the pointer; stored when it is released. */
  const [sizing, setSizing] = useState<T | null>(null);
  const replace = (next: T) =>
    editing?.onChange(items.map((item) => (item.id === next.id ? next : item)));

  function startResize(item: T, event: React.PointerEvent<HTMLElement>) {
    event.preventDefault();
    const handle = event.currentTarget;
    const column = ((grid.current?.clientWidth ?? 0) + GAP) / COLUMNS;
    const { clientX, clientY, pointerId } = event;
    let next = item;
    handle.setPointerCapture(pointerId);
    const move = (at: PointerEvent) => {
      next = resized(
        item,
        item.width + Math.round((at.clientX - clientX) / column),
        item.height + Math.round((at.clientY - clientY) / (ROW_HEIGHT + GAP)),
      );
      setSizing(next);
    };
    const stop = (at: Event) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
      setSizing(null);
      if (at.type === "pointerup" && (next.width !== item.width || next.height !== item.height))
        replace(next);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }

  return (
    <div
      ref={grid}
      className="grid grid-cols-12"
      style={{ gap: "var(--size-card-grid-gap)", gridAutoRows: `minmax(${ROW_HEIGHT}px, auto)` }}
    >
      {items.map((item, index) => {
        const shown = sizing?.id === item.id ? sizing : item;
        const title = titleOf(item);
        const move = (to: number) => editing?.onChange(moveItem(items, index, to));
        const resize = (width: number, height: number) => replace(resized(item, width, height));
        return (
          <section
            key={item.id}
            aria-label={title}
            data-component={item.id}
            style={
              {
                "--columns": shown.width,
                gridRow: `span ${shown.height}`,
                height: shown.height * ROW_HEIGHT + (shown.height - 1) * GAP,
              } as CSSProperties
            }
            className={`group/card relative col-span-12 flex min-w-0 flex-col rounded-md border bg-surface p-4 shadow-xs lg:[grid-column:span_var(--columns)] ${dragged && dragged !== item.id ? "border-dashed border-primary" : "border-transparent"} ${dragged === item.id ? "opacity-50" : ""} ${alone !== null && alone !== item.id ? "print:hidden" : ""}`}
            onDragOver={(event) => dragged && event.preventDefault()}
            onDrop={(event) => {
              const from = items.findIndex(
                ({ id }) => id === event.dataTransfer.getData(DRAG_TYPE),
              );
              if (from < 0 || from === index) return;
              event.preventDefault();
              editing?.onChange(moveItem(items, from, index));
            }}
          >
            {/* biome-ignore lint/a11y/noStaticElementInteractions: dragging has menu equivalents. */}
            <div
              className={`flex items-center justify-between gap-2 pb-2 ${editing ? "cursor-grab" : ""}`}
              draggable={editing !== null}
              onDragStart={(event) => {
                event.dataTransfer.setData(DRAG_TYPE, item.id);
                event.dataTransfer.effectAllowed = "move";
                setDragged(item.id);
              }}
              onDragEnd={() => setDragged(null)}
            >
              <h2
                className="truncate text-[length:var(--size-card-title-font)] font-semibold text-text-strong"
                title={title}
              >
                {heading?.(item, title) ?? title}
              </h2>
              <span className="flex shrink-0 items-center print:hidden">
                {tools?.(item, title)}
                {(editing || entries) && (
                  <MenuTrigger>
                    <Button
                      variant="icon"
                      size="compact"
                      aria-label={t("dashboards.card.actions", { name: title })}
                      className={CARD_HOVER_CONTROL}
                    >
                      <Icons.ellipsis className="size-4" aria-hidden />
                    </Button>
                    <Menu
                      disabledKeys={[
                        ...(index === 0 ? ["earlier"] : []),
                        ...(index === items.length - 1 ? ["later"] : []),
                        ...(item.width >= COLUMNS ? ["wider"] : []),
                        ...(item.width <= 2 ? ["narrower"] : []),
                        ...(item.height >= 6 ? ["taller"] : []),
                        ...(item.height <= 1 ? ["shorter"] : []),
                      ]}
                    >
                      {(
                        [
                          ...(editing?.onClone
                            ? [["clone", () => editing.onClone?.(item)] as const]
                            : []),
                          ...(editing
                            ? ([
                                ["edit", () => editing.onEdit(item)],
                                ["delete", () => setDeleting(item)],
                              ] as const)
                            : []),
                          ...(editing?.arrange
                            ? ([
                                ["earlier", () => move(index - 1)],
                                ["later", () => move(index + 1)],
                                ["wider", () => resize(item.width + 1, item.height)],
                                ["narrower", () => resize(item.width - 1, item.height)],
                                ["taller", () => resize(item.width, item.height + 1)],
                                ["shorter", () => resize(item.width, item.height - 1)],
                              ] as const)
                            : []),
                        ] as const
                      ).map(([name, run]) => (
                        <MenuItem key={name} id={name} onAction={run}>
                          {t(`dashboards.card.${name}`)}
                        </MenuItem>
                      ))}
                      {entries?.(item, title)}
                    </Menu>
                  </MenuTrigger>
                )}
              </span>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">{children(item)}</div>
            {editing && (
              <button
                type="button"
                aria-label={t("dashboards.card.resize", { name: title })}
                className={`absolute right-0 bottom-0 hidden size-5 cursor-nwse-resize touch-none lg:block print:hidden ${CARD_HOVER_CONTROL}`}
                onPointerDown={(event) => startResize(item, event)}
                onKeyDown={(event) => {
                  const step = {
                    ArrowRight: [1, 0],
                    ArrowLeft: [-1, 0],
                    ArrowDown: [0, 1],
                    ArrowUp: [0, -1],
                  }[event.key];
                  if (!step) return;
                  event.preventDefault();
                  resize(item.width + (step[0] ?? 0), item.height + (step[1] ?? 0));
                }}
              >
                <svg viewBox="0 0 20 20" className="text-text-muted" aria-hidden="true">
                  <path d="M16 8v8H8" fill="none" stroke="currentColor" strokeWidth="1.5" />
                </svg>
              </button>
            )}
          </section>
        );
      })}
      <ConfirmDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("dashboards.deleteComponentTitle")}
        message={deleting ? deleteMessage(titleOf(deleting)) : ""}
        confirmLabel={t("dashboards.card.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        onConfirm={() => {
          const gone = deleting?.id;
          setDeleting(null);
          editing?.onChange(items.filter(({ id }) => id !== gone));
        }}
      />
    </div>
  );
}
