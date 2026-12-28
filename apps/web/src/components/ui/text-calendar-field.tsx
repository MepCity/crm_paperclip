"use client";

import "@/components/parts.css";
import { parseDate } from "@internationalized/date";
import { useEffect, useId, useRef, useState } from "react";
import { FieldError, Input, Label, Popover, TextField } from "react-aria-components";
import { useUiTranslations } from "@/i18n/client-provider";
import { useDateMask } from "@/lib/records/use-date-mask";
import { DateCalendar, dateCalendarDialogClass, dateCalendarPopoverClass } from "./date-picker";
import type { TextFieldProps } from "./text-field";

/** The calendar supplements the existing editable date text and never normalizes invalid input. */
export function TextCalendarField({
  label,
  hideLabel,
  value,
  onChange,
  errorMessage,
  placeholder,
  ...props
}: TextFieldProps) {
  const t = useUiTranslations();
  const mask = useDateMask();
  const input = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const calendarId = useId();
  const popover = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  // A non-modal calendar leaves the input editable. React Aria's non-modal popover only
  // dismisses on blur from inside the popup, so also dismiss interactions outside the pair.
  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !input.current?.contains(event.target) &&
        !popover.current?.contains(event.target)
      )
        setOpen(false);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [open]);
  let selected = null;
  try {
    const shape = mask.toModel(value ?? "");
    if (shape) {
      const date = parseDate(shape);
      if (mask.toDisplay(date.toString()) === value) selected = date;
    }
  } catch {
    /* Invalid and partial entries remain editable and are validated by the form. */
  }
  function closeCalendar() {
    setOpen(false);
    input.current?.focus();
  }

  return (
    <TextField {...props} value={value} onChange={onChange} className="flex flex-col gap-1">
      <Label className={hideLabel ? "sr-only" : "record-label text-md"}>{label}</Label>
      <div
        ref={frame}
        className="record-control record-input-frame"
        data-required={props.isRequired || undefined}
        data-invalid={props.isInvalid || undefined}
      >
        <Input
          ref={input}
          placeholder={placeholder}
          className="record-control"
          aria-haspopup="dialog"
          aria-details={open ? calendarId : undefined}
          onBlur={(event) => {
            if (
              event.relatedTarget instanceof Node &&
              !popover.current?.contains(event.relatedTarget)
            ) {
              setOpen(false);
            }
          }}
          onClick={() => {
            if (!props.isDisabled && !props.isReadOnly) {
              setKeyboardOpen(false);
              setOpen(true);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
            }
            if (
              event.altKey &&
              event.key === "ArrowDown" &&
              !props.isDisabled &&
              !props.isReadOnly
            ) {
              event.preventDefault();
              setKeyboardOpen(true);
              setOpen(true);
            }
          }}
        />
      </div>
      <FieldError className="record-form-validation-error">{errorMessage}</FieldError>
      <Popover
        ref={popover}
        isNonModal
        triggerRef={frame}
        isOpen={open}
        onOpenChange={setOpen}
        placement="bottom start"
        className={dateCalendarPopoverClass}
      >
        <section
          id={calendarId}
          role="dialog"
          aria-label={t("common.calendarOf", { label })}
          className={dateCalendarDialogClass}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              closeCalendar();
            }
          }}
        >
          <DateCalendar
            autoFocus={keyboardOpen}
            aria-label={label}
            value={selected}
            onChange={(day) => {
              onChange?.(mask.toDisplay(day.toString()));
              closeCalendar();
            }}
          />
        </section>
      </Popover>
    </TextField>
  );
}
