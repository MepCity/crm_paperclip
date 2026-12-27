"use client";

import { searchKey } from "@crm/core/text";
import "@/components/parts.css";
import type { ReactNode } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Button,
  Dialog,
  DialogTrigger,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  TextField,
} from "react-aria-components";
import { useUiTranslations } from "@/i18n/client-provider";

import { Icons } from "./icon";

export interface RecordChoiceOption {
  value: string | null;
  label: string;
  secondaryLabel?: string;
  /** CSS colour of the dot before the option. */
  color?: string;
}

function ChoiceDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="mr-1.5 inline-block size-2 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

export interface RecordChoiceProps {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  options: readonly RecordChoiceOption[];
  searchable?: boolean;
  owner?: boolean;
  prefix?: boolean;
  searchLabel?: string;
  disabled?: boolean;
  required?: boolean;
  errorMessage?: string;
  hideLabel?: boolean;
  mutedEmpty?: boolean;
  defaultOpen?: boolean;
  id?: string;
  endAction?: ReactNode;
  inline?: boolean;
}

/** Pure option UI; supplies no inventories and performs no data loading. */
export function RecordChoice({
  label,
  value,
  onChange,
  options,
  searchable = false,
  owner = false,
  prefix = false,
  searchLabel: givenSearchLabel,
  disabled,
  required,
  errorMessage,
  hideLabel,
  mutedEmpty,
  defaultOpen = false,
  id: controlId,
  endAction,
  inline = false,
}: RecordChoiceProps) {
  const t = useUiTranslations();
  const searchLabel =
    givenSearchLabel ?? t(owner ? "work.selectUser.search" : "common.actions.search");
  const generatedId = useId();
  const id = controlId ?? generatedId;
  const [open, setOpen] = useState(defaultOpen && !disabled);
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const suppressScrollCloseRef = useRef(false);

  useEffect(() => {
    if (!open || !inline) return;
    const markScrollClose = () => {
      suppressScrollCloseRef.current = true;
    };
    window.addEventListener("scroll", markScrollClose, true);
    return () => window.removeEventListener("scroll", markScrollClose, true);
  }, [open, inline]);
  const selected = options.find((option) => option.value === value);
  const isOpen = open && !disabled;
  const indexed = useMemo(
    () =>
      isOpen
        ? options.map((option, index) => ({
            ...option,
            id: String(index),
            labelKey: searchKey(option.label),
            secondaryKey: owner ? searchKey(option.secondaryLabel ?? "") : "",
          }))
        : [],
    [isOpen, options, owner],
  );
  const selectedId = useMemo(
    () => indexed.find((option) => option.value === value)?.id,
    [indexed, value],
  );
  const filtered = useMemo(() => {
    const needle = searchKey(query);
    if (!needle) return indexed;
    return indexed.filter(
      (option) =>
        option.value === null ||
        option.labelKey.includes(needle) ||
        (owner && option.secondaryKey.includes(needle)),
    );
  }, [indexed, owner, query]);
  const labelId = `${id}-label`;
  const errorId = `${id}-error`;
  const valueId = `${id}-value`;
  const triggerClass = prefix
    ? "record-choice-trigger"
    : endAction
      ? "record-choice-trigger"
      : "record-control record-choice-trigger";
  const shellClass = endAction
    ? "record-control record-choice-shell record-choice-shell--owner"
    : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span id={labelId} className={hideLabel ? "sr-only" : "record-label"}>
        {label}
      </span>
      <DialogTrigger
        isOpen={open && !disabled}
        onOpenChange={(next) => {
          // Non-modal focus can scroll an ancestor, which requests overlay closure.
          // Keep the list open while its option still holds focus.
          if (inline && !next && listRef.current?.contains(document.activeElement)) {
            if (suppressScrollCloseRef.current) {
              suppressScrollCloseRef.current = false;
              return;
            }
          }
          setOpen(next);
          setQuery("");
        }}
      >
        {shellClass ? (
          <div
            className={shellClass}
            data-required={required || undefined}
            data-inline-empty={(inline && value === null) || undefined}
            data-invalid={Boolean(errorMessage) || undefined}
          >
            <Button
              id={id}
              aria-labelledby={labelId}
              aria-describedby={`${valueId}${errorMessage ? ` ${errorId}` : ""}`}
              render={(domProps) => (
                <button {...domProps} aria-invalid={errorMessage ? true : undefined} />
              )}
              isDisabled={disabled}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  setOpen(true);
                  setQuery("");
                }
              }}
              className={triggerClass}
            >
              <span
                id={valueId}
                className={`truncate ${mutedEmpty && value === null ? "record-prefix-empty" : ""}`}
                {...((mutedEmpty || inline) && value === null
                  ? { "data-part": "empty-value" }
                  : {})}
              >
                {inline && value === null
                  ? t("common.none")
                  : (selected?.label ?? value ?? t("records.form.multiselectNone"))}
              </span>
              <Icons.recordFormCaret
                className="record-form-caret"
                data-open={open ? "" : undefined}
                aria-hidden
              />
            </Button>
            {endAction}
          </div>
        ) : (
          <Button
            id={prefix ? undefined : id}
            aria-labelledby={labelId}
            aria-describedby={`${valueId}${errorMessage ? ` ${errorId}` : ""}`}
            render={(domProps) => (
              <button {...domProps} aria-invalid={errorMessage ? true : undefined} />
            )}
            data-inline-empty={(inline && value === null) || undefined}
            data-invalid={Boolean(errorMessage) || undefined}
            data-required={required || undefined}
            data-empty={value === null || undefined}
            isDisabled={disabled}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setOpen(true);
                setQuery("");
              }
            }}
            className={triggerClass}
          >
            <span
              id={valueId}
              className={`truncate ${mutedEmpty && value === null ? "record-prefix-empty" : ""}`}
              {...((mutedEmpty || inline) && value === null ? { "data-part": "empty-value" } : {})}
            >
              {selected?.color && <ChoiceDot color={selected.color} />}
              {inline && value === null
                ? t("common.none")
                : (selected?.label ?? value ?? t("records.form.multiselectNone"))}
            </span>
            <Icons.recordFormCaret
              className="record-form-caret"
              data-open={open ? "" : undefined}
              aria-hidden
            />
          </Button>
        )}
        <Popover
          isNonModal={inline}
          offset={inline ? -1 : 0}
          placement="bottom start"
          className={`record-choice-panel ${inline ? "record-inline-choice-panel" : ""} ${owner ? "record-owner-panel" : searchable ? "record-search-panel" : ""}`}
        >
          <Dialog aria-label={t("common.optionsOf", { label })} className="record-search-dialog">
            {searchable && (
              <TextField className="record-panel-search" value={query} onChange={setQuery}>
                <Label className="sr-only">{searchLabel}</Label>
                <Icons.recordPanelSearch aria-hidden className="record-panel-search-icon" />
                <Input
                  autoFocus
                  placeholder={owner ? searchLabel : ""}
                  className="record-control"
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      listRef.current?.focus();
                    }
                  }}
                />
              </TextField>
            )}
            <ListBox
              ref={listRef}
              aria-label={t("common.choices", { label })}
              items={filtered}
              selectionMode="single"
              escapeKeyBehavior="none"
              selectedKeys={selectedId === undefined ? [] : [selectedId]}
              onSelectionChange={(keys) => {
                const key = keys === "all" ? selectedId : ([...keys][0] ?? selectedId);
                const option = key === undefined ? undefined : indexed[Number(key)];
                if (option) {
                  onChange(option.value);
                  setOpen(false);
                  setQuery("");
                }
              }}
              className="record-choice-list"
              autoFocus={!searchable}
            >
              {(option) => (
                <ListBoxItem
                  id={option.id}
                  textValue={option.label}
                  className={`record-choice-row ${owner ? "record-owner-row" : ""}`}
                >
                  {({ isSelected }) => (
                    <>
                      {inline && (
                        <span className="record-inline-choice-check" aria-hidden>
                          {isSelected && <Icons.inlineCheck />}
                        </span>
                      )}
                      {!inline && isSelected && (
                        <Icons.recordPanelCheck aria-hidden className="record-choice-check" />
                      )}
                      {owner && (
                        <span aria-hidden className="record-owner-avatar">
                          <Icons.avatarPerson className="record-owner-avatar-icon" />
                        </span>
                      )}
                      <span className="record-choice-text">
                        <span className={owner ? "record-owner-name block truncate" : ""}>
                          {option.color && <ChoiceDot color={option.color} />}
                          {option.label}
                        </span>
                        {owner && option.secondaryLabel && (
                          <span className="record-owner-email block truncate font-normal">
                            {option.secondaryLabel}
                          </span>
                        )}
                      </span>
                    </>
                  )}
                </ListBoxItem>
              )}
            </ListBox>
          </Dialog>
        </Popover>
      </DialogTrigger>
      {errorMessage && (
        <span id={errorId} className="record-form-validation-error">
          {errorMessage}
        </span>
      )}
    </div>
  );
}
