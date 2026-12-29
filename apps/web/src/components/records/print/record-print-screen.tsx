"use client";

import { NotFoundError } from "@crm/core/errors";
import type { ModuleMetadata, RecordData, RecordId } from "@crm/core/records";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { AllDayProvider } from "@/components/records/detail/all-day-context";
import { useCustomRelatedLists } from "@/components/records/detail/custom-related-lists";
import { FieldValueView, type FieldValueViewProps } from "@/components/records/detail/field-value";
import { metadataRelatedLists } from "@/components/records/detail/metadata-related-lists";
import { RelatedListCard } from "@/components/records/detail/related-list-card";
import {
  applyRelatedListLayout,
  useRelatedListLayout,
} from "@/components/records/detail/related-list-layout";
import { useUsedLists } from "@/components/records/detail/use-used-lists";
import { RecordFilesProvider } from "@/components/records/files/record-files-context";
import { SubformTable } from "@/components/records/subform/subform-table";
import { RecordNotFoundMessage } from "@/components/shell/not-found-message";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { useModule, useRecord, useUserNames, useUsers } from "@/lib/api/client/hooks";
import { moduleRecordPath, moduleTab } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { useCurrentUserId } from "@/lib/preferences";
import { PrintContent, PrintLoads } from "@/lib/records/print-content";
import { recordFormat } from "@/lib/records/record-format";
import { recordLayoutState } from "@/lib/records/record-rules";
import { listModule } from "@/modules/canvas/list-modules";
import { DesignedPrint } from "@/modules/canvas/print/late";
import type { PrintChoice } from "@/modules/canvas/print/print-choice";
import { useWidgetLists } from "@/modules/client-code/offered-widgets";
import { createInventoryTemplatesPort } from "@/modules/inventory-templates/port";
import { shownName } from "@/modules/inventory-templates/shown-name";
import { standardLists } from "@/modules/standard-lists";
import type { ModuleScreenDefinition } from "@/modules/types";
import { InventoryRecordPrint, isPrintedDocument } from "./inventory-record-print";
import { usePrintReadiness } from "./print-readiness";
import { PrintToolbar } from "./print-toolbar";
import "@/components/parts.css";

function PrintedValue(props: FieldValueViewProps) {
  return props.field.subform ? (
    <SubformTable {...props} title={props.field.label} />
  ) : (
    <FieldValueView {...props} emptyDisplay="" />
  );
}

type RecordPrintProps = {
  orgSlug: string;
  recordId: RecordId;
  definition: ModuleScreenDefinition;
  choice?: PrintChoice;
  pdf?: boolean;
};

export function RecordPrintScreen({ recordId, ...props }: RecordPrintProps) {
  const moduleQuery = useModule(props.definition.apiName);
  const recordQuery = useRecord(props.definition.apiName, recordId);
  const usersQuery = useUsers();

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

  return <RecordPreview key={recordId} {...props} module={module} record={record} />;
}

function RecordPreview({
  orgSlug,
  definition,
  choice,
  pdf = false,
  module,
  record,
}: Omit<RecordPrintProps, "recordId"> & { module: ModuleMetadata; record: RecordData }) {
  const t = useUiTranslations();
  const metadata = useMetadataDisplayAdapter();
  const readiness = usePrintReadiness();
  const [inventoryId, setInventoryId] = useState("");
  const restoreChooserFocus = useRef(false);
  const chooserRef = useCallback((element: HTMLSelectElement | null) => {
    if (element && restoreChooserFocus.current) {
      restoreChooserFocus.current = false;
      element.focus({ preventScroll: true });
    }
  }, []);
  const documentModule = isPrintedDocument(module.apiName) ? module.apiName : null;
  const { data: inventory } = useQuery({
    queryKey: ["record-print-templates", orgSlug, documentModule, record.id],
    queryFn: () =>
      documentModule
        ? createInventoryTemplatesPort(orgSlug).print({
            module: documentModule,
            recordId: record.id,
            templateId: null,
          })
        : null,
    enabled: Boolean(documentModule && !pdf),
    retry: false,
    // Without them the page is printed as ever.
    meta: { onPaper: false },
    select: (result) => result?.templates,
  });
  const { title } = definition.detail.header(record, { orgSlug });
  const moduleLabel = metadata.getModuleSingular(module.apiName, definition.singularLabel);
  const onClose = pdf ? undefined : () => window.close();
  const chooser = pdf ? (
    choice?.chooser
  ) : (
    <label className="print-preview__category">
      {t("recordUi.print.templateCategory")}
      <select
        ref={chooserRef}
        value={
          inventoryId
            ? `inventory:${inventoryId}`
            : choice?.design
              ? `print:${choice.design.id}`
              : ""
        }
        onChange={(event) => {
          const value = event.target.value;
          restoreChooserFocus.current = true;
          setInventoryId(value.startsWith("inventory:") ? value.slice("inventory:".length) : "");
          choice?.setChoice(value.startsWith("print:") ? value.slice("print:".length) : "");
        }}
      >
        <option value="">{t("recordUi.print.defaultTemplate")}</option>
        {choice?.designs?.map(({ id, name }) => (
          <option key={`print:${id}`} value={`print:${id}`}>
            {name}
          </option>
        ))}
        {documentModule &&
          inventory?.map((template) => (
            <option key={`inventory:${template.id}`} value={`inventory:${template.id}`}>
              {shownName(t, { ...template, module: documentModule })}
            </option>
          ))}
      </select>
    </label>
  );
  if (choice?.design && !inventoryId)
    return (
      <DesignedPrint
        orgSlug={orgSlug}
        module={module}
        definition={definition}
        design={choice.design}
        records={[record]}
        title={title}
        moduleLabel={moduleLabel}
        chooser={chooser}
        onClose={onClose}
      />
    );

  if (documentModule && (pdf || inventoryId)) {
    return (
      <InventoryRecordPrint
        key={inventoryId}
        orgSlug={orgSlug}
        module={documentModule}
        singularLabel={definition.singularLabel}
        record={record}
        chooser={chooser}
        selectedTemplate={inventoryId || undefined}
        onClose={onClose}
      />
    );
  }

  return (
    <RecordFilesProvider module={module.apiName} recordId={record.id}>
      <div
        className={onClose ? "print-page print-page--preview" : "print-page"}
        data-print-kind="record"
      >
        <PrintToolbar
          title={title}
          moduleLabel={moduleLabel}
          onClose={onClose}
          preview={Boolean(onClose)}
          {...readiness.toolbar}
        >
          {chooser}
        </PrintToolbar>
        <div className="print-preview__ground">
          <article className="print-preview__paper">
            {onClose && <h2 className="print-page__title">{title}</h2>}
            <PrintContent.Provider value>
              <PrintLoads.Provider value={readiness.report}>
                <AllDayProvider value={record.fields.All_day === true}>
                  <RecordPrintSections
                    orgSlug={orgSlug}
                    module={module}
                    record={record}
                    definition={definition}
                  />
                  <RecordPrintRelatedLists
                    orgSlug={orgSlug}
                    module={module}
                    record={record}
                    definition={definition}
                  />
                </AllDayProvider>
              </PrintLoads.Provider>
            </PrintContent.Provider>
          </article>
        </div>
      </div>
    </RecordFilesProvider>
  );
}

type PrintedRecordProps = {
  orgSlug: string;
  module: ModuleMetadata;
  record: RecordData;
  definition: ModuleScreenDefinition;
};

function RecordPrintSections({ orgSlug, module, record, definition }: PrintedRecordProps) {
  const orgFormat = useFormat();
  const userId = useCurrentUserId() ?? "";
  const metadata = useMetadataDisplayAdapter();
  const ownerNames = useUserNames();
  const format = recordFormat(orgFormat, record.fields);
  const { hidden } = recordLayoutState(module, record.fields, {
    userId,
    timeZone: format.timeZone,
    fiscalYear: format.fiscalYear,
  });
  const readableModule = {
    ...module,
    fields: module.fields.filter(({ apiName, views }) => views.view && !hidden.has(apiName)),
  };
  const readable = new Set(readableModule.fields.map(({ apiName }) => apiName));
  const shownRecord = {
    ...record,
    fields: Object.fromEntries(
      Object.entries(record.fields).filter(([name]) => readable.has(name)),
    ),
  };
  return definition.detail.sections(readableModule, shownRecord).map((section, index) => {
    if (!section.fields.length && !section.node) return null;
    return (
      <section key={section.id ?? index} className="print-page__section">
        <h2 className="print-page__section-title">
          {metadata.getLayoutSectionLabel(definition.apiName, section.title)}
        </h2>
        {section.node ?? (
          <dl className="print-page__fields">
            {section.fields.map((entry) => (
              <div key={entry.field.apiName} className="print-page__field">
                <dt className="print-page__label">
                  {metadata.getFieldLabel(definition.apiName, entry.field)}
                  {" :"}
                </dt>
                <dd className="print-page__value">
                  <PrintedValue
                    field={entry.field}
                    value={entry.value}
                    ownerNames={ownerNames}
                    format={format}
                    auditTimestamp={entry.auditTimestamp}
                    orgSlug={orgSlug}
                  />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    );
  });
}

function RecordPrintRelatedLists({ orgSlug, module, record, definition }: PrintedRecordProps) {
  const permissions = usePermissions();
  const custom = useCustomRelatedLists(orgSlug, definition, record);
  const [layout] = useRelatedListLayout(module.apiName);
  const widgets = useWidgetLists(orgSlug, module.apiName);
  const lists = [
    ...metadataRelatedLists(module.apiName, [...standardLists(module.apiName), ...custom], module),
    ...widgets,
  ];
  const used = useUsedLists(
    module.apiName,
    record.id,
    lists.flatMap((list) => (list.onlyWhenUsed ? [list.id] : [])),
  );
  const closed: readonly string[] = permissions?.teamModules?.[module.apiName]?.closedLists ?? [];
  const allowed = lists.filter((list) => {
    const related = list.linkedModule ?? listModule(list.id);
    return (
      !closed.includes(list.id) &&
      (!list.onlyWhenUsed || used.has(list.id)) &&
      (!related || moduleAllows(permissions, related, "view"))
    );
  });
  return applyRelatedListLayout(allowed, layout).map((list) => (
    <RelatedListCard
      key={list.columnKey ?? list.id}
      definition={list}
      context={{
        orgSlug,
        module: module.apiName,
        parentMetadata: module,
        record,
        recordPath: (target, id) => moduleRecordPath(orgSlug, moduleTab(target), id),
      }}
    />
  ));
}
