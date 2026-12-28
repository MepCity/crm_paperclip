"use client";

import { searchKey } from "@crm/core/text";
import "@/components/parts.css";

import { type ReactNode, useId, useState } from "react";
import { Button, ListBox, type Selection } from "react-aria-components";
import { useUiTranslations } from "@/i18n/client-provider";
import { Icons } from "./icon";
import { Popover, PopoverTrigger } from "./popover";
import { TextField } from "./text-field";

/** React Aria reports selection changes as a set even in single mode, so read its first key. */
function firstKey(keys: Selection): string | null {
  if (keys == null) return null;
  if (typeof keys === "object") {
    for (const key of keys) return String(key);
    return null;
  }
  return String(keys);
}

export interface SearchableSelectProps<T extends object> {
  label: string;
  /** Typography role of the trigger, matching `Select`'s variants. */
  variant?: "default" | "sort";
  /** Keeps the accessible name and removes the label from the visual layout. */
  hideLabel?: boolean;
  /** Text the trigger shows for the current selection. */
  valueText: string;
  /** A visual prefix when the accessible label already names the field. */
  valuePrefix?: string;
  /** Options in display order; the component never sorts them. */
  options: readonly T[];
  /** Stable identity of an option. */
  optionKey: (option: T) => string;
  /** Text of an option: the row's content and what the search field matches. */
  optionText: (option: T) => string;
  /** Renders one row for an option, normally a `SelectItem` carrying `optionKey` as its id. */
  children: (option: T) => ReactNode;
  /** `optionKey` of the selected option, or null while nothing is selected. */
  selectedKey: string | null;
  /** Called with the chosen option; the panel closes itself. */
  onSelect: (option: T) => void;
  /** Accessible name of the search field. */
  searchLabel: string;
  searchPlaceholder?: string;
  /** Accessible name of the option layer. */
  panelTitle: string;
  /** Gap between the trigger and the panel; a negative value overlaps the trigger's border. */
  offset?: number;
  className?: string;
  autoFocus?: boolean;
  triggerClassName?: string;
  filledCaret?: boolean;
  popoverClassName?: string;
  contentClassName?: string;
  /** Class of the band that holds the search field above the list. */
  searchClassName?: string;
  listClassName?: string;
}

/**
 * A single-choice selector whose option panel carries a search field above the list. The
 * search matches `optionText` case-insensitively and leaves the list empty when nothing
 * matches. It loads no data and keeps the order of the options it is given.
 */
export function SearchableSelect<T extends object>({
  label,
  variant = "default",
  hideLabel = false,
  valueText,
  valuePrefix,
  options,
  optionKey,
  optionText,
  children,
  selectedKey,
  onSelect,
  searchLabel,
  searchPlaceholder,
  panelTitle,
  offset,
  className,
  autoFocus,
  triggerClassName,
  filledCaret,
  popoverClassName,
  contentClassName,
  searchClassName,
  listClassName,
}: SearchableSelectProps<T>) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const labelId = useId();
  const valueId = useId();
  const needle = searchKey(query.trim());
  const visible = needle
    ? options.filter((option) => searchKey(optionText(option)).includes(needle))
    : options;
  const selectedVisible = visible.some((option) => optionKey(option) === selectedKey);
  /** A plain ListBox does not dismiss its overlay, so the choice closes it here. */
  function choose(keys: Selection) {
    const key = firstKey(keys);
    // Pressing the chosen option again takes it out of the list's own selection: it stays chosen.
    if (key == null) return setOpen(false);
    const option = visible.find((item) => optionKey(item) === key);
    if (!option) return;
    onSelect(option);
    setOpen(false);
  }
  return (
    <div className={`flex flex-col gap-1 ${className ?? ""}`}>
      <span
        id={labelId}
        className={hideLabel ? "sr-only record-label text-md" : "record-label text-md"}
      >
        {label}
      </span>
      <PopoverTrigger
        isOpen={open}
        onOpenChange={(next) => {
          // Every opening starts with an empty search field.
          if (next) setQuery("");
          setOpen(next);
        }}
      >
        <Button
          autoFocus={autoFocus}
          aria-labelledby={`${labelId} ${valueId}`}
          className={
            triggerClassName ??
            (variant === "sort"
              ? "record-control record-control-sort flex items-center justify-between text-left"
              : "record-control flex items-center justify-between text-left")
          }
        >
          <span className="truncate">
            {valuePrefix && <span aria-hidden>{valuePrefix}</span>}
            <span id={valueId}>{valueText}</span>
          </span>
          {filledCaret ? (
            <Icons.filterChevronDown
              className="h-(--size-settings-filter-caret-height) w-(--size-settings-filter-caret-width) shrink-0"
              aria-hidden
            />
          ) : variant === "sort" ? (
            <Icons.recordFormCaret
              className="h-(--size-form-caret-height) w-(--size-form-caret-width) shrink-0 text-(--color-form-caret)"
              aria-hidden="true"
            />
          ) : (
            <Icons.chevronDown className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
          )}
        </Button>
        <Popover
          title={panelTitle}
          hideTitle
          offset={offset}
          placement="bottom start"
          className={`choice-scroll-panel searchable-select-panel selection-panel ${popoverClassName ?? ""}`}
          contentClassName={`choice-scroll-content ${contentClassName ?? ""}`}
        >
          <div className={searchClassName}>
            <TextField
              variant="filter-search"
              size="fill"
              label={searchLabel}
              placeholder={searchPlaceholder ?? t("common.actions.search")}
              value={query}
              onChange={setQuery}
            />
          </div>
          <ListBox
            aria-label={t("common.optionsOf", { label })}
            selectionMode="single"
            items={visible}
            selectedKeys={
              selectedVisible && selectedKey != null ? new Set([selectedKey]) : new Set<string>()
            }
            onSelectionChange={choose}
            className={`choice-scroll-list outline-none ${listClassName ?? ""}`}
          >
            {children}
          </ListBox>
        </Popover>
      </PopoverTrigger>
    </div>
  );
}
