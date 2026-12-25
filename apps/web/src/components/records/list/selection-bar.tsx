"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import {
  Menu,
  type MenuAction,
  MenuItem,
  MenuTrigger,
  Submenu,
  SubmenuTrigger,
} from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";

export interface SelectionBarProps {
  selectedCount: number;
  onClear: () => void;
  /** Omitted: the profile or the module has no such action, and the button is not drawn. */
  /** The Actions menu operations. */
  actions?: readonly MenuAction[];
  onSendEmail?: () => void;
  /** The profile has no mass e-mail for the module. */
  hideSendEmail?: boolean;
  /** The menu of the Tags button. */
  tags?: {
    onAdd: () => void;
    /** Absent while no ticked record is known to carry a tag. */
    onRemove?: () => void;
    /** The menu opens: time to find out which tags the records carry. */
    onOpen?: () => void;
  };
  onMassUpdate?: () => void;
}

/** How many of the buttons, from the first, stay in the row; the menu trigger takes room too. */
export function buttonsThatFit(
  widths: readonly number[],
  available: number,
  { gap, menu, hasMenu }: { gap: number; menu: number; hasMenu: boolean },
): number {
  if (available <= 0) return widths.length;
  const row = (count: number, withMenu: boolean) =>
    widths.slice(0, count).reduce((sum, width) => sum + width + gap, withMenu ? menu + gap : 0) -
    gap;
  if (row(widths.length, hasMenu) <= available) return widths.length;
  let count = widths.length - 1;
  while (count > 0 && row(count, true) > available) count -= 1;
  return count;
}

export function SelectionBar({
  selectedCount,
  onClear,
  actions = [],
  onSendEmail,
  hideSendEmail = false,
  tags,
  onMassUpdate,
}: SelectionBarProps) {
  const t = useUiTranslations();
  const tagRows: readonly MenuAction[] = tags
    ? [
        { id: "add-tags", label: t("records.actions.addTags"), onAction: tags.onAdd },
        {
          id: "remove-tags",
          label: t("records.actions.removeTags"),
          isDisabled: !tags.onRemove,
          onAction: () => tags.onRemove?.(),
        },
      ]
    : [];
  const buttons = [
    !hideSendEmail && {
      id: "bar-send-email",
      label: t("records.list.sendEmail"),
      width: "min-w-(--size-list-selection-send-email-width)",
      laterModule: onSendEmail ? undefined : ("M10" as const),
      onPress: onSendEmail,
      rows: undefined,
    },
    tags && {
      id: "bar-tags",
      label: t("records.list.tags"),
      width: "min-w-(--size-list-selection-tags-width)",
      laterModule: undefined,
      onPress: undefined,
      rows: tagRows,
    },
    onMassUpdate && {
      id: "bar-mass-update",
      label: t("records.list.massUpdate"),
      width: "min-w-(--size-list-mass-update-button-width)",
      laterModule: undefined,
      onPress: onMassUpdate,
      rows: undefined,
    },
  ].filter((button) => !!button);
  const row = useRef<HTMLDivElement>(null);
  const [fitting, setFitting] = useState(Number.POSITIVE_INFINITY);
  const hasMenu = actions.length > 0;
  const shown = selectedCount > 0;
  // Every button stays in the page, the ones without room unseen, so each can still be measured.
  const names = buttons.map((button) => button.label).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the names say when to measure again.
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => {
      const drawn = [...element.querySelectorAll<HTMLElement>("[data-bar-button]")];
      const style = getComputedStyle(element);
      const menu = Number.parseFloat(style.getPropertyValue("--size-list-selection-actions-width"));
      setFitting(
        buttonsThatFit(
          drawn.map((button) => button.offsetWidth),
          element.clientWidth,
          { gap: Number.parseFloat(style.columnGap) || 0, menu: menu || 0, hasMenu },
        ),
      );
    };
    measure();
    document.fonts?.ready.then(measure);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown, names, hasMenu]);
  if (!shown) return null;
  const menuItems: readonly MenuAction[] = [
    ...buttons
      .slice(fitting)
      .flatMap(
        ({ id, label, laterModule, onPress, rows }) =>
          rows ?? [{ id, label, laterModule, onAction: () => onPress?.() }],
      ),
    ...actions,
  ];

  return (
    <div
      className="flex h-(--size-list-toolbar-height) items-center gap-(--size-list-selection-strip-gap) ps-3"
      data-selection-bar
    >
      <div
        className="flex h-(--size-list-selection-counter-height) min-w-(--size-list-selection-counter-width) shrink-0 items-center justify-between gap-2 whitespace-nowrap text-md font-normal text-text"
        data-part="selection-strip"
      >
        <span data-part="selection-count">
          {t("records.list.selectedCount", { count: selectedCount })}
        </span>
        <Button
          variant="ghost"
          size="compact"
          className="h-(--size-list-selection-clear-height) min-w-(--size-list-selection-clear-width) justify-start text-md font-normal text-primary data-hovered:bg-transparent data-hovered:underline data-pressed:bg-transparent"
          onPress={onClear}
        >
          {t("records.list.clear")}
        </Button>
      </div>
      <div
        ref={row}
        className="relative flex min-w-0 flex-1 items-center gap-(--size-list-selection-button-gap)"
        data-part="record-actions"
      >
        {buttons.map(({ id, label, width, laterModule, onPress, rows }, index) => {
          const button = (
            <Button
              key={id}
              variant="selection"
              size="listSelection"
              className={`${width} shrink-0 whitespace-nowrap ${
                index < fitting ? "" : "invisible absolute left-0"
              }`}
              data-bar-button
              laterModule={laterModule}
              onPress={onPress}
            >
              {label}
              {rows ? <Icons.chevronDown aria-hidden className="ml-1 h-3 w-3 shrink-0" /> : null}
            </Button>
          );
          return rows ? (
            <MenuTrigger key={id} onOpenChange={(open) => open && tags?.onOpen?.()}>
              {button}
              <BarMenu items={rows} />
            </MenuTrigger>
          ) : (
            button
          );
        })}
        {menuItems.length > 0 ? (
          <MenuTrigger
            onOpenChange={(open) => {
              if (open && buttons.slice(fitting).some(({ rows }) => rows)) tags?.onOpen?.();
            }}
          >
            <Button
              variant="selection"
              size="listSelection"
              className="w-(--size-list-selection-actions-width) shrink-0 px-0"
              aria-label={t("records.list.actions")}
            >
              <Icons.ellipsis aria-hidden="true" className="h-4 w-4 shrink-0" />
            </Button>
            <BarMenu items={menuItems} />
          </MenuTrigger>
        ) : null}
      </div>
    </div>
  );
}

function BarMenu({ items }: { items: readonly MenuAction[] }) {
  return (
    <Menu
      width="actions"
      onAction={(key) => items.find((item) => item.id === key && !item.laterModule)?.onAction()}
    >
      {items.map((item) =>
        item.submenu ? (
          <SubmenuTrigger key={item.id}>
            <MenuItem
              id={item.id}
              appearance="measured"
              textValue={item.label}
              className="h-(--size-list-selection-menu-row-height)"
            >
              <span className="min-w-0 flex-1 truncate" title={item.label}>
                {item.label}
              </span>
              <Icons.chevronRight aria-hidden className="h-3 w-3 shrink-0" />
            </MenuItem>
            <Submenu ariaLabel={item.label}>
              {item.submenu.map((child) => (
                <MenuItem
                  key={child.id}
                  id={child.id}
                  appearance="measured"
                  onAction={child.onAction}
                >
                  {child.label}
                </MenuItem>
              ))}
            </Submenu>
          </SubmenuTrigger>
        ) : (
          <MenuItem
            key={item.id}
            id={item.id}
            laterModule={item.laterModule}
            appearance="measured"
            isDisabled={item.isDisabled || Boolean(item.unavailableReason)}
            textValue={item.label}
            className="h-(--size-list-selection-menu-row-height)"
          >
            <span className="min-w-0 flex-1" title={item.unavailableReason}>
              {item.label}
            </span>
          </MenuItem>
        ),
      )}
    </Menu>
  );
}
