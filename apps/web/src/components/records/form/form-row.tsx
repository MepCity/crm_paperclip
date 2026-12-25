"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiTranslations } from "@/i18n/client-provider";
import "@/components/parts.css";

export type FormRowColumn = "left" | "right" | "full";

export interface FormRowProps {
  label: ReactNode;
  /** Interactive label-side selector, supplied by activity lookup composition. */
  labelControl?: ReactNode;
  required?: boolean;
  /** The help text an administrator wrote for the field. */
  hint?: string;
  controlId: string;
  column: FormRowColumn;
  children: ReactNode;
}

export function FieldHint({ text }: { text: string }) {
  const t = useUiTranslations();
  return (
    <TooltipTrigger>
      <Button variant="ghost" className="record-form-row__hint" aria-label={t("records.form.help")}>
        <Icons.recordInfo aria-hidden className="size-3" />
      </Button>
      <Tooltip className="max-w-xs">{text}</Tooltip>
    </TooltipTrigger>
  );
}

export function FormRow({
  label,
  labelControl,
  required,
  hint,
  controlId,
  column,
  children,
}: FormRowProps) {
  const rowClass =
    column === "full"
      ? "record-form-row record-form-row--full"
      : `record-form-row record-form-row--${column}`;
  return (
    <div
      className={rowClass}
      data-record-form-row
      data-record-form-row-column={column}
      data-required={required || undefined}
    >
      {labelControl ? (
        <div className="record-form-row__label">{labelControl}</div>
      ) : hint ? (
        <div className="record-form-row__label">
          <label htmlFor={controlId}>{label}</label>
          <FieldHint text={hint} />
        </div>
      ) : (
        <label className="record-form-row__label" htmlFor={controlId}>
          {label}
        </label>
      )}
      <div className="record-form-row__control" data-record-form-control-slot>
        {children}
      </div>
    </div>
  );
}
