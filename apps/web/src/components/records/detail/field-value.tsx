"use client";

import type { FormatOptions } from "@crm/core/format";
import {
  type FieldDefinition,
  type FieldValue,
  isCommentList,
  isFileField,
} from "@crm/core/records";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useOptionalOrgSlug } from "@/lib/api/client/provider";
import { automationFieldText } from "@/lib/records/automation-text";
import { BooleanValue } from "../boolean-value";
import { EMPTY_FIELD_DISPLAY, formatFieldValue, isFieldValueEmpty } from "../field-format";
import { FileList } from "../files/file-list";
import { linkedNames } from "../linked-names";
import { ColoredOption, coloredOptions } from "../picklist-color";
import { useDayOnly } from "./all-day-context";
import { CommentList } from "./comment-list";
import { useNumericDates } from "./numeric-dates-context";

export interface FieldValueViewProps {
  field: FieldDefinition;
  value: FieldValue;
  ownerNames?: Readonly<Record<string, string>>;
  format: FormatOptions;
  /** ISO timestamp paired with `Created_By` / `Modified_By`. */
  auditTimestamp?: string | null;
  orgSlug?: string;
  emptyDisplay?: string;
}

export function FieldValueView({
  field,
  value,
  ownerNames = {},
  format,
  auditTimestamp,
  orgSlug,
  emptyDisplay = EMPTY_FIELD_DISPLAY,
}: FieldValueViewProps) {
  const t = useUiTranslations();
  const contextOrgSlug = useOptionalOrgSlug();
  const numericDates = useNumericDates();
  const dateOnly = useDayOnly(field);
  const effectiveOrgSlug = orgSlug ?? contextOrgSlug ?? undefined;

  // The captured detail page paints a dash for an unticked checkbox field, not an empty box.
  if (field.dataType === "boolean" && value === true) {
    return (
      <span className="detail-field-value">
        <BooleanValue label={field.label} value={value} />
      </span>
    );
  }

  const automation = automationFieldText(field, value, t, format);
  if (automation !== undefined)
    return <span className="detail-field-value">{automation ?? emptyDisplay}</span>;

  if (!emptyDisplay && isFieldValueEmpty(field, value)) return null;

  if (field.radio?.show === "all" && field.picklist)
    return (
      <span className="detail-field-value inline-flex flex-wrap gap-x-3">
        {field.picklist.map((option) => {
          const chosen = option.storedValue === value;
          return (
            <span
              key={option.storedValue}
              data-radio-chosen={chosen || undefined}
              className={`inline-flex items-center gap-1 ${chosen ? "" : "text-text-muted"}`}
            >
              <span role="img" aria-label={t(`recordUi.detail.${chosen ? "chosen" : "notChosen"}`)}>
                {chosen ? "◉" : "○"}
              </span>
              {option.color && chosen ? (
                <ColoredOption color={option.color}>{option.displayValue}</ColoredOption>
              ) : (
                option.displayValue
              )}
            </span>
          );
        })}
      </span>
    );

  if (field.dataType === "boolean" || isFieldValueEmpty(field, value)) {
    return <span className="detail-field-value">{emptyDisplay}</span>;
  }

  if (isFileField(field))
    return <FileList value={value} pictures={field.dataType === "imageupload"} />;

  if (isCommentList(field))
    return <CommentList value={value} ownerNames={ownerNames} format={format} />;

  const colored = coloredOptions(field, value);
  if (colored) return <span className="detail-field-value">{colored}</span>;

  const linked = linkedNames(field, value, format, effectiveOrgSlug);
  if (linked) return <span className="detail-field-value">{linked}</span>;

  const rendered = formatFieldValue(field, value, ownerNames, format, {
    auditTimestamp,
    multiline: field.dataType === "textarea",
    linkWebsite: true,
    orgSlug: effectiveOrgSlug,
    numericDates,
    dateOnly,
  });

  if (rendered.kind === "empty") {
    return <span className="detail-field-value">{emptyDisplay}</span>;
  }

  if (rendered.kind === "audit") {
    return (
      <span className="detail-field-value">
        <span>{rendered.name}</span>
        {rendered.timestamp ? (
          <span className="detail-audit-timestamp">{rendered.timestamp}</span>
        ) : null}
      </span>
    );
  }

  if (rendered.kind === "link") {
    return (
      <Link
        href={rendered.link.href ?? "#"}
        variant="body"
        prefetch={false}
        laterModule={rendered.link.laterModule}
        className="detail-field-value detail-field-value-link"
      >
        {rendered.link.text}
      </Link>
    );
  }

  if (rendered.kind === "multiline") {
    return <span className="detail-field-value detail-multiline">{rendered.text}</span>;
  }

  return <span className="detail-field-value">{rendered.text}</span>;
}
