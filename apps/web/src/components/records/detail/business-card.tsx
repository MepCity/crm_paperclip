"use client";

import type { FormatOptions } from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import "@/components/parts.css";
import { useUiTranslations } from "@/i18n/client-provider";
import { DetailFieldRow } from "./detail-field-row";

export type BusinessCardField = {
  field: FieldDefinition;
  value: FieldValue;
  callAction?: boolean;
  suffix?: string;
  valueSuffix?: string;
};

export interface BusinessCardProps {
  fields: readonly BusinessCardField[];
  ownerNames?: Readonly<Record<string, string>>;
  format: FormatOptions;
}

export function BusinessCard({ fields, ownerNames, format }: BusinessCardProps) {
  const t = useUiTranslations();
  if (!fields.length) return null;
  return (
    <section
      className="detail-card detail-business-card"
      aria-label={t("recordUi.detail.businessCard")}
    >
      {fields.map(({ field, value, callAction, suffix, valueSuffix }) => (
        <DetailFieldRow
          key={field.apiName}
          field={field}
          value={value}
          callAction={callAction}
          suffix={suffix ?? valueSuffix}
          ownerNames={ownerNames}
          format={format}
          layout="business"
        />
      ))}
    </section>
  );
}
