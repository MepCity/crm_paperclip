"use client";

import { foldCase } from "@crm/core/text";
import { ComboBox, Input, ListBox, ListBoxItem, Popover } from "react-aria-components";
import { useUtilityLabel } from "@/i18n/utility-labels";

const NEW_TAG = "new-tag";

/** Free-form tag input; catalogue selection and delimiter entry share one pending list. */
export function TagEntry({
  value,
  onChange,
  onAdd,
  suggestions,
  disabled,
  offerAll = false,
  newLabel,
  bare = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onAdd: (value: string) => void;
  suggestions: readonly { id: string; name: string }[];
  disabled: boolean;
  /** Offers every suggestion before anything is typed. */
  offerAll?: boolean;
  /** Offers the typed name as a new tag, under this text. */
  newLabel?: (name: string) => string;
  /** Without a frame of its own, for a box that holds the chosen tags too. */
  bare?: boolean;
}) {
  const copy = useUtilityLabel();
  const matches = value.trim()
    ? suggestions.filter((tag) => foldCase(tag.name).includes(foldCase(value.trim())))
    : offerAll
      ? suggestions
      : [];
  const typed = value.trim();
  const isNew =
    newLabel && typed && !suggestions.some((tag) => foldCase(tag.name) === foldCase(typed));
  const items = isNew ? [...matches, { id: NEW_TAG, name: newLabel(typed) }] : matches;
  return (
    <ComboBox
      aria-label={copy("Enter Tags")}
      allowsCustomValue
      inputValue={value}
      selectedKey={null}
      onInputChange={onChange}
      onSelectionChange={(key) => {
        if (key === NEW_TAG) return onAdd(typed);
        const tag = suggestions.find((item) => item.id === key);
        if (tag) onAdd(tag.name);
      }}
      items={items}
      menuTrigger={offerAll ? "focus" : "input"}
      isDisabled={disabled}
      className="min-w-0 flex-1"
    >
      <Input
        // An opening list would hide the rest of the window from the start.
        autoFocus={!offerAll}
        placeholder={copy("Enter Tags")}
        className={
          bare
            ? "w-full bg-transparent py-0.5 text-md text-text outline-none"
            : "w-full rounded-md border border-border bg-surface px-3 py-1.5 text-md text-text outline-none focus:border-primary focus:ring-1 focus:ring-focus-ring"
        }
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (
            event.key === "," ||
            (event.key === "Enter" && !event.currentTarget.getAttribute("aria-activedescendant"))
          ) {
            event.preventDefault();
            if (value.trim()) onAdd(value);
          }
        }}
      />
      <Popover className="max-h-60 overflow-auto rounded-md border border-border bg-surface shadow-lg">
        <ListBox items={items} className="p-1 outline-none">
          {(tag) => (
            <ListBoxItem
              id={tag.id}
              textValue={tag.name}
              className="rounded px-3 py-2 text-sm outline-none data-focused:bg-surface-hover"
            >
              {tag.name}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </ComboBox>
  );
}
