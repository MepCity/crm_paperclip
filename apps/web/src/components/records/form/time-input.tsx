"use client";

import { useState } from "react";
import { TextField } from "@/components/ui/text-field";

/** A wall-clock time as `HH:mm`. Callers can track unfinished entries for form validation. */
export function TimeInput({
  id,
  label,
  value,
  onChange,
  disabled,
  onInvalid,
  errorMessage,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  onInvalid?: () => void;
  errorMessage?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextField
      id={id}
      label={label}
      inputMode="numeric"
      placeholder="09:00"
      value={draft ?? value}
      isDisabled={disabled}
      isInvalid={Boolean(errorMessage)}
      errorMessage={errorMessage}
      onChange={(next) => {
        setDraft(next);
        const match = /^(\d{1,2})[:.](\d{2})$/.exec(next.trim());
        if (match && Number(match[1]) < 24 && Number(match[2]) < 60)
          onChange(`${match[1]?.padStart(2, "0")}:${match[2]}`);
        else onInvalid?.();
      }}
      onBlur={() => {
        if (!errorMessage) setDraft(null);
      }}
    />
  );
}
