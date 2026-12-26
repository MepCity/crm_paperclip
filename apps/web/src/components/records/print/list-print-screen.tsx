"use client";

import { useEffect, useState } from "react";
import { CellValue } from "@/components/records/list/cell-value";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { useUserNames, useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import { DesignedListPrint } from "@/modules/canvas/print/designed-print";
import type { PrintChoice } from "@/modules/canvas/print/print-choice";
import type { ModuleScreenDefinition } from "@/modules/types";
import { readPrintSelection } from "./print-list-handoff";
import { PrintToolbar } from "./print-toolbar";
import { usePrintedList } from "./use-printed-list";
import "@/components/parts.css";

/** Interim rule: the current view's records (one page) as a table of the view's columns. */
export function ListPrintScreen({
  orgSlug,
  viewId,
  definition,
  choice,
}: {
  orgSlug: string;
  viewId?: string;
  definition: ModuleScreenDefinition;
  choice?: PrintChoice;
}) {
  const orgFormat = useFormat();
  const [selection, setSelection] = useState<readonly string[] | null | undefined>();
  useEffect(() => {
    setSelection(viewId ? readPrintSelection(orgSlug, definition.apiName, viewId) : null);
  }, [orgSlug, definition.apiName, viewId]);
  const printed = usePrintedList(orgSlug, definition, viewId, selection);
  const usersQuery = useUsers();
  const ownerNames = useUserNames();
  const metadata = useMetadataDisplayAdapter();
  const t = useUiTranslations();
  if (selection === undefined || !printed || usersQuery.data === undefined) {
    return <div className="print-page" aria-hidden="true" />;
  }
  const { view, columns, records } = printed;
  const pluralLabel = metadata.getModulePlural(definition.apiName, definition.pluralLabel);
  const title = builtInViewLabel(view, definition.pluralLabel, pluralLabel, t);
  if (choice?.design)
    return (
      <DesignedListPrint
        orgSlug={orgSlug}
        module={printed.module}
        definition={definition}
        design={choice.design}
        ids={records.map(({ id }) => id)}
        title={title}
        moduleLabel={pluralLabel}
        chooser={choice.chooser}
      />
    );
  return (
    <div className="print-page" data-print-kind="list">
      <PrintToolbar title={title} moduleLabel={pluralLabel}>
        {choice?.chooser}
      </PrintToolbar>
      <table className="print-page__table">
        <thead>
          <tr>
            {columns.map((field) => (
              <th key={field.apiName} scope="col">
                {field.apiName === definition.list.linkField
                  ? metadata.getFieldLabel(definition.apiName, {
                      apiName: field.apiName,
                      label: definition.list.linkFieldLabel,
                    })
                  : metadata.getFieldLabel(definition.apiName, field)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.map((record) => (
            <tr key={record.id}>
              {columns.map((field) => (
                <td key={field.apiName}>
                  <CellValue
                    field={field}
                    value={record.fields[field.apiName] ?? null}
                    ownerNames={ownerNames}
                    format={recordFormat(orgFormat, record.fields)}
                    orgSlug={orgSlug}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
