"use client";

import type { PicklistColor } from "@crm/core/records";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { picklistColor } from "@/components/records/picklist-color";
import { Button } from "@/components/ui/button";
import type { ModuleKey } from "@/components/ui/later-module";
import { Link } from "@/components/ui/link";
import { Skeleton } from "@/components/ui/skeleton";
import { useUiTranslations } from "@/i18n/client-provider";
import "@/components/parts.css";

export interface BoardCard {
  id: string;
  rows: readonly {
    text: string;
    href?: string;
    tone?: "danger";
    strong?: boolean;
    /** API name of the field the row shows, when the module supplies it. */
    fieldKey?: string;
  }[];
  iconLink?: { href: string; label: string; icon: ReactNode; laterModule?: ModuleKey };
  /** Module-owned controls drawn in the card's bottom corner. */
  actions?: ReactNode;
  /** The viewer may not change this record, so the card stays where it is. */
  locked?: boolean;
}
export interface BoardColumn {
  key: string;
  label: string;
  color?: PicklistColor;
  count: number;
  percentage?: string;
  totalText?: string;
  cards: readonly BoardCard[];
  /** Loads the next cards; omitted once all of them are shown. */
  onShowMore?: () => void;
}
// biome-ignore lint/suspicious/noConfusingVoidType: mutation callbacks may resolve without an explicit result
export type BoardMoveResult = "moved" | "cancelled" | { to: string } | void;
export interface RecordBoardProps {
  columns: readonly BoardColumn[];
  toolbar?: ReactNode;
  createLabel: string;
  /** Omitted for people who may not create records. */
  onCreate?: ((columnKey: string) => void) | undefined;
  onMove: (cardId: string, fromKey: string, toKey: string) => Promise<BoardMoveResult>;
  /** Pure module-owned projection for pending and redirected moves; omitted preserves all rows. */
  buildOptimisticCard?: (card: BoardCard, targetColumn: BoardColumn) => BoardCard;
  loading?: boolean;
  /** The style saved with the view. Explicit picklist colors decorate their own columns. */
  headerStyle?: string;
  /** Ticked cards, for the mass actions of the list; omitted draws no checkboxes. */
  selection?: { ids: readonly string[]; onChange: (ids: string[]) => void } | undefined;
  children?: ReactNode;
}

/** Service-free board. Optimistic moves remain until incoming data acknowledges them. */
export function RecordBoard({
  columns,
  toolbar,
  createLabel,
  onCreate,
  onMove,
  buildOptimisticCard,
  loading,
  headerStyle,
  selection,
  children,
}: RecordBoardProps) {
  const t = useUiTranslations();
  const [moves, setMoves] = useState<Record<string, { from: string; to: string; card: BoardCard }>>(
    {},
  );
  const [collapsed, setCollapsed] = useState<readonly string[]>([]);
  const pending = useRef(new Set<string>());
  const dragging = useRef<{ id: string; from: string } | null>(null);

  useEffect(() => {
    setMoves((current) => {
      const next = { ...current };
      let changed = false;
      for (const [id, movement] of Object.entries(current)) {
        if (!pending.current.has(id)) {
          const inTarget = columns
            .find((column) => column.key === movement.to)
            ?.cards.some((card) => card.id === id);
          const inSource = columns
            .find((column) => column.key === movement.from)
            ?.cards.some((card) => card.id === id);
          const inAny = columns.some((column) => column.cards.some((card) => card.id === id));
          if (inTarget || (!inSource && inAny) || !inAny) {
            delete next[id];
            changed = true;
          }
        }
      }
      return changed ? next : current;
    });
  }, [columns]);

  async function move(id: string, from: string, to: string) {
    if (from === to || pending.current.has(id)) return;
    const previous = moves[id];
    const originalCard =
      previous?.card ??
      columns.find((column) => column.key === from)?.cards.find((item) => item.id === id);
    if (!originalCard) return;
    const targetColumn = columns.find((column) => column.key === to);
    const card =
      targetColumn && buildOptimisticCard
        ? buildOptimisticCard(originalCard, targetColumn)
        : originalCard;
    pending.current.add(id);
    setMoves((current) => ({ ...current, [id]: { from, to, card } }));
    try {
      const result = await onMove(id, from, to);
      if (result !== "cancelled") {
        const finalTo = typeof result === "object" && result && "to" in result ? result.to : to;
        const finalTargetColumn = columns.find((column) => column.key === finalTo);
        const finalCard =
          finalTargetColumn && buildOptimisticCard
            ? buildOptimisticCard(originalCard, finalTargetColumn)
            : card;
        setMoves((current) => ({
          ...current,
          [id]: { from, to: finalTo, card: finalCard },
        }));
        return;
      }
    } catch {
      // Rejected moves restore the original position without inventing an error control.
    } finally {
      pending.current.delete(id);
    }
    setMoves((current) => {
      const next = { ...current };
      if (previous) next[id] = previous;
      else delete next[id];
      return next;
    });
  }

  return (
    <div className="record-board" data-record-board>
      {toolbar ? <div className="record-board-toolbar">{toolbar}</div> : null}
      <div className="record-board-scroll" data-board-scroll>
        {columns.map((column) => {
          const cards = column.cards.filter(
            (card) => !moves[card.id] || moves[card.id]?.to === column.key,
          );
          for (const [id, movement] of Object.entries(moves)) {
            if (movement.to === column.key && !cards.some((card) => card.id === id))
              cards.push(movement.card);
          }
          const folded = collapsed.includes(column.key);
          const selectedCount = selection
            ? cards.filter(({ id }) => selection.ids.includes(id)).length
            : 0;
          const allSelected = cards.length > 0 && selectedCount === cards.length;
          const color = picklistColor(column.color);
          return (
            <section
              key={column.key}
              className="record-board-column"
              data-collapsed={folded || undefined}
              aria-label={column.label}
              data-board-column={column.key}
              onDragOver={(event) => {
                if (dragging.current) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                const source = dragging.current;
                dragging.current = null;
                if (source) void move(source.id, source.from, column.key);
              }}
            >
              <header
                className="record-board-header"
                data-header-style={headerStyle}
                data-column-color={column.color}
                data-has-selection={selectedCount > 0 || undefined}
                style={color ? ({ "--board-column-color": color } as CSSProperties) : undefined}
              >
                <div className="record-board-heading">
                  <span>{column.label}</span>
                  <span className="record-board-count">{column.count}</span>
                  {column.percentage !== undefined ? (
                    <>
                      <span className="text-text-muted" aria-hidden>
                        •
                      </span>
                      <span>{column.percentage}</span>
                    </>
                  ) : null}
                </div>
                {column.totalText !== undefined ? (
                  <div className="font-semibold record-board-total">{column.totalText}</div>
                ) : null}
                {selection && !loading && cards.length > 0 ? (
                  <input
                    type="checkbox"
                    className="record-board-checkbox"
                    aria-label={t("records.kanban.selectColumn", { column: column.label })}
                    checked={allSelected}
                    ref={(input) => {
                      if (input) input.indeterminate = selectedCount > 0 && !allSelected;
                    }}
                    onChange={(event) => {
                      const ids = new Set(cards.map((card) => card.id));
                      selection.onChange(
                        event.target.checked
                          ? [...new Set([...selection.ids, ...ids])]
                          : selection.ids.filter((id) => !ids.has(id)),
                      );
                    }}
                  />
                ) : null}
              </header>
              <div className="record-board-cards" hidden={folded}>
                {loading ? (
                  <Skeleton />
                ) : (
                  cards.map((card) => (
                    <article
                      key={card.id}
                      className="record-board-card"
                      data-board-card={card.id}
                      data-selected={selection?.ids.includes(card.id) || undefined}
                      draggable={!card.locked && !pending.current.has(card.id)}
                      onDragStart={(event) => {
                        dragging.current = { id: card.id, from: column.key };
                        event.dataTransfer.setData("text/plain", card.id);
                        event.dataTransfer.effectAllowed = "move";
                      }}
                      onDragEnd={() => {
                        dragging.current = null;
                      }}
                    >
                      {selection ? (
                        <input
                          type="checkbox"
                          className="record-board-checkbox"
                          aria-label={t("records.list.selectRow", {
                            text: card.rows[0]?.text ?? card.id,
                          })}
                          checked={selection.ids.includes(card.id)}
                          onChange={(event) =>
                            selection.onChange(
                              event.target.checked
                                ? [...selection.ids, card.id]
                                : selection.ids.filter((id) => id !== card.id),
                            )
                          }
                        />
                      ) : null}
                      {card.rows.map((row, index) => (
                        <div
                          // biome-ignore lint/suspicious/noArrayIndexKey: ordered, stateless display lines can repeat text
                          key={`${index}-${row.text}`}
                          data-board-title={index === 0 || undefined}
                          data-board-field={row.fieldKey}
                          className={
                            [
                              row.tone === "danger" ? "text-danger" : "",
                              row.strong ? "font-semibold" : "",
                            ]
                              .filter(Boolean)
                              .join(" ") || undefined
                          }
                        >
                          {row.href ? (
                            <Link
                              href={row.href}
                              variant="body"
                              className={index === 0 || row.strong ? "font-semibold" : undefined}
                            >
                              {row.text}
                            </Link>
                          ) : (
                            row.text
                          )}
                        </div>
                      ))}
                      {card.actions}
                      {card.iconLink ? (
                        <Link
                          href={card.iconLink.href}
                          laterModule={card.iconLink.laterModule}
                          aria-label={card.iconLink.label}
                          variant="icon"
                          className="record-board-icon-link"
                        >
                          {card.iconLink.icon}
                        </Link>
                      ) : null}
                    </article>
                  ))
                )}
                {column.onShowMore && !loading ? (
                  <Button variant="ghost" onPress={column.onShowMore} className="text-primary">
                    {t("records.kanban.showMore")}
                  </Button>
                ) : null}
              </div>
              <footer className="record-board-footer">
                {onCreate && !folded ? (
                  <Button
                    variant="ghost"
                    data-board-footer-create
                    onPress={() => onCreate(column.key)}
                    className="text-primary flex-1 justify-start"
                  >
                    {createLabel === "Create Deal"
                      ? t("records.actions.create", {
                          module: t("metadata.modules.Deals.singular"),
                        })
                      : createLabel}
                  </Button>
                ) : null}
                <button
                  type="button"
                  className="record-board-footer-arrows"
                  aria-expanded={!folded}
                  aria-label={t(folded ? "records.kanban.expand" : "records.kanban.collapse", {
                    column: column.label,
                  })}
                  onClick={() =>
                    setCollapsed((keys) =>
                      folded ? keys.filter((key) => key !== column.key) : [...keys, column.key],
                    )
                  }
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    width="20"
                    height="20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M2 12h7m-3-3 3 3-3 3M22 12h-7m3-3-3 3 3 3M12 6v12" />
                  </svg>
                </button>
              </footer>
            </section>
          );
        })}
      </div>
      {children}
    </div>
  );
}
