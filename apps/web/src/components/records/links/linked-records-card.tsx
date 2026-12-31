"use client";

import type { ModuleApiName, RecordData, RecordId } from "@crm/core/records";
import { useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { useReportRelatedCount } from "@/components/records/detail/related-counts";
import { useRelatedListColumns } from "@/components/records/detail/related-list-columns";
import { RelatedListPager } from "@/components/records/detail/related-list-pager";
import {
  RelatedColumnHeader,
  RelatedSortProblem,
  useRelatedListSort,
} from "@/components/records/detail/related-list-sort";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { FormErrorBanner } from "@/components/records/form/form-error-banner";
import { SelectRecordDialog } from "@/components/records/form/record-picker";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { recordAllows, useModulePermission } from "@/lib/access";
import { useModule, useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { usePrintContent } from "@/lib/records/print-content";
import { recordFormat } from "@/lib/records/record-format";
import { LINKS_PAGE_SIZE, useChangeRecordLinks, useRecordLinks } from "./use-record-links";

/** The first column opens the record. */
const COLUMNS: Readonly<Record<string, readonly string[]>> = {
  Products: ["Product_Name", "Product_Code", "Product_Active", "Unit_Price", "Owner"],
  Contacts: ["Full_Name", "Account_Name", "Email", "Phone", "Owner"],
  Leads: ["Full_Name", "Company", "Email", "Phone", "Owner"],
  Deals: ["Deal_Name", "Stage", "Amount", "Closing_Date", "Owner"],
  Accounts: ["Account_Name", "Phone", "Website", "Owner"],
  Price_Books: ["Price_Book_Name", "Active", "Pricing_Model", "Owner"],
};

export interface LinkedRecordsCardProps {
  module: ModuleApiName;
  record: RecordData;
  related: ModuleApiName;
  /** Address of the list where a field of the related module makes it. */
  list?: string;
  /** Field with the name of a record, for modules without columns of their own here. */
  nameField?: string;
  lookup?: { field: string; defaultView: readonly string[] | undefined };
  title: string;
  targetId: string;
  recordPath: (id: RecordId) => string;
}

export function LinkedRecordsCard({
  module,
  record,
  related,
  list = related,
  nameField = "id",
  lookup,
  title: rawTitle,
  targetId,
  recordPath,
}: LinkedRecordsCardProps) {
  const printing = usePrintContent();
  const t = useUiTranslations();
  const format = useFormat();
  const adapter = useMetadataDisplayAdapter();
  // A list made by a field keeps the title the administrator typed.
  const title = adapter.getNamedLabel(rawTitle, list !== related);
  const ownerNames = useUserNames();
  const addLabel =
    related === "Products" && list === related
      ? t("records.links.addProducts")
      : t("records.links.add", { title });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const order = useRelatedListSort(related, () => setPage(1));
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ id: RecordId; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const metadata = useModule(related);
  const columnNames = COLUMNS[related] ?? [
    ...new Set([nameField, ...(metadata.data?.businessCardFields.slice(0, 4) ?? []), "Owner"]),
  ];
  const links = useRecordLinks(module, record.id, list, page, search.trim(), order.sort);
  order.check(links.error);
  // A search narrows the rows, not the list.
  useReportRelatedCount(
    links.data && !links.isPlaceholderData && !search.trim() ? links.data.total : undefined,
    links.isError || metadata.isError,
  );
  const change = useChangeRecordLinks(module, record.id, list);

  // A product's lists belong to the other record, whose edit right the server checks per row; so
  // does a list that a field of the other module makes.
  const holder = module === "Products" || list !== related ? related : module;
  const mayEditHolder = useModulePermission(holder, "edit");
  const owned = list === related && holder === module;
  const canChange = !printing && mayEditHolder && (!owned || recordAllows(record.$access, "edit"));

  const { columns, linkById, control, controlSpace } = useRelatedListColumns(
    metadata.data,
    columnNames,
    lookup,
  );
  const displayColumns = columns.map((field) => adapter.adaptField(related, field));
  const rows = links.data?.records ?? [];
  const total = links.data?.total ?? 0;
  const nameColumn = lookup ? nameField : columnNames[0];
  const nameOf = (row: RecordData) => {
    const value = row.fields[nameColumn ?? "id"];
    return typeof value === "string" && value ? value : row.id;
  };
  // The last row of a page can be removed here or by somebody else.
  const lastPage = Math.max(1, Math.ceil(total / LINKS_PAGE_SIZE));
  if (links.data && !links.isPlaceholderData && page > lastPage) setPage(lastPage);

  async function add(ids: readonly RecordId[]) {
    setError(null);
    try {
      await change.mutateAsync({ method: "POST", ids });
      setAdding(false);
      setPage(1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("records.links.failed"));
    }
  }

  return (
    <section
      id={targetId}
      aria-label={title}
      data-related-card={list.toLowerCase()}
      className="detail-card border border-panel-border"
    >
      <div className="flex min-h-(--size-list-header-height) items-center justify-between gap-3 border-b border-panel-border py-2">
        <h3 className="text-md font-bold text-text-strong">{title}</h3>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-3">
          {!printing && (total > LINKS_PAGE_SIZE || search) ? (
            <TextField
              label={t("records.links.search", { title })}
              hideLabel
              placeholder={t("records.links.search", { title })}
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
            />
          ) : null}
          {canChange ? (
            <Button
              variant="relatedAction"
              size="relatedAction"
              onPress={() => {
                setError(null);
                setAdding(true);
              }}
            >
              {addLabel}
            </Button>
          ) : null}
          {controlSpace ? (
            <div className="size-(--size-list-view-icon) shrink-0">{control}</div>
          ) : null}
        </div>
      </div>
      {links.isError || metadata.isError ? (
        <RelatedRecordsListError />
      ) : links.isPending || !metadata.data ? (
        <div data-part="empty" className="py-8 text-md text-text-empty">
          {t("records.links.loading")}
        </div>
      ) : rows.length === 0 ? (
        <div data-part="empty" className="py-8 text-md text-text-empty">
          {t("records.links.empty")}
        </div>
      ) : (
        <div className="overflow-x-auto py-2">
          <table className="w-full text-left text-md">
            <thead>
              {printing ? (
                <tr className="canvas-print-table-title">
                  <th colSpan={columns.length + 1}>{title}</th>
                </tr>
              ) : null}
              <tr className="border-b border-panel-border">
                {displayColumns.map((field) => (
                  <RelatedColumnHeader
                    key={field.apiName}
                    field={field}
                    label={field.label}
                    order={order}
                    sortable={!linkById}
                    className="px-2 py-2 font-semibold text-text-strong"
                  />
                ))}
                <th className="px-2 py-2">
                  <span className="sr-only">{t("records.links.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-panel-border last:border-b-0">
                  {displayColumns.map((field) => (
                    <td key={field.apiName} className="whitespace-nowrap px-2 py-2 text-text">
                      {linkById || field.apiName === nameColumn ? (
                        <Link
                          href={recordPath(row.id)}
                          variant="body"
                          className="text-primary hover:underline"
                        >
                          {linkById ? row.id : nameOf(row)}
                        </Link>
                      ) : (
                        <FieldValueView
                          field={field}
                          value={row.fields[field.apiName] ?? null}
                          ownerNames={ownerNames}
                          format={recordFormat(format, row.fields)}
                        />
                      )}
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-2 py-2 text-right">
                    {canChange && (owned || recordAllows(row.$access, "edit")) ? (
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        aria-label={t("records.links.removeNamed", { name: nameOf(row) })}
                        onClick={() => {
                          setError(null);
                          setRemoving({ id: row.id, name: nameOf(row) });
                        }}
                      >
                        {t("records.links.remove")}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <RelatedSortProblem order={order} />
          <RelatedListPager
            page={page}
            loading={links.isPlaceholderData}
            count={rows.length}
            moreRecords={links.data?.moreRecords}
            onPageChange={setPage}
          />
        </div>
      )}
      {adding ? (
        <SelectRecordDialog
          module={related}
          nameField={nameColumn}
          excludedIds={rows.map((row) => row.id)}
          selection="multiple"
          title={addLabel}
          doneLabel={t("records.links.addConfirm")}
          ownerNames={ownerNames}
          isSubmitting={change.isPending}
          onDone={(references) => void add(references.map(({ id }) => id))}
          onCancel={() => {
            if (!change.isPending) setAdding(false);
          }}
          beforeSearch={error ? <FormErrorBanner>{error}</FormErrorBanner> : undefined}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => {
            if (!open && !change.isPending) setRemoving(null);
          }}
          title={t("records.links.removeTitle")}
          message={t("records.links.removeMessage", { name: removing.name })}
          confirmLabel={t("records.links.remove")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          busy={change.isPending}
          errorMessage={error}
          onConfirm={async () => {
            try {
              await change.mutateAsync({ method: "DELETE", ids: [removing.id] });
              setRemoving(null);
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : t("records.links.failed"));
              throw failure;
            }
          }}
        />
      ) : null}
    </section>
  );
}
