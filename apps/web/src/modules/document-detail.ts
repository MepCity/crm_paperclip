import type { FieldDefinition, ModuleMetadata, RecordData } from "@crm/core/records";
import type { BusinessCardField } from "@/components/records/detail/business-card";
import type { DetailFieldEntry, DetailSection } from "@/components/records/detail/details-card";
import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import { lineItemDetailSection } from "@/components/records/line-items";
import { english } from "@/i18n/catalogs";
import { isUnpaintedDetailField } from "@/lib/records/detail-hidden-fields";
import { formatAccountsAddress } from "./accounts/accounts-detail-sections";
import { buildAccountsRecordMoreMenuGroups } from "./accounts/accounts-record-more-options";
import type { ModuleScreenDefinition } from "./types";

const ADDRESS_SECTION = "Address Information";
const FULL_WIDTH = ["Terms and Conditions", "Description Information"];
/** The composite address rows: billing on the left and shipping on the right, as on the form. */
const ADDRESSES = {
  Billing_Address: { prefix: "Billing", column: "left" },
  Shipping_Address: { prefix: "Shipping", column: "right" },
} as const;

const isAddress = (name: string): name is keyof typeof ADDRESSES => Object.hasOwn(ADDRESSES, name);

function visible(field: FieldDefinition | undefined, record: RecordData): field is FieldDefinition {
  return field?.views.view === true && Object.hasOwn(record.fields, field.apiName);
}

/** The summary card of a quote or an invoice: the fields its metadata names, in that order. */
export function buildDocumentBusinessCardFields(
  module: ModuleMetadata,
  record: RecordData,
): BusinessCardField[] {
  return module.businessCardFields.flatMap((name) => {
    const field = module.fields.find((candidate) => candidate.apiName === name);
    return visible(field, record) ? [{ field, value: record.fields[name] ?? null }] : [];
  });
}

/**
 * Sections of a quote or an invoice, from the service layout. The line items are drawn by the
 * shared table and each address is one row; its parts are edited in the form.
 */
export function buildDocumentDetailSections(
  module: ModuleMetadata,
  record: RecordData,
): DetailSection[] {
  const byName = new Map(module.fields.map((field) => [field.apiName, field]));
  const readable: RecordData = {
    ...record,
    fields: Object.fromEntries(
      Object.entries(record.fields).filter(([name]) => byName.get(name)?.views.view),
    ),
  };
  return module.layout.map((section) => {
    const items = section.fields.find(
      (name) =>
        name.endsWith("ed_Items") &&
        !byName.get(name)?.subform &&
        byName.get(name)?.dataType === "subform",
    );
    if (items) return lineItemDetailSection(record, items, section.label);
    const fields: DetailFieldEntry[] = [];
    section.columns.forEach((column, index) => {
      for (const name of column) {
        const field = byName.get(name);
        if (!field?.views.view || (field.dataType === "subform" && !field.subform)) continue;
        if (section.label === ADDRESS_SECTION) {
          if (!isAddress(name)) continue;
          const { prefix, column: side } = ADDRESSES[name];
          const value = formatAccountsAddress(readable, prefix) || null;
          fields.push({ column: side, field, value });
          continue;
        }
        if (isUnpaintedDetailField(name) || !visible(field, record)) continue;
        const timestamp =
          name === "Created_By"
            ? record.fields.Created_Time
            : name === "Modified_By"
              ? record.fields.Modified_Time
              : undefined;
        fields.push({
          column:
            section.columnCount === 1 || FULL_WIDTH.includes(section.label)
              ? "full"
              : index === 0
                ? "left"
                : "right",
          field,
          value: record.fields[name] ?? null,
          auditTimestamp: typeof timestamp === "string" ? timestamp : undefined,
        });
      }
    });
    return { title: section.label, fields };
  });
}

/** An address is a composite of its parts, so it has no single value to edit in place. */
export const isDocumentAddressField = (field: FieldDefinition) => isAddress(field.apiName);

type MoreHandlers = Parameters<ModuleScreenDefinition["detail"]["moreOptions"]>[0];

/** The shared menu with Export to PDF and Send Email after Print Preview, as in the reference. */
export function buildDocumentMoreMenuGroups(
  handlers: MoreHandlers,
  recordNoun: string,
): RecordMenuGroup[] {
  const { exportToPdf, sendEmail } = english.records.actions;
  return buildAccountsRecordMoreMenuGroups(handlers, recordNoun).map((group) => ({
    ...group,
    items: group.items.flatMap((item) =>
      item.id === "print-preview"
        ? [
            item,
            { id: "export-pdf", label: exportToPdf, onAction: handlers.onExportPdf },
            // The record screen opens its compose window for this row.
            { id: "send-email", label: sendEmail },
          ]
        : [item],
    ),
  }));
}
