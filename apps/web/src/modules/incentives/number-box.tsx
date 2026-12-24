"use client";

import { DecimalInput } from "@/components/ui/decimal-field";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";

/**
 * A figure of a plan in the organization's notation; an empty box is `null`. Text that is not a
 * number stays with its error and is `NaN`, which no plan accepts.
 */
export function NumberBox({
  label,
  value,
  onChange,
  hideLabel,
  whole,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  hideLabel?: boolean;
  whole?: boolean;
}) {
  const input = (
    <DecimalInput
      label={label}
      aria-label={label}
      className={`${controlClass} w-40`}
      maximumFractionDigits={whole ? 0 : 6}
      minValue={0}
      value={value}
      onChange={(next) => onChange(typeof next === "string" ? Number.NaN : next)}
    />
  );
  return hideLabel ? input : <Labeled label={label}>{input}</Labeled>;
}
