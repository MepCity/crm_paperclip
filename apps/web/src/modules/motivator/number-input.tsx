"use client";

import { controlClass, Labeled } from "@/modules/automation-rules/controls";

/** An amount above zero; an empty box is `null`. */
export function Amount({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <Labeled label={label}>
      <input
        type="number"
        min={0}
        step="any"
        className={`${controlClass} w-40`}
        value={value ?? ""}
        onChange={(event) =>
          onChange(event.target.value === "" ? null : Number(event.target.value))
        }
      />
    </Labeled>
  );
}
