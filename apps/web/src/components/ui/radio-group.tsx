"use client";

import {
  RadioGroup as AriaRadioGroup,
  type RadioGroupProps as AriaRadioGroupProps,
  FieldError,
  Label,
  RadioButton,
  RadioField,
  Text,
} from "react-aria-components";

const styles = {
  field: "flex flex-col gap-1",
  label: "text-md font-normal text-text",
  options: {
    vertical: "flex flex-col gap-2",
    horizontal: "flex flex-row flex-wrap gap-4",
  },
  // Contains the visually hidden input; see checkbox.tsx.
  option:
    "relative flex w-fit cursor-default items-center gap-2 rounded-full outline-none " +
    "data-focus-visible:ring-2 data-focus-visible:ring-focus-ring " +
    "data-disabled:cursor-not-allowed data-disabled:opacity-50",
  circle: "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border bg-surface",
  circleBorder: {
    unselected: "border-choice-border",
    selected: "border-primary",
    invalid: "border-danger",
  },
  buttons: "flex w-fit flex-row flex-wrap overflow-hidden rounded-md border border-border",
  button:
    "relative flex cursor-default items-center border-e border-border px-3 py-1 text-sm outline-none " +
    "last:border-e-0 data-focus-visible:ring-2 data-focus-visible:ring-inset " +
    "data-focus-visible:ring-focus-ring data-selected:bg-primary data-selected:text-primary-text " +
    "data-disabled:cursor-not-allowed data-disabled:opacity-50",
  dot: "h-2 w-2 rounded-full bg-primary",
  optionLabel: "text-sm text-text",
  description: "text-sm text-text-muted",
  error: "text-sm text-danger",
} as const;

type CircleBorder = keyof typeof styles.circleBorder;

function circleBorder(isSelected: boolean, isInvalid: boolean): CircleBorder {
  if (isInvalid) return "invalid";
  return isSelected ? "selected" : "unselected";
}

export interface RadioOption {
  value: string;
  label: string;
  /** A sentence under the label; only with the `radio` look. */
  description?: string;
  isDisabled?: boolean;
  /** CSS colour of the dot before the option. */
  color?: string;
}

export interface RadioGroupProps extends Omit<AriaRadioGroupProps, "children"> {
  label: string;
  description?: string;
  errorMessage?: string;
  options: RadioOption[];
  /** Keeps the accessible name and removes the label from the visual layout. */
  hideLabel?: boolean;
  /** `buttons` draws the options as one row of joined buttons. */
  appearance?: "radio" | "buttons";
}

export function RadioGroup({
  label,
  description,
  errorMessage,
  options,
  hideLabel = false,
  appearance = "radio",
  ...props
}: RadioGroupProps) {
  return (
    <AriaRadioGroup {...props} className={styles.field}>
      {({ orientation }) => (
        <>
          <Label className={hideLabel ? "sr-only" : styles.label}>{label}</Label>
          <div className={appearance === "buttons" ? styles.buttons : styles.options[orientation]}>
            {options.map((option) => (
              <RadioField key={option.value} value={option.value} isDisabled={option.isDisabled}>
                <RadioButton className={appearance === "buttons" ? styles.button : styles.option}>
                  {({ isSelected, isInvalid }) => (
                    <>
                      {appearance === "radio" && (
                        <span
                          aria-hidden="true"
                          className={`${styles.circle} ${
                            styles.circleBorder[circleBorder(isSelected, isInvalid)]
                          }`}
                        >
                          {isSelected && <span className={styles.dot} />}
                        </span>
                      )}
                      {option.color && (
                        <span
                          aria-hidden="true"
                          className="me-1.5 size-2 rounded-full"
                          style={{ backgroundColor: option.color }}
                        />
                      )}
                      <span className={appearance === "radio" ? styles.optionLabel : undefined}>
                        {option.label}
                      </span>
                    </>
                  )}
                </RadioButton>
                {option.description && appearance === "radio" && (
                  <Text slot="description" className="block ps-6 text-sm text-text-muted">
                    {option.description}
                  </Text>
                )}
              </RadioField>
            ))}
          </div>
          {description && (
            <Text slot="description" className={styles.description}>
              {description}
            </Text>
          )}
          <FieldError className={styles.error}>{errorMessage}</FieldError>
        </>
      )}
    </AriaRadioGroup>
  );
}
