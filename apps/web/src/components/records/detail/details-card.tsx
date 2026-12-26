"use client";

import type { FormatOptions } from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { type ReactNode, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { SubformTable } from "../subform/subform-table";
import "@/components/parts.css";
import { DetailFieldRow } from "./detail-field-row";

export type DetailFieldEntry = {
  field: FieldDefinition;
  value: FieldValue;
  auditTimestamp?: string | null;
  column: "left" | "right" | "full";
  callAction?: boolean;
  suffix?: string;
  valueSuffix?: string;
};

export type DetailSection = {
  id?: string;
  title: string;
  fields: readonly DetailFieldEntry[];
  /** Replaces the field rows, e.g. the read-only line-item table. */
  node?: ReactNode;
};

export interface DetailsCardProps {
  sections: readonly DetailSection[];
  ownerNames?: Readonly<Record<string, string>>;
  format: FormatOptions;
  defaultDetailsHidden?: boolean;
  onEdit?: (apiName: string) => void;
  /** Rail-hidden canvas uses a wider card and alternate pencil geometry. */
  railLayout?: "shown" | "hidden";
  /** Activities layout: label/value columns match the summary card. */
  activity?: boolean;
}

export function DetailsCard({
  sections,
  ownerNames,
  format,
  defaultDetailsHidden = false,
  onEdit,
  railLayout = "shown",
  activity = false,
}: DetailsCardProps) {
  const t = useUiTranslations();
  const [expanded, setExpanded] = useState(!defaultDetailsHidden);
  const toggleLabel = expanded ? t("records.chrome.hideDetails") : t("records.chrome.showDetails");

  return (
    <section
      className={`detail-card detail-details-card${railLayout === "hidden" ? " detail-details-card--rail-hidden" : ""}${activity ? " detail-details-card--activity" : ""}`}
      aria-label={t("recordUi.detail.detailsCard")}
      data-detail-rail={railLayout}
    >
      <button
        type="button"
        className="detail-details-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        {toggleLabel}
      </button>
      <hr className="detail-details-divider" data-detail-divider />
      {expanded ? (
        <div className="detail-details-sections" data-detail-sections>
          {/* A section whose fields are all closed to the reader has nothing to say. */}
          {sections
            .filter(({ fields, node }) => node || fields.length > 0)
            .map((section, index) => (
              <div
                key={section.id ?? index}
                className="detail-details-section-block"
                data-detail-section={section.title}
              >
                <h3 className="detail-section-title">{section.title}</h3>
                {section.node ?? (
                  <SectionFields
                    fields={section.fields}
                    ownerNames={ownerNames}
                    format={format}
                    onEdit={onEdit}
                  />
                )}
              </div>
            ))}
        </div>
      ) : null}
    </section>
  );
}

function SectionFields({
  fields,
  ownerNames,
  format,
  onEdit,
}: {
  fields: readonly DetailFieldEntry[];
  ownerNames?: Readonly<Record<string, string>>;
  format: FormatOptions;
  onEdit?: (apiName: string) => void;
}) {
  const adapter = useMetadataDisplayAdapter();
  const single = fields.filter((entry) => !entry.field.subform);
  const fullWidth = single.filter((entry) => entry.column === "full");
  const left = single.filter((entry) => entry.column === "left");
  const right = single.filter((entry) => entry.column === "right");
  const hasColumns = left.length > 0 || right.length > 0;

  return (
    <>
      {hasColumns ? (
        <div className="detail-two-column" data-detail-columns>
          <div className="detail-column" data-detail-column="left">
            {left.map((entry) => (
              <FieldEntry
                key={entry.field.apiName}
                entry={entry}
                ownerNames={ownerNames}
                format={format}
                onEdit={onEdit}
              />
            ))}
          </div>
          <div className="detail-column" data-detail-column="right">
            {right.map((entry) => (
              <FieldEntry
                key={entry.field.apiName}
                entry={entry}
                ownerNames={ownerNames}
                format={format}
                onEdit={onEdit}
              />
            ))}
          </div>
        </div>
      ) : null}
      {fullWidth.map((entry) => (
        <FieldEntry
          key={entry.field.apiName}
          entry={entry}
          ownerNames={ownerNames}
          format={format}
          onEdit={onEdit}
          layout={
            entry.field.apiName === "Description" ? "details-full-description" : "details-full"
          }
        />
      ))}
      {fields
        .filter((entry) => entry.field.subform)
        .map(({ field, value }) => {
          const title = adapter.getNamedLabel(field.label, field.custom);
          return (
            <div key={field.apiName} className="subform-detail" data-detail-field={field.apiName}>
              <h4 className="subform__title">{title}</h4>
              <SubformTable
                field={field}
                title={title}
                value={value}
                ownerNames={ownerNames}
                format={format}
              />
            </div>
          );
        })}
    </>
  );
}

function FieldEntry({
  entry,
  ownerNames,
  format,
  onEdit,
  layout = "details",
}: {
  entry: DetailFieldEntry;
  ownerNames?: Readonly<Record<string, string>>;
  format: FormatOptions;
  onEdit?: (apiName: string) => void;
  layout?: "details" | "details-full" | "details-full-description";
}) {
  return (
    <DetailFieldRow
      field={entry.field}
      value={entry.value}
      auditTimestamp={entry.auditTimestamp}
      callAction={entry.callAction}
      suffix={entry.suffix ?? entry.valueSuffix}
      ownerNames={ownerNames}
      format={format}
      layout={layout}
      onEdit={onEdit}
    />
  );
}
