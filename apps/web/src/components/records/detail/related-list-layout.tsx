"use client";

import { useEffect, useMemo, useState } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePreference } from "@/lib/preferences";

/** A user's own arrangement of a module's related lists: order and hidden lists. */
export interface RelatedListLayout {
  order: readonly string[];
  hidden: readonly string[];
}

export const EMPTY_RELATED_LIST_LAYOUT: RelatedListLayout = { order: [], hidden: [] };

export function parseRelatedListLayout(raw: string): RelatedListLayout {
  if (!raw) return EMPTY_RELATED_LIST_LAYOUT;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return EMPTY_RELATED_LIST_LAYOUT;
    const { order, hidden } = value as Record<string, unknown>;
    const ids = (list: unknown) =>
      Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
    return { order: ids(order), hidden: ids(hidden) };
  } catch {
    return EMPTY_RELATED_LIST_LAYOUT;
  }
}

/**
 * Orders lists by the user's saved order. Lists the user never placed (new ones) keep their
 * default position relative to each other and follow the placed ones they came after.
 */
export function orderRelatedLists<T extends { id: string }>(
  lists: readonly T[],
  layout: RelatedListLayout,
): T[] {
  if (layout.order.length === 0) return [...lists];
  const rank = new Map(layout.order.map((id, index) => [id, index]));
  let lastRank = -1;
  const keyed = lists.map((item, index) => {
    const placed = rank.get(item.id);
    if (placed !== undefined) lastRank = placed;
    return { item, primary: placed ?? lastRank + 0.5, index };
  });
  return keyed.sort((a, b) => a.primary - b.primary || a.index - b.index).map(({ item }) => item);
}

/** The lists a record page draws: the user's order, without the lists the user hid. */
export function applyRelatedListLayout<T extends { id: string }>(
  lists: readonly T[],
  layout: RelatedListLayout,
): T[] {
  const hidden = new Set(layout.hidden);
  return orderRelatedLists(lists, layout).filter((item) => !hidden.has(item.id));
}

/**
 * The arrangement to store after a change made on one record. Lists this record does not show
 * (some appear only where they are used) keep the place and the hidden state they had.
 */
export function mergeRelatedListLayout(
  previous: RelatedListLayout,
  changed: RelatedListLayout,
): RelatedListLayout {
  const known = new Set(changed.order);
  const order = [...changed.order];
  previous.order.forEach((id, index) => {
    if (known.has(id)) return;
    const before = previous.order[index - 1];
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
  });
  return { order, hidden: [...changed.hidden, ...previous.hidden.filter((id) => !known.has(id))] };
}

/** Per-user, per-module related list arrangement, kept with the user's other preferences. */
export function useRelatedListLayout(module: string) {
  const [raw, setRaw] = usePreference(`related-lists:${module}`, "");
  const layout = useMemo(() => parseRelatedListLayout(raw), [raw]);
  const setLayout = (next: RelatedListLayout) =>
    setRaw(next.order.length === 0 && next.hidden.length === 0 ? "" : JSON.stringify(next));
  return [layout, setLayout] as const;
}

type Row = { id: string; label: string; shown: boolean };

export function OrganizeRelatedListsDialog({
  isOpen,
  lists,
  layout,
  onSave,
  onEditLayout,
  onClose,
}: {
  isOpen: boolean;
  /** Every related list of the module in its default order. */
  lists: readonly { id: string; label: string }[];
  layout: RelatedListLayout;
  onSave: (next: RelatedListLayout) => void;
  /** Leads to the fields and sections of the page, for whoever may change them. */
  onEditLayout?: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const initial = useMemo<Row[]>(() => {
    const hidden = new Set(layout.hidden);
    return orderRelatedLists(lists, layout).map((list) => ({
      id: list.id,
      label: list.label,
      shown: !hidden.has(list.id),
    }));
  }, [lists, layout]);
  const [rows, setRows] = useState<Row[]>(initial);
  useEffect(() => {
    if (isOpen) setRows(initial);
  }, [isOpen, initial]);

  const move = (index: number, by: -1 | 1) =>
    setRows((current) => {
      const next = [...current];
      const target = index + by;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target] as Row, next[index] as Row];
      return next;
    });

  return (
    <ModalOverlay
      isOpen={isOpen}
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="w-full max-w-md rounded-lg border border-border bg-surface p-6 shadow-lg outline-none">
        <Dialog className="outline-none" data-testid="organize-related-lists">
          <Heading slot="title" className="text-lg font-semibold text-text">
            {t("records.detail.organizeTitle")}
          </Heading>
          <p className="mt-1 text-sm text-text-muted">{t("records.detail.organizeHint")}</p>
          <ul className="mt-4 flex max-h-[60vh] flex-col gap-1 overflow-auto">
            {rows.map((row, index) => (
              <li key={row.id} className="flex items-center gap-2" data-list-id={row.id}>
                <Checkbox
                  label={row.label}
                  isSelected={row.shown}
                  onChange={(shown) =>
                    setRows((current) =>
                      current.map((item) => (item.id === row.id ? { ...item, shown } : item)),
                    )
                  }
                  className="flex-1"
                />
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={t("records.detail.moveUp", { name: row.label })}
                  isDisabled={index === 0}
                  onPress={() => move(index, -1)}
                >
                  <Icons.chevronUp aria-hidden className="size-4" />
                </Button>
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={t("records.detail.moveDown", { name: row.label })}
                  isDisabled={index === rows.length - 1}
                  onPress={() => move(index, 1)}
                >
                  <Icons.chevronDown aria-hidden className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
          {onEditLayout ? (
            <div className="mt-4">
              <Button variant="ghost" size="sm" onPress={onEditLayout}>
                {t("recordTools.page.editLayout")}
              </Button>
            </div>
          ) : null}
          <div className="mt-6 flex items-center justify-between gap-2">
            <Button
              variant="ghost"
              onPress={() => {
                onSave(EMPTY_RELATED_LIST_LAYOUT);
                onClose();
              }}
            >
              {t("records.detail.restoreDefault")}
            </Button>
            <div className="flex gap-2">
              <Button variant="secondary" onPress={onClose}>
                {t("common.actions.cancel")}
              </Button>
              <Button
                variant="primary"
                onPress={() => {
                  onSave(
                    mergeRelatedListLayout(layout, {
                      order: rows.map((row) => row.id),
                      hidden: rows.filter((row) => !row.shown).map((row) => row.id),
                    }),
                  );
                  onClose();
                }}
              >
                {t("common.actions.save")}
              </Button>
            </div>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
