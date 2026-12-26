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
import { DesignedPrint } from "@/modules/canvas/print/late";
import type { PrintChoice } from "@/modules/canvas/print/print-choice";
import type { ModuleScreenDefinition } from "@/modules/types";
import { InventoryRecordPrint, isPrintedDocument } from "./inventory-record-print";
import { PrintToolbar } from "./print-toolbar";
import "@/components/parts.css";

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
  recordId,
  definition,
  choice,
}: {
  orgSlug: string;
  recordId: RecordId;
  definition: ModuleScreenDefinition;
  choice?: PrintChoice;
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

  const { title } = definition.detail.header(record, { orgSlug });
  const moduleLabel = metadata.getModuleSingular(definition.apiName, definition.singularLabel);
  if (choice?.design)
    return (
      <DesignedPrint
        orgSlug={orgSlug}
        module={module}
        definition={definition}
        design={choice.design}
        records={[record]}
        title={title}
        moduleLabel={moduleLabel}
        chooser={choice.chooser}
      />
    );

  if (isPrintedDocument(definition.apiName)) {
    return (
      <InventoryRecordPrint
        orgSlug={orgSlug}
        module={definition.apiName}
        singularLabel={definition.singularLabel}
        record={record}
        chooser={choice?.chooser}
      />
    );
  }

  const sections = definition.detail.sections(module, record);

  return (
    <RecordFilesProvider module={definition.apiName} recordId={recordId}>
      <div className="print-page" data-print-kind="record">
        <PrintToolbar title={title} moduleLabel={moduleLabel}>
          {choice?.chooser}
        </PrintToolbar>
        <AllDayProvider value={record.fields.All_day === true}>
          {sections.map((section, index) => (
            <section key={section.id ?? index} className="print-page__section">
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
