"use client";

import "@/components/parts.css";

import {
  SwitchField as AriaSwitchField,
  type SwitchFieldProps as AriaSwitchFieldProps,
  FieldError,
  SwitchButton,
  Text,
} from "react-aria-components";

/** An "on" switch submits this value with `name`; an "off" switch submits nothing. */
const FORM_VALUE = "true";

const styles = {
  field: "flex flex-col gap-1",
  // Contains the visually hidden input; see checkbox.tsx.
  button:
    "relative flex w-fit cursor-default items-center gap-2 rounded-full outline-none " +
    "data-focus-visible:ring-2 data-focus-visible:ring-focus-ring " +
    "data-disabled:cursor-not-allowed data-disabled:opacity-50",
  track:
    "relative flex h-(--size-switch-height) w-(--size-switch-width) shrink-0 items-center rounded-(--radius-switch-track) border px-0.5",
  trackBorder: {
    off: "border-choice-border",
    on: "border-primary",
    invalid: "border-danger",
  },
  trackFill: {
    off: "bg-surface-pressed",
    on: "bg-primary",
  },
  knob: { off: "bg-switch-knob-off", on: "bg-surface" },
  label: "text-sm text-text",
  description: "text-sm text-text-muted",
  error: "text-sm text-danger",
} as const;

type TrackBorder = keyof typeof styles.trackBorder;

function trackBorder(isSelected: boolean, isInvalid: boolean): TrackBorder {
  if (isInvalid) return "invalid";
  return isSelected ? "on" : "off";
}

export interface SwitchProps extends Omit<AriaSwitchFieldProps, "children" | "value"> {
  label: string;
  hideLabel?: boolean;
  variant?: "activity";
  description?: string;
  errorMessage?: string;
}

export function Switch({
  label,
  hideLabel,
  variant,
  description,
  errorMessage,
  ...props
}: SwitchProps) {
  return (
    <AriaSwitchField
      {...props}
      value={FORM_VALUE}
      className={styles.field}
      data-switch-variant={variant}
    >
      <SwitchButton className={styles.button}>
        {({ isSelected, isInvalid }) => (
          <>
            <span
              aria-hidden="true"
              data-switch-track
              data-selected={isSelected || undefined}
              className={`${styles.track} ${styles.trackBorder[trackBorder(isSelected, isInvalid)]} ${
                styles.trackFill[isSelected ? "on" : "off"]
              }`}
            >
              <span className="h-3 w-3 shrink-0" />
              <span className="crm-switch-slider">
                <span
                  className={`h-3 w-3 shrink-0 rounded-full shadow-sm ${styles.knob[isSelected ? "on" : "off"]}`}
                />
              </span>
            </span>
            <span className={hideLabel ? "sr-only" : styles.label}>{label}</span>
          </>
        )}
      </SwitchButton>
      {description && (
        <Text slot="description" className={styles.description}>
          {description}
        </Text>
      )}
      <FieldError className={styles.error}>{errorMessage}</FieldError>
    </AriaSwitchField>
  );
}
