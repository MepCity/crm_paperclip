"use client";

import { formatDate } from "@crm/core/format";
import type { ModuleApiName, RecordData, RecordId } from "@crm/core/records";
import { CONNECTED_MODULES, type ConnectedRecord } from "@crm/core/records/record-links";
import { searchKey } from "@crm/core/text";
import { lazy, Suspense, useState } from "react";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { FormErrorBanner } from "@/components/records/form/form-error-banner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { recordAllows, useModulePermission, usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { LINKS_PAGE_SIZE, useChangeConnections, useConnections } from "./use-record-links";

// Loaded on use: the picker reads the module registry, whose definitions hold this card.
const SelectRecordDialog = lazy(async () => ({
  default: (await import("@/components/records/form/select-record-dialog")).SelectRecordDialog,
}));

/** The records of any module that belong together with the open one. */
export function ConnectedRecordsCard({
  module,
  record,
  title,
  targetId,
  recordPath,
}: {
  module: ModuleApiName;
  record: RecordData;
  title: string;
  targetId: string;
  recordPath: (module: ModuleApiName, id: RecordId) => string;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const adapter = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const ownerNames = useUserNames();
  const [page, setPage] = useState(1);
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState("");
  const [picking, setPicking] = useState<ModuleApiName | null>(null);
  const [removing, setRemoving] = useState<ConnectedRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connections = useConnections(module, record.id, page);
  const change = useChangeConnections(module, record.id);
  const mayEdit = useModulePermission(module, "edit") && recordAllows(record.$access, "edit");

  const rows = connections.data?.records ?? [];
  const total = connections.data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / LINKS_PAGE_SIZE));
  // The last row of a page can be removed here or by somebody else.
  if (connections.data && !connections.isPlaceholderData && page > lastPage) setPage(lastPage);
  const modules = CONNECTED_MODULES.filter((name) => moduleAllows(permissions, name, "view")).map(
    (name) => ({ name, label: adapter.getModulePlural(name) }),
  );
  const wanted = searchKey(search.trim());
  const offered = modules.filter(({ label }) => searchKey(label).includes(wanted));
  const failed = (failure: unknown) =>
    setError(failure instanceof Error ? failure.message : t("records.links.failed"));

  return (
    <section
      id={targetId}
      aria-label={title}
      data-related-card="connected-records"
      className="detail-card border border-panel-border"
    >
      <div className="flex min-h-(--size-list-header-height) items-center justify-between gap-3 border-b border-panel-border py-2">
        <h3 className="text-md font-bold text-text-strong">{title}</h3>
        {mayEdit ? (
          <PopoverTrigger
            isOpen={choosing}
            onOpenChange={(open) => {
              setChoosing(open);
              setSearch("");
            }}
          >
            <Button variant="relatedAction" size="relatedAction">
              <span className="inline-flex items-center gap-1">
                {t("records.chrome.addNew")}
                <Icons.chevronDown aria-hidden className="size-3" />
              </span>
            </Button>
            <Popover title={t("recordTools.connected.modules")} placement="bottom end">
              <TextField
                label={t("recordTools.connected.search")}
                hideLabel
                placeholder={t("recordTools.connected.search")}
                value={search}
                onChange={setSearch}
              />
              <ul className="mt-2 max-h-72 w-60 overflow-auto">
                {offered.map(({ name, label }) => (
                  <li key={name}>
                    <button
                      type="button"
                      className="w-full cursor-pointer rounded px-2 py-1.5 text-left text-md hover:bg-surface-hover"
                      onClick={() => {
                        setError(null);
                        setChoosing(false);
                        setPicking(name);
                      }}
                    >
                      {label}
                    </button>
                  </li>
                ))}
                {offered.length ? null : (
                  <li className="px-2 py-1.5 text-md text-text-muted">
                    {t("recordTools.connected.noModule")}
                  </li>
                )}
              </ul>
            </Popover>
          </PopoverTrigger>
        ) : null}
      </div>
      {connections.isError ? (
        <RelatedRecordsListError />
      ) : connections.isPending ? (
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
              <tr className="border-b border-panel-border">
                {(["name", "module", "owner", "date", "by"] as const).map((column) => (
                  <th key={column} className="px-2 py-2 font-semibold text-text-strong">
                    {t(`recordTools.connected.${column}`)}
                  </th>
                ))}
                <th className="px-2 py-2">
                  <span className="sr-only">{t("records.links.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={`${row.module}:${row.id}`}
                  className="border-b border-panel-border last:border-b-0"
                >
                  <td className="px-2 py-2">
                    <Link
                      href={recordPath(row.module, row.id)}
                      variant="body"
                      className="text-primary hover:underline"
                    >
                      {row.name}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-text">
                    {adapter.getModuleSingular(row.module)}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-text">
                    {(row.ownerId && ownerNames[row.ownerId]) || "—"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-text">
                    {formatDate(new Date(row.connectedTime), format)}
                  </td>
                  <td className="px-2 py-2 text-text">
                    {row.workflow === null
                      ? t("recordTools.connected.byHand")
                      : t("recordTools.connected.byWorkflow", { name: row.workflow })}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right">
                    {mayEdit && row.workflow === null ? (
                      <button
                        type="button"
                        className="cursor-pointer text-primary hover:underline"
                        aria-label={t("records.links.removeNamed", { name: row.name })}
                        onClick={() => {
                          setError(null);
                          setRemoving(row);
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
          {lastPage > 1 ? (
            <div data-part="pager" className="flex items-center justify-end gap-3 px-2 py-2">
              <span className="text-md text-text-muted">
                {t("records.links.page", { page, pages: lastPage, total })}
              </span>
              <Button
                variant="secondary"
                size="sm"
                isDisabled={page <= 1}
                onPress={() => setPage(page - 1)}
              >
                {t("records.links.previous")}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                isDisabled={!connections.data?.moreRecords}
                onPress={() => setPage(page + 1)}
              >
                {t("records.links.next")}
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {picking ? (
        <Suspense>
          <SelectRecordDialog
            module={picking}
            excludedIds={[
              ...(picking === module ? [record.id] : []),
              ...rows.flatMap((row) => (row.module === picking ? [row.id] : [])),
            ]}
            selection="multiple"
            title={t("recordTools.connected.pick", { module: adapter.getModulePlural(picking) })}
            doneLabel={t("records.links.addConfirm")}
            ownerNames={ownerNames}
            isSubmitting={change.isPending}
            onDone={async (references) => {
              setError(null);
              try {
                await change.mutateAsync({
                  method: "POST",
                  body: { records: references.map(({ id }) => ({ module: picking, id })) },
                });
                setPicking(null);
                setPage(1);
              } catch (failure) {
                failed(failure);
              }
            }}
            onCancel={() => {
              if (!change.isPending) setPicking(null);
            }}
            beforeSearch={error ? <FormErrorBanner>{error}</FormErrorBanner> : undefined}
          />
        </Suspense>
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
              await change.mutateAsync({
                method: "DELETE",
                body: { record: { module: removing.module, id: removing.id } },
              });
              setRemoving(null);
            } catch (failure) {
              failed(failure);
              throw failure;
            }
          }}
        />
      ) : null}
    </section>
  );
}
