"use client";

import { NotFoundError } from "@crm/core/errors";
import type { RecordId } from "@crm/core/records";
import { AllDayProvider } from "@/components/records/detail/all-day-context";
import { FieldValueView, type FieldValueViewProps } from "@/components/records/detail/field-value";
import { RecordFilesProvider } from "@/components/records/files/record-files-context";
import { SubformTable } from "@/components/records/subform/subform-table";
import { RecordNotFoundMessage } from "@/components/shell/not-found-message";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModule, useRecord, useUserNames, useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import type { ModuleScreenDefinition } from "@/modules/types";
import { InventoryRecordPrint, isPrintedDocument } from "./inventory-record-print";
import { PrintToolbar } from "./print-toolbar";
import "./print-page.css";

function PrintedValue(props: FieldValueViewProps) {
  return props.field.subform ? (
    <SubformTable {...props} title={props.field.label} />
  ) : (
    <FieldValueView {...props} />
  );
}

/** Interim rule: sections in the detail-screen order, label–value in two columns. */
export function RecordPrintScreen({
  orgSlug,
  orgName,
  recordId,
  definition,
}: {
  orgSlug: string;
  orgName: string;
  recordId: RecordId;
  definition: ModuleScreenDefinition;
}) {
  const orgFormat = useFormat();
  const metadata = useMetadataDisplayAdapter();
  const moduleQuery = useModule(definition.apiName);
  const recordQuery = useRecord(definition.apiName, recordId);
  const usersQuery = useUsers();
  const ownerNames = useUserNames();

  if (recordQuery.isError) {
    if (recordQuery.error instanceof NotFoundError) {
      return (
        <div className="print-page">
          <RecordNotFoundMessage error={recordQuery.error} />
        </div>
      );
    }
    throw recordQuery.error;
  }
  if (moduleQuery.isError) throw moduleQuery.error;
  if (usersQuery.isError) throw usersQuery.error;
  const module = moduleQuery.data;
  const record = recordQuery.data;
  if (!module || !record || usersQuery.data === undefined) {
    return <div className="print-page" aria-hidden="true" />;
  }

  if (isPrintedDocument(definition.apiName)) {
    return (
      <InventoryRecordPrint
        orgSlug={orgSlug}
        orgName={orgName}
        definition={definition}
        record={record}
        orgFormat={orgFormat}
      />
    );
  }

  const { title } = definition.detail.header(record, { orgSlug });
  const sections = definition.detail.sections(module, record);

  return (
    <RecordFilesProvider module={definition.apiName} recordId={recordId}>
      <div className="print-page" data-print-kind="record">
        <PrintToolbar
          title={title}
          moduleLabel={metadata.getModuleSingular(definition.apiName, definition.singularLabel)}
        />
        <AllDayProvider value={record.fields.All_day === true}>
          {sections.map((section) => (
            <section key={section.title} className="print-page__section">
              <h2 className="print-page__section-title">
                {metadata.getLayoutSectionLabel(definition.apiName, section.title)}
              </h2>
              <dl className="print-page__fields">
                {section.fields.map((entry) => (
                  <div
                    key={entry.field.apiName}
                    className="print-page__field"
                    style={
                      entry.column === "full" || entry.field.subform
                        ? { gridColumn: "1 / -1" }
                        : undefined
                    }
                  >
                    <dt className="print-page__label">
                      {metadata.getFieldLabel(definition.apiName, entry.field)}
                    </dt>
                    <dd className="print-page__value">
                      <PrintedValue
                        field={entry.field}
                        value={entry.value}
                        ownerNames={ownerNames}
                        format={recordFormat(orgFormat, record.fields)}
                        auditTimestamp={entry.auditTimestamp}
                        orgSlug={orgSlug}
                      />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </AllDayProvider>
      </div>
    </RecordFilesProvider>
  );
}
