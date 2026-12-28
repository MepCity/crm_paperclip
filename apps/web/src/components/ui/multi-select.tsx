"use client";

import { searchKey } from "@crm/core/text";
import "@/components/parts.css";
import { useId, useMemo, useState } from "react";
import { Button, Header, ListBox, ListBoxItem, ListBoxSection } from "react-aria-components";
import { useUiTranslations } from "@/i18n/client-provider";
import { Icons } from "./icon";
import { Popover, PopoverTrigger } from "./popover";
import { Select, SelectItem } from "./select";
import { TextField } from "./text-field";

export interface MultiSelectOption {
  id: string;
  label: string;
  detail?: string;
  color?: string | null;
  currentUser?: boolean;
  /** Heading the option is listed under. */
  group?: string;
}
export interface MultiSelectProps {
  variant?: "choices" | "users";
  label: string;
  placeholder: string;
  options: readonly MultiSelectOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  statusMessage?: string;
  /** The rest is for a multiple choice that is a field of a record form. */
  id?: string;
  /** Draws the label above the control; otherwise it only names it. */
  showLabel?: boolean;
  disabled?: boolean;
  required?: boolean;
  errorMessage?: string;
}
/** A locally searchable multiple choice list; it never loads options. */
export function MultiSelect({
  variant = "choices",
  label,
  placeholder,
  options,
  value,
  onChange,
  statusMessage,
  id,
  showLabel,
  disabled,
  required,
  errorMessage,
}: MultiSelectProps) {
  const errorId = useId();
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const isOpen = open && !disabled;
  const indexed = useMemo(
    () =>
      isOpen
        ? options.map((option) => ({
            option,
            key: searchKey(`${option.label} ${option.detail ?? ""}`),
          }))
        : [],
    [isOpen, options],
  );
  const visible = useMemo(() => {
    const needle = searchKey(query);
    if (!needle) return indexed.map((entry) => entry.option);
    return indexed.filter((entry) => entry.key.includes(needle)).map((entry) => entry.option);
  }, [indexed, query]);
  const selectedLabel = useMemo(() => {
    if (!value.length) return "";
    const picked = new Set(value);
    return options
      .filter((option) => picked.has(option.id))
      .map((option) => option.label)
      .join(", ");
  }, [options, value]);
  const groups = useMemo(() => [...new Set(visible.map((option) => option.group))], [visible]);
  const grouped = groups.some(Boolean);
  const item = (option: MultiSelectOption) => (
    <ListBoxItem
      key={option.id}
      id={option.id}
      textValue={option.label}
      className="filter-choice-option"
    >
      {({ isSelected }) => (
        <>
          <span aria-hidden className="w-3 shrink-0">
            {isSelected && <Icons.check className="h-3 w-3" />}
          </span>
          {variant === "users" && (
            <span aria-hidden className="filter-user-avatar">
              {option.label.slice(0, 1)}
            </span>
          )}
          {option.color && (
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: option.color }}
            />
          )}
          <span>
            {option.label}
            {variant === "users" && (
              <span className="block text-xs text-text-muted">
                {option.currentUser ? t("common.signedInUser") : option.detail}
              </span>
            )}
          </span>
        </>
      )}
    </ListBoxItem>
  );
  const control = (
    <PopoverTrigger
      isOpen={isOpen}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <Button
        id={id}
        aria-label={selectedLabel && id ? `${label}: ${selectedLabel}` : label}
        aria-describedby={errorMessage ? errorId : undefined}
        isDisabled={disabled}
        onKeyDown={(event) => {
          if (required && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        render={(domProps) => (
          <button {...domProps} aria-invalid={errorMessage ? true : undefined} />
        )}
        data-required={required || undefined}
        data-empty={value.length === 0 || undefined}
        className="filter-multi-trigger"
      >
        <span data-part={value.length === 0 ? "empty-value" : undefined} className="truncate">
          {selectedLabel || placeholder}
        </span>
        <Icons.chevronDown aria-hidden className="h-3 w-3 shrink-0" />
      </Button>
      <Popover
        title={label}
        hideTitle
        className={`choice-scroll-panel ${variant === "users" ? "filter-user-popover" : "filter-choice-popover"}`}
        contentClassName="choice-scroll-content filter-choice-content"
      >
        {variant === "users" ? (
          <div className="filter-user-header">
            <Select
              label={t("work.ui.userType", { label })}
              hideLabel
              variant="filter"
              items={[{ id: "users", label: t("shell.users") }]}
              value="users"
              onChange={() => {}}
            >
              {(option) => (
                <SelectItem variant="filter" id={option.id}>
                  {option.label}
                </SelectItem>
              )}
            </Select>
            <div className="filter-user-search">
              <TextField
                label={t("common.searchIn", { label })}
                hideLabel
                value={query}
                onChange={setQuery}
              />
            </div>
          </div>
        ) : (
          <div className="filter-choice-search">
            <TextField
              label={t("common.searchIn", { label })}
              hideLabel
              value={query}
              onChange={setQuery}
            />
          </div>
        )}
        {statusMessage && (
          <p role="status" className="px-3 py-2 text-sm text-text-muted">
            {statusMessage}
          </p>
        )}
        <ListBox
          aria-label={label}
          {...(grouped ? {} : { items: visible })}
          selectionMode="multiple"
          selectionBehavior="toggle"
          escapeKeyBehavior="none"
          selectedKeys={value}
          onSelectionChange={(keys) => {
            // Keep selected options hidden by search; RAC receives the complete selection.
            onChange(keys === "all" ? options.map((option) => option.id) : [...keys].map(String));
          }}
          className={`choice-scroll-list filter-choice-list ${variant === "users" ? "filter-user-body" : ""}`}
        >
          {grouped
            ? groups.map((group) => (
                <ListBoxSection key={group ?? ""}>
                  <Header className="px-3 pt-2 pb-1 text-sm text-text-muted">{group}</Header>
                  {visible.filter((option) => option.group === group).map(item)}
                </ListBoxSection>
              ))
            : item}
        </ListBox>
      </Popover>
    </PopoverTrigger>
  );
  if (!showLabel && !errorMessage) return control;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {showLabel && (
        <span aria-hidden className="record-label text-md">
          {label}
        </span>
      )}
      {control}
      {errorMessage && (
        <p id={errorId} className="record-form-validation-error">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
