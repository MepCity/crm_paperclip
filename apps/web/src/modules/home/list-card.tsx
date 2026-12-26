"use client";

import { formatNumber } from "@crm/core/format";
import type { HomeComponent, HomeList } from "@crm/core/home-pages/model";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { type CSSProperties, useState } from "react";
import { EMPTY_FIELD_DISPLAY } from "@/components/records/field-format";
import { ColumnResizeHandle } from "@/components/records/list/column-resize-handle";
import { SortPopover } from "@/components/records/list/sort-popover";
import { ViewSettingsMenu } from "@/components/records/list/view-settings-menu";
import { ManageColumnsDialog } from "@/components/records/search/manage-columns-dialog";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { useModule } from "@/lib/api/client/hooks";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { useReportPresenter } from "@/modules/reports/report-table";
import { DueBadge } from "./due-badge";
import type { HomeListState, HomeResult, HomeResults } from "./port";
import { RowActions } from "./row-actions";

const CanvasListView = dynamic(() =>
  import("@/modules/canvas/list/canvas-list-view").then((module) => module.CanvasListView),
);

/** Of a list on a page people look at; null while the page is being built. */
export interface ListSetup {
  value: HomeList;
  onChange(list: HomeList): void;
  /** Shows when a task is due as a badge. */
  badges: boolean;
}

function ColumnsDialog({
  module,
  shown,
  nameField,
  onSave,
  onClose,
}: {
  module: string;
  shown: readonly string[];
  nameField: string | null;
  onSave(columns: string[]): void;
  onClose(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { data } = useModule(module);
  if (!data) return null;
  const always = nameField ? [nameField] : [];
  return (
    <ManageColumnsDialog
      isOpen
      onClose={onClose}
      moduleLabel={display.getModulePlural(module)}
      title={t("records.actions.manageColumns")}
      allFields={data.fields.map((field) => ({
        ...field,
        label: display.getFieldLabel(module, field),
      }))}
      selectedColumns={[...new Set([...always, ...shown])]}
      required={always}
      requireOne
      onSave={onSave}
    />
  );
}

type ListResult = Extract<HomeResult, { state: "records" }>;

/** One page of a list; the first cell opens the record. */
function ListRows({
  orgSlug,
  list,
  label,
  look,
  actions,
  setup,
  onLook,
}: {
  orgSlug: string;
  list: ListResult;
  label: string;
  look: HomeListState;
  /** False while the page is being built. */
  actions: boolean;
  setup: ListSetup | null;
  onLook(look: HomeListState): void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [problem, setProblem] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  /** Width under the pointer; stored when it is released. */
  const [draft, setDraft] = useState<{ field: string; width: number } | null>(null);
  const { table: result, page, perPage } = list;
  const presenter = useReportPresenter(result);
  const { columns, rows, rowCount } = result;
  const { module } = result;
  const { sort } = look;
  const first = (page - 1) * perPage;
  const last = first + rows.length;
  const name = Math.max(
    0,
    columns.findIndex(({ field }) => field?.apiName === list.nameField),
  );
  const kept = setup?.value.widths ?? {};
  const resize = (field: string, width: number | null) => {
    const { [field]: _, ...others } = kept;
    setup?.onChange({
      ...setup.value,
      widths: width === null ? others : { ...others, [field]: width },
    });
  };
  const sizeOf = (field: string | undefined): CSSProperties | undefined => {
    const width = draft && draft.field === field ? draft.width : kept[field ?? ""];
    return width ? { width, minWidth: width, maxWidth: width } : undefined;
  };
  const cell = setup?.value.clip ? "max-w-60 truncate" : "max-w-80 break-words";
  return (
    <>
      <div className="flex items-center gap-1 pb-1">
        <SortPopover
          fields={list.sortable.map((field) => ({
            apiName: field.apiName,
            label: display.getFieldLabel(module, field),
          }))}
          sort={sort}
          onApply={(next) => onLook({ page: 1, sort: next })}
        />
        {sort && (
          <Button
            variant="icon"
            size="compact"
            aria-label={t("homePages.rows.unsort")}
            onPress={() => onLook({ page: 1, sort: null })}
          >
            <Icons.close aria-hidden className="size-3.5" />
          </Button>
        )}
        {setup && !list.canvas && (
          <span className="ml-auto">
            <ViewSettingsMenu
              onManageColumns={() => setManaging(true)}
              {...(Object.keys(kept).length
                ? { onResetColumnSize: () => setup.onChange({ ...setup.value, widths: {} }) }
                : {})}
              perPage={setup.value.perPage ?? 10}
              onPerPageChange={(size) => setup.onChange({ ...setup.value, perPage: size })}
              wrapText={!setup.value.clip}
              onWrapTextChange={(wraps) => setup.onChange({ ...setup.value, clip: !wraps })}
            />
          </span>
        )}
      </div>
      {managing && setup && (
        <ColumnsDialog
          module={module}
          shown={columns.flatMap(({ field }) => field?.apiName ?? [])}
          nameField={list.nameField}
          onSave={(chosen) => setup.onChange({ ...setup.value, columns: chosen })}
          onClose={() => setManaging(false)}
        />
      )}
      {problem && (
        <p role="alert" className="pb-2 text-sm text-danger">
          {problem}
        </p>
      )}
      {list.canvas ? (
        <CanvasListView
          design={list.canvas}
          label={label}
          fields={columns.flatMap(({ field }) =>
            field ? [{ ...field, label: display.getFieldLabel(module, field) }] : [],
          )}
          records={rows.map(({ id, values }) => ({
            id,
            fields: Object.fromEntries(
              columns.flatMap(({ field }, index) =>
                field ? [[field.apiName, values[index] ?? null]] : [],
              ),
            ),
          }))}
          linkField={list.nameField ?? ""}
          recordHref={(id) => moduleRecordPath(orgSlug, module, id)}
          selectedIds={[]}
          onSelectedIdsChange={() => {}}
          hideSelection
          ownerNames={result.ownerNames}
          format={format}
          footer={null}
          emptyMessage={t("records.list.emptyModule", { plural: display.getModulePlural(module) })}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-left text-sm" aria-label={label}>
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-border">
                {actions && (
                  <th scope="col">
                    <span className="sr-only">{t("homePages.rows.actions")}</span>
                  </th>
                )}
                {columns.map((column) => {
                  const sorted = sort !== null && column.field?.apiName === sort.field;
                  return (
                    <th
                      key={column.field?.apiName ?? column.label}
                      scope="col"
                      // Without the name of the handle at its edge.
                      aria-label={presenter.columnLabel(column)}
                      aria-sort={
                        sorted ? (sort.order === "asc" ? "ascending" : "descending") : undefined
                      }
                      style={sizeOf(column.field?.apiName)}
                      className="relative truncate whitespace-nowrap px-2 py-1.5 font-semibold text-text-muted"
                    >
                      {presenter.columnLabel(column)}
                      {sorted && <span aria-hidden> *</span>}
                      {setup && column.field && (
                        <ColumnResizeHandle
                          label={presenter.columnLabel(column)}
                          width={kept[column.field.apiName]}
                          onDraft={(width) =>
                            setDraft(
                              width === null || !column.field
                                ? null
                                : { field: column.field.apiName, width },
                            )
                          }
                          onResize={(width) => column.field && resize(column.field.apiName, width)}
                        />
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const texts = row.values.map((value, index) =>
                  presenter.cell(columns[index]?.field ?? null, value, row.currencies?.[index]),
                );
                return (
                  <tr key={row.id} className="group border-b border-border last:border-b-0">
                    {actions && (
                      <td className="w-px whitespace-nowrap">
                        <RowActions
                          orgSlug={orgSlug}
                          module={module}
                          id={row.id}
                          name={texts[name] || EMPTY_FIELD_DISPLAY}
                          access={list.access[row.id]}
                          // Of a call the list does not know whether it is still planned.
                          completed={module !== "Tasks" || list.done.includes(row.id)}
                          pencil
                          onProblem={setProblem}
                        />
                      </td>
                    )}
                    {texts.map((text, index) => (
                      <td
                        key={columns[index]?.field?.apiName ?? columns[index]?.label}
                        style={sizeOf(columns[index]?.field?.apiName)}
                        className={`px-2 py-1.5 ${cell}`}
                      >
                        {setup?.badges &&
                        columns[index]?.field?.apiName === "Due_Date" &&
                        !columns[index]?.field?.masked ? (
                          <DueBadge
                            day={row.values[index] ?? null}
                            done={list.done.includes(row.id)}
                          />
                        ) : index === name ? (
                          <Link href={moduleRecordPath(orgSlug, module, row.id)}>
                            {text || EMPTY_FIELD_DISPLAY}
                          </Link>
                        ) : (
                          text || EMPTY_FIELD_DISPLAY
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && (
            <p className="py-6 text-center text-sm text-text-muted">
              {t("records.list.emptyModule", { plural: display.getModulePlural(module) })}
            </p>
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-3 pt-2 text-sm text-text-muted">
        <span>
          {t("records.list.totalRecords")}{" "}
          <strong className="font-semibold text-text">{formatNumber(rowCount, format)}</strong>
        </span>
        {rows.length > 0 && (
          <span className="flex items-center gap-1">
            <Button
              variant="icon"
              size="compact"
              aria-label={t("homePages.rows.previous", { name: label })}
              isDisabled={page <= 1}
              onPress={() => onLook({ page: page - 1, sort })}
            >
              <Icons.chevronLeft aria-hidden className="size-4" />
            </Button>
            <span>
              {formatNumber(first + 1, format)}
              {t("records.list.to")}
              {formatNumber(last, format)}
            </span>
            <Button
              variant="icon"
              size="compact"
              aria-label={t("homePages.rows.next", { name: label })}
              isDisabled={last >= rowCount}
              onPress={() => onLook({ page: page + 1, sort })}
            >
              <Icons.chevronRight aria-hidden className="size-4" />
            </Button>
          </span>
        )}
      </div>
    </>
  );
}

/** A list with the order and the page somebody looks at, until the home page is left. */
export function ListCard({
  orgSlug,
  component,
  result,
  title,
  actions,
  setup,
}: {
  orgSlug: string;
  component: HomeComponent;
  /** The first page, read with the other components. */
  result: ListResult;
  title: string;
  actions: boolean;
  setup: ListSetup | null;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [look, setLook] = useState<HomeListState>({ page: 1, sort: null });
  const changed = look.page > 1 || look.sort !== null;
  const { columns, perPage } = setup?.value ?? {};
  const { data, isError } = useQuery({
    queryKey: ["home", orgSlug, "list", component, look, columns, perPage],
    queryFn: async () =>
      (
        (await apiFetch(orgSlug, "/crm/v2.2/home_components", {
          method: "POST",
          read: true,
          body: {
            components: [component],
            list: look,
            lists: { [component.id]: { columns, perPage } },
          },
        })) as { results: HomeResults }
      ).results[component.id],
    enabled: changed,
    placeholderData: keepPreviousData,
  });
  const shown = changed && data?.state === "records" ? data : result;
  return (
    <>
      <ListRows
        orgSlug={orgSlug}
        list={shown}
        label={`${display.getModulePlural(result.table.module)}: ${title}`}
        look={look}
        actions={actions}
        setup={setup}
        onLook={setLook}
      />
      {changed && (isError || data?.state === "unavailable") && (
        <p role="alert" className="pt-1 text-sm text-danger">
          {t("homePages.unavailable.failed")}
        </p>
      )}
    </>
  );
}
