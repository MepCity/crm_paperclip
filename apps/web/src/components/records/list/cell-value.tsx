"use client";

import type { FormatOptions } from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { Icons } from "@/components/ui/icon";
import type { ModuleKey } from "@/components/ui/later-module";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useOptionalOrgSlug } from "@/lib/api/client/provider";
import { automationFieldText } from "@/lib/records/automation-text";
import { BooleanValue } from "../boolean-value";
import { formatFieldValue } from "../field-format";
import { linkedNames } from "../linked-names";
import { coloredOptions } from "../picklist-color";

export interface CellValueProps {
  laterModule?: ModuleKey;
  field: FieldDefinition;
  value: FieldValue;
  /**
   * Row address for the link column. Email stays a `mailto:` link unless this
   * column is itself the link column, in which case the row address wins.
   */
  href?: string;
  linkWebsite?: boolean;
  /**
   * User id → display name for `ownerlookup` cells. The component does not
   * resolve users; the caller supplies the map. An unknown id is shown as text.
   */
  ownerNames?: Readonly<Record<string, string>>;
  /** Locale and time zone for date and datetime cells. */
  format: FormatOptions;
  orgSlug?: string;
  /** ISO 4217 code for currency cells; plain number when omitted. */
  currencyCode?: string;
  /** Activities list cells: numeric `dd.mm.yyyy` dates. */
  numericDates?: boolean;
  /** Activities all-day rows: datetime cells show only the date. */
  dateOnly?: boolean;
  /** Meetings: a module pictogram precedes the Related To record. */
  relatedToPictogram?: boolean;
}

/**
 * Read-only cell text for the field types that appear as columns in the list
 * views: text, email, phone, picklist, ownerlookup, date, datetime and lookup.
 */
export function CellValue(props: CellValueProps) {
  const content = <CellContent {...props} />;
  // Meetings list (MEP-590 row 30): a pictogram of the related record's module precedes it.
  const { value } = props;
  if (props.relatedToPictogram && typeof value === "object" && value && "module" in value) {
    const Pictogram = value.module === "Accounts" ? Icons.building : Icons.folder;
    return (
      <span className="inline-flex items-center gap-1.5">
        <Pictogram
          aria-hidden
          data-part="related-pictogram"
          className="h-4 w-4 shrink-0 text-text-muted"
        />
        {content}
      </span>
    );
  }
  return content;
}

function CellContent({
  field,
  value,
  href,
  linkWebsite,
  ownerNames = {},
  format,
  orgSlug,
  laterModule,
  currencyCode,
  numericDates,
  dateOnly,
}: CellValueProps) {
  const t = useUiTranslations();
  const contextOrgSlug = useOptionalOrgSlug();
  const effectiveOrgSlug = orgSlug ?? contextOrgSlug ?? undefined;
  if (field.dataType === "boolean") return <BooleanValue label={field.label} value={value} />;
  const automation = automationFieldText(field, value, t, format);
  if (automation !== undefined) return automation;
  const colored = href ? undefined : coloredOptions(field, value);
  if (colored) return colored;
  const linked = linkedNames(field, value, format, effectiveOrgSlug);
  if (linked) return linked;
  // List cells retain the id fallback for references without a display name.
  if (
    field.dataType === "lookup" &&
    typeof value === "object" &&
    value &&
    "id" in value &&
    typeof value.id === "string" &&
    (typeof value.name !== "string" || !value.name.trim())
  ) {
    return value.id;
  }
  const rendered = formatFieldValue(field, value, ownerNames, format, {
    href: field.dataType === "lookup" ? undefined : href,
    linkWebsite,
    orgSlug: effectiveOrgSlug,
    currencyCode,
    numericDates,
    dateOnly,
  });
  if (rendered.kind === "empty") return null;
  if (rendered.kind === "link") {
    return (
      <Link
        href={rendered.link.href ?? "#"}
        variant="body"
        prefetch={false}
        laterModule={laterModule ?? rendered.link.laterModule}
        className={field.dataType === "email" ? "break-all" : "break-words"}
      >
        {rendered.link.text}
      </Link>
    );
  }
  if (rendered.kind === "audit") {
    return (
      <>
        {rendered.name}
        {rendered.timestamp ? (
          <>
            <br />
            {rendered.timestamp}
          </>
        ) : null}
      </>
    );
  }
  if (rendered.kind === "multiline") return rendered.text;
  return rendered.text;
}
