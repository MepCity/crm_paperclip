"use client";

import "@/components/parts.css";

import {
  CheckboxField as AriaCheckboxField,
  type CheckboxFieldProps as AriaCheckboxFieldProps,
  CheckboxButton,
  FieldError,
  Text,
} from "react-aria-components";
import { Icons } from "./icon";
import { laterModuleProps, type ModuleKey, useLaterModule } from "./later-module";

/** A checked box submits this value with `name`; an unchecked box submits nothing. */
const FORM_VALUE = "true";

const styles = {
  field: "flex flex-col gap-1",
  fieldWrap: "flex w-full min-w-0 flex-col gap-1",
  // `relative` contains the visually hidden input: unpositioned, it lands on <body> and
  // stretches the document past the viewport from inside any scroll container.
  button:
    "relative flex w-fit cursor-default items-center gap-2 rounded-sm outline-none " +
    "data-focus-visible:ring-2 data-focus-visible:ring-focus-ring " +
    "data-disabled:cursor-not-allowed data-disabled:opacity-50",
  buttonFirstLine:
    "relative flex w-full min-w-0 cursor-default items-start gap-(--size-checkbox-label-gap) rounded-sm outline-none " +
    "data-focus-visible:ring-2 data-focus-visible:ring-focus-ring " +
    "data-disabled:cursor-not-allowed data-disabled:opacity-50",
  box: "flex shrink-0 items-center justify-center rounded-sm",
  boxFirstLine: "mt-px",
  boxSize: {
    unselected: "h-(--size-checkbox) w-(--size-checkbox) border-(length:--size-checkbox-border)",
    selected: "h-4 w-4 border",
  },
  boxBorder: {
    unselected: "border-control-border",
    selected: "border-primary",
    invalid: "border-danger",
  },
  boxChecked: "bg-primary",
  boxUnchecked: "bg-surface",
  check: "crm-checkbox-tick h-3 w-3 text-primary-text forced-colors:text-[CanvasText]",
  label: "text-sm text-text",
  labelFirstLine: "min-w-0 text-md font-normal leading-(--size-checkbox-label-line) text-text",
  description: "text-sm text-text-muted",
  error: "text-sm text-danger",
} as const;

type BoxBorder = keyof typeof styles.boxBorder;

function boxBorder(isSelected: boolean, isInvalid: boolean): BoxBorder {
  if (isInvalid) return "invalid";
  return isSelected ? "selected" : "unselected";
}

export interface CheckboxProps extends Omit<AriaCheckboxFieldProps, "children" | "value"> {
  label: string;
  laterModule?: ModuleKey;
  /** Keeps the accessible name and removes the label from the visual layout. */
  hideLabel?: boolean;
  description?: string;
  errorMessage?: string;
  /** `first-line` keeps the box on the first wrapped line. The default stays centered. */
  align?: "center" | "first-line";
  variant?: "default" | "filter";
  /** Extra classes on the visible label span, used to cap the filter row's wrap width. */
  labelClassName?: string;
}

export function Checkbox({
  label,
  hideLabel = false,
  description,
  errorMessage,
  align = "center",
  variant = "default",
  labelClassName,
  laterModule,
  inputRef,
  onChange,
  ...props
}: CheckboxProps) {
  const laterInputRef = useLaterModule(laterModule, inputRef);
  const laterLabelRef = useLaterModule<HTMLLabelElement>(laterModule);
  const wraps = align === "first-line";
  return (
    <AriaCheckboxField
      {...props}
      {...laterModuleProps(laterModule)}
      inputRef={laterInputRef}
      isReadOnly={laterModule ? true : props.isReadOnly}
      onChange={laterModule ? undefined : onChange}
      value={FORM_VALUE}
      className={wraps ? styles.fieldWrap : styles.field}
    >
      <CheckboxButton
        ref={laterLabelRef}
        {...laterModuleProps(laterModule)}
        className={wraps ? styles.buttonFirstLine : styles.button}
      >
        {({ isSelected, isIndeterminate, isInvalid }) => (
          <>
            <span
              aria-hidden="true"
              className={`${styles.box} ${wraps ? styles.boxFirstLine : ""} ${styles.boxSize[(isSelected || isIndeterminate) && variant !== "filter" ? "selected" : "unselected"]} ${styles.boxBorder[boxBorder(isSelected || isIndeterminate, isInvalid)]} ${
                isSelected || isIndeterminate ? styles.boxChecked : styles.boxUnchecked
              }`}
            >
              {isIndeterminate ? (
                <Icons.minus className={styles.check} data-checked />
              ) : (
                <Icons.check className={styles.check} data-checked={isSelected || undefined} />
              )}
            </span>
            <span
              className={`${hideLabel ? "sr-only" : wraps ? styles.labelFirstLine : styles.label} ${labelClassName ?? ""}`}
            >
              {label}
            </span>
          </>
        )}
      </CheckboxButton>
      {description && (
        <Text slot="description" className={styles.description}>
          {description}
        </Text>
      )}
      <FieldError className={styles.error}>{errorMessage}</FieldError>
    </AriaCheckboxField>
  );
}
