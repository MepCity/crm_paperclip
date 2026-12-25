"use client";

import { CellValue } from "@/components/records/list/cell-value";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { useUserNames, useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import type { ModuleScreenDefinition } from "@/modules/types";
import { PrintToolbar } from "./print-toolbar";
import { usePrintedList } from "./use-printed-list";
import "@/components/parts.css";

/** Interim rule: the current view's records (one page) as a table of the view's columns. */
export function ListPrintScreen({
  orgSlug,
  viewId,
  definition,
}: {
  orgSlug: string;
  viewId?: string;
  definition: ModuleScreenDefinition;
}) {
  const orgFormat = useFormat();
  const printed = usePrintedList(orgSlug, definition, viewId);
  const usersQuery = useUsers();
  const ownerNames = useUserNames();
  const metadata = useMetadataDisplayAdapter();
  const t = useUiTranslations();
  if (!printed || usersQuery.data === undefined) {
    return <div className="print-page" aria-hidden="true" />;
  }
  const { view, columns, records } = printed;
  const pluralLabel = metadata.getModulePlural(definition.apiName, definition.pluralLabel);
  return (
    <div className="print-page" data-print-kind="list">
      <PrintToolbar
        title={builtInViewLabel(view, definition.pluralLabel, pluralLabel, t)}
        moduleLabel={pluralLabel}
      />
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
