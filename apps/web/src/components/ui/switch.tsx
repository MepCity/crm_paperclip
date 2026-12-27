"use client";

import "@/components/parts.css";

import type { ComponentProps } from "react";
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
    "relative flex h-[var(--size-switch-height,1rem)] w-[var(--size-switch-width,2rem)] shrink-0 items-center rounded-(--radius-switch-track) border px-0.5",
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

function SwitchTrack({ selected, invalid = false }: { selected: boolean; invalid?: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-switch-track
      data-invalid={invalid || undefined}
      data-selected={selected || undefined}
      className={`${styles.track} ${styles.trackBorder[trackBorder(selected, invalid)]} ${styles.trackFill[selected ? "on" : "off"]}`}
    >
      <span className="h-3 w-3 shrink-0" />
      <span className="crm-switch-slider">
        <span
          className={`h-3 w-3 shrink-0 rounded-full shadow-sm ${styles.knob[selected ? "on" : "off"]}`}
        />
      </span>
    </span>
  );
}

/** A controlled switch that performs an action outside of a form. */
export function StatusSwitch({
  isSelected,
  ...props
}: Omit<ComponentProps<"button">, "type" | "role" | "children"> & { isSelected: boolean }) {
  return (
    <button
      {...props}
      type="button"
      role="switch"
      aria-checked={isSelected}
      className="inline-flex rounded-full focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-60"
    >
      <SwitchTrack selected={isSelected} />
    </button>
  );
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
            <SwitchTrack selected={isSelected} invalid={isInvalid} />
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
