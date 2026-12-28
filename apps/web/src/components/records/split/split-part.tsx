// biome-ignore-all lint/a11y/noRedundantRoles: The phone layout uses flex rows, which can otherwise lose table semantics.
"use client";

import type { Criteria, FieldDefinition, ListQuery, ModuleApiName } from "@crm/core/records";
import type { SplitPart } from "@crm/core/split-views/types";
import { useState } from "react";
import { CellValue } from "@/components/records/list/cell-value";
import { ChartView } from "@/components/records/presentations/chart-view";
import { MAX_SELECTED_COLUMNS } from "@/components/records/search/column-limit";
import { ManageColumnsDialog } from "@/components/records/search/manage-columns-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordCount, useRecordList } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { combineCriteriaAnd } from "@/lib/records/filter-criteria";
import { recordFormat } from "@/lib/records/record-format";

/** The option that stands for "no value"; its records have none either. */
export const NONE_OPTION = "-None-";

export type SplitScope = Pick<
  ListQuery,
  | "viewId"
  | "filters"
  | "search"
  | "sort"
  | "activityFilter"
  | "campaignFilter"
  | "systemFilters"
  | "relatedModules"
>;

/** Which records of the list stand in a part; undefined when the reader may not know. */
export function partCriteria(
  field: FieldDefinition | undefined,
  part: SplitPart,
): Criteria | undefined {
  if (part.criteria) return part.criteria;
  if (!field || part.value === undefined) return undefined;
  if (part.value !== null) return { field: field.apiName, comparator: "equal", value: part.value };
  return {
    groupOperator: "or",
    group: [
      { field: field.apiName, comparator: "is_empty", value: null },
      { field: field.apiName, comparator: "equal", value: NONE_OPTION },
    ],
  };
}

export interface SplitPartTableProps {
  module: ModuleApiName;
  title: string;
  part: SplitPart;
  criteria: Criteria;
  scope: SplitScope;
  perPart: number;
  fields: readonly FieldDefinition[];
  linkField: string;
  recordHref: (id: string) => string;
  ownerNames: Readonly<Record<string, string>>;
  selection: { ids: readonly string[]; onChange: (ids: string[]) => void };
  /** Names the kept chart choices of this part. */
  settingsKey: string;
  /** Absent when no record can be made that belongs here. */
  onCreate?: () => void;
  createLabel: string;
  /** Absent for people who may not change the view. */
  onColumns?: (columns: string[], toAll: boolean) => Promise<void>;
}

/** A part divided by criteria counts its own records; one of a field gets the count. */
export function CountedSplitPart(props: SplitPartTableProps) {
  const { sort: _, ...scope } = props.scope;
  const filters = combineCriteriaAnd([scope.filters, props.criteria]);
  const count = useRecordCount(props.module, { ...scope, ...(filters ? { filters } : {}) });
  return <SplitPartTable {...props} count={count.data} />;
}

/** One small table of a split view with its own page, scroll and chart. */
export function SplitPartTable({
  module,
  title,
  part,
  criteria,
  scope,
  perPart,
  fields,
  linkField,
  recordHref,
  ownerNames,
  selection,
  settingsKey,
  onCreate,
  createLabel,
  onColumns,
  count,
}: SplitPartTableProps & { count: number | undefined }) {
  const t = useUiTranslations();
  const format = useFormat();
  const [chart, setChart] = useState(false);
  const [managing, setManaging] = useState(false);
  const [toAll, setToAll] = useState(false);
  const filters = combineCriteriaAnd([scope.filters, criteria]);
  const query = { ...scope, ...(filters ? { filters } : {}) };
  // Another view, filter or order starts again on page 1.
  const signature = JSON.stringify(query);
  const [place, setPlace] = useState({ signature, page: 1 });
  const page = place.signature === signature ? place.page : 1;
  const columns = part.columns.flatMap(
    (name) => fields.find((field) => field.apiName === name) ?? [],
  );
  const list = useRecordList(module, {
    ...query,
    page,
    perPage: perPart,
    fields: [...new Set([linkField, ...columns.map((field) => field.apiName)])],
  });
  // The last record of a page can be deleted or moved to another part.
  if (page > 1 && list.data?.page === page && list.data.records.length === 0)
    setPlace({ signature, page: page - 1 });
  const records = list.data?.records ?? [];
  const link = columns.some((field) => field.apiName === linkField)
    ? linkField
    : columns[0]?.apiName;
  const nameOf = (value: unknown, id: string) => (typeof value === "string" && value.trim()) || id;
  const here = records.map((record) => record.id);
  const ticked = here.filter((id) => selection.ids.includes(id));
  const first = (page - 1) * perPart + 1;
  const { sort: _, ...summaryScope } = query;
  return (
    <section
      aria-label={title}
      className="flex min-w-[340px] flex-1 flex-col overflow-hidden rounded-md border border-panel-border bg-surface max-md:min-w-0 max-md:flex-none"
    >
      <header className="flex items-center gap-1 border-b border-panel-border px-3 py-2 max-md:flex-wrap">
        <h3
          className="truncate font-semibold max-md:wrap-anywhere max-md:whitespace-normal"
          title={title}
        >
          {title}
        </h3>
        <span data-part="count" className="text-sm text-text-muted">
          {count === undefined ? "…" : `(${count})`}
        </span>
        <span className="flex-1" />
        {onCreate ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${createLabel}: ${title}`}
            onPress={onCreate}
          >
            <Icons.plus aria-hidden className="size-4" />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={chart}
          aria-label={t("records.split.chart", { name: title })}
          onPress={() => setChart(!chart)}
        >
          <Icons.barChart aria-hidden className="size-4" />
        </Button>
        {onColumns ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("records.split.manageColumns", { name: title })}
            onPress={() => {
              setToAll(false);
              setManaging(true);
            }}
          >
            <Icons.settingsSliders aria-hidden className="size-4" />
          </Button>
        ) : null}
      </header>
      {chart ? (
        <ChartView
          module={module}
          label={title}
          fields={fields}
          query={summaryScope}
          ownerNames={ownerNames}
          settingsKey={settingsKey}
        />
      ) : (
        <>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling area needs the keyboard */}
          <div data-part="scroll" tabIndex={0} className="min-h-0 flex-1 overflow-auto">
            {list.isError ? (
              <p role="alert" className="p-4 text-sm text-danger">
                {t("records.split.loadFailed")}
              </p>
            ) : (
              <table
                role="table"
                data-phone-column-order
                aria-label={title}
                className="w-full border-collapse text-left text-sm"
              >
                <thead role="rowgroup" className="sticky top-0 z-10 bg-surface">
                  <tr role="row">
                    <th
                      role="columnheader"
                      scope="col"
                      data-list-leading
                      className="w-8 max-md:w-12 max-md:shrink-0 border-b border-panel-border px-3 py-2"
                    >
                      <Checkbox
                        hideLabel
                        label={t("records.split.selectPart", { name: title })}
                        isSelected={here.length > 0 && ticked.length === here.length}
                        isDisabled={here.length === 0}
                        onChange={(on) => {
                          const rest = selection.ids.filter((id) => !here.includes(id));
                          selection.onChange(on ? [...rest, ...here] : rest);
                        }}
                      />
                    </th>
                    {columns.map((field) => (
                      <th
                        key={field.apiName}
                        scope="col"
                        role="columnheader"
                        data-list-open-column={field.apiName === link || undefined}
                        className="whitespace-nowrap max-md:w-48 max-md:shrink-0 max-md:overflow-hidden max-md:text-ellipsis border-b border-panel-border px-3 py-2 font-semibold"
                      >
                        {field.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {records.map((record) => (
                    <tr key={record.id} role="row" className="border-b border-row-separator">
                      <td
                        role="cell"
                        data-list-leading
                        className="px-3 py-2 align-top max-md:w-12 max-md:shrink-0"
                      >
                        <Checkbox
                          hideLabel
                          label={t("records.list.selectRow", {
                            text: nameOf(record.fields[linkField], record.id),
                          })}
                          isSelected={selection.ids.includes(record.id)}
                          onChange={(on) =>
                            selection.onChange(
                              on
                                ? [...selection.ids, record.id]
                                : selection.ids.filter((id) => id !== record.id),
                            )
                          }
                        />
                      </td>
                      {columns.map((field) => (
                        <td
                          key={field.apiName}
                          role="cell"
                          data-list-open-column={field.apiName === link || undefined}
                          className="min-w-32 px-3 py-2 align-top max-md:w-48 max-md:shrink-0 max-md:wrap-anywhere"
                        >
                          <CellValue
                            field={field}
                            value={record.fields[field.apiName] ?? null}
                            {...(field.apiName === link ? { href: recordHref(record.id) } : {})}
                            ownerNames={ownerNames}
                            format={recordFormat(format, record.fields)}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {list.data && records.length === 0 ? (
              <p className="p-4 text-center text-sm text-text-empty">{t("common.empty")}</p>
            ) : null}
          </div>
          <footer className="flex items-center justify-end gap-1 border-t border-panel-border px-3 py-1 text-sm">
            <Button
              variant="ghost"
              size="sm"
              isDisabled={page === 1}
              aria-label={t("records.split.previous", { name: title })}
              onPress={() => setPlace({ signature, page: page - 1 })}
            >
              <Icons.chevronLeft aria-hidden className="size-4" />
            </Button>
            <span>
              {records.length
                ? t("records.split.range", { from: first, to: first + records.length - 1 })
                : "0"}
            </span>
            <Button
              variant="ghost"
              size="sm"
              isDisabled={!list.data?.moreRecords}
              aria-label={t("records.split.next", { name: title })}
              onPress={() => setPlace({ signature, page: page + 1 })}
            >
              <Icons.chevronRight aria-hidden className="size-4" />
            </Button>
          </footer>
        </>
      )}
      {onColumns ? (
        <ManageColumnsDialog
          isOpen={managing}
          onClose={() => setManaging(false)}
          moduleLabel={title}
          allFields={fields.filter((field) => field.views.view)}
          selectedColumns={columns.map((field) => field.apiName).slice(0, MAX_SELECTED_COLUMNS)}
          onSave={(next) => void onColumns(next, toAll)}
          requireOne
          extra={
            <Checkbox
              label={t("records.split.applyToAll")}
              isSelected={toAll}
              onChange={setToAll}
            />
          }
        />
      ) : null}
    </section>
  );
}
