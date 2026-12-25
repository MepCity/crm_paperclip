"use client";

import { formatDateTime } from "@crm/core/format";
import type { FieldValue, RecordData } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { moduleEntry, resolveModuleLaterKey } from "@/modules/directory";
import { formatNoteSearchExcerpt } from "@/modules/global-search-format";
import { EMPTY_FIELD_DISPLAY } from "../field-format";

export interface AdvancedSearchNotesCardProps {
  moduleLabel: string;
  total: number;
  records: readonly RecordData[];
  page: number;
  perPage: number;
  ownerNames: Readonly<Record<string, string>>;
  onPageChange: (newPage: number) => void;
  orgSlug: string;
}

function ownerLabel(
  value: FieldValue | undefined,
  ownerNames: Readonly<Record<string, string>>,
): string {
  if (typeof value === "string" && value !== "") {
    return ownerNames[value] ?? value;
  }
  if (value && typeof value === "object" && !Array.isArray(value) && "id" in value) {
    const id = typeof value.id === "string" ? value.id : "";
    const name = "name" in value && typeof value.name === "string" ? value.name : "";
    return (id && ownerNames[id]) || name || id || EMPTY_FIELD_DISPLAY;
  }
  return EMPTY_FIELD_DISPLAY;
}

export function AdvancedSearchNotesCard({
  moduleLabel,
  total,
  records,
  page,
  perPage,
  ownerNames,
  onPageChange,
  orgSlug,
}: AdvancedSearchNotesCardProps) {
  const orgFormat = useFormat();
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const startCount = total === 0 ? 0 : (page - 1) * perPage + 1;
  const endCount = Math.min(page * perPage, total);
  const hasPrev = page > 1;
  const hasNext = page * perPage < total;

  return (
    <section
      aria-label={t("recordUi.search.results", { module: moduleLabel })}
      className="mb-4 shrink-0 overflow-hidden rounded-md border border-panel-border bg-surface shadow-xs"
    >
      <div className="flex items-center justify-between border-b border-border bg-surface px-4 py-2.5">
        <div className="flex items-center gap-2">
          <h3 className="text-base font-semibold text-text">{moduleLabel}</h3>
          <span
            data-testid="module-count-Notes"
            className="inline-flex items-center justify-center rounded-full border border-border bg-surface-hover px-2 py-0.5 text-xs font-semibold text-text-muted"
          >
            {total}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-text-muted">
            {startCount} - {endCount}
          </span>
          <button
            type="button"
            aria-label={t("recordUi.search.previousPage", { module: moduleLabel })}
            disabled={!hasPrev}
            onClick={() => onPageChange(page - 1)}
            className="flex size-7 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-30"
          >
            <Icons.chevronLeft className="size-4" />
          </button>
          <button
            type="button"
            aria-label={t("recordUi.search.nextPage", { module: moduleLabel })}
            disabled={!hasNext}
            onClick={() => onPageChange(page + 1)}
            className="flex size-7 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-30"
          >
            <Icons.chevronRight className="size-4" />
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table
          className="w-full border-collapse text-left text-sm"
          aria-label={t("recordUi.search.recordsTable", { module: moduleLabel })}
        >
          <thead>
            <tr className="border-b border-border bg-surface-hover text-xs font-semibold text-text-muted">
              <th scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">
                {t("recordUi.search.noteTitle")}
              </th>
              <th scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">
                {t("recordUi.search.noteContent")}
              </th>
              <th scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">
                {t("recordUi.search.noteParent")}
              </th>
              <th scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">
                {t("recordUi.search.noteOwner")}
              </th>
              <th scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">
                {t("recordUi.search.modifiedTime")}
              </th>
            </tr>
          </thead>
          <tbody>
            {records.map((record) => {
              const title =
                typeof record.fields.Note_Title === "string" &&
                record.fields.Note_Title.trim() !== ""
                  ? record.fields.Note_Title
                  : EMPTY_FIELD_DISPLAY;
              const excerpt =
                formatNoteSearchExcerpt(record.fields.Note_Content) ?? EMPTY_FIELD_DISPLAY;
              const parentVal = record.fields.Parent_Id;
              const parentRef =
                parentVal &&
                typeof parentVal === "object" &&
                !Array.isArray(parentVal) &&
                "id" in parentVal &&
                typeof parentVal.id === "string"
                  ? (parentVal as { module?: string; id: string; name?: string })
                  : null;
              const parentModule = parentRef?.module ?? "";
              const parentScreen = parentModule ? moduleEntry(parentModule) : undefined;
              const parentName = parentRef?.name?.trim() || parentRef?.id || EMPTY_FIELD_DISPLAY;
              const parentModuleLabel = parentModule
                ? adapter.getModuleSingular(parentModule, parentScreen?.singularLabel)
                : "";
              const modifiedRaw = record.fields.Modified_Time;
              const modifiedText =
                typeof modifiedRaw === "string" && modifiedRaw !== ""
                  ? formatDateTime(modifiedRaw, orgFormat)
                  : EMPTY_FIELD_DISPLAY;

              return (
                <tr
                  key={record.id}
                  className="border-b border-border transition-colors hover:bg-surface-hover/80"
                >
                  <td className="px-3 py-2.5 font-medium text-text whitespace-nowrap">{title}</td>
                  <td className="max-w-md px-3 py-2.5 text-text">{excerpt}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {!parentRef ? (
                      EMPTY_FIELD_DISPLAY
                    ) : isRestrictedId(parentRef.id) ? (
                      <span className="text-text">{t("recordUi.form.noAccess")}</span>
                    ) : parentScreen ? (
                      <>
                        <Link
                          href={moduleRecordPath(orgSlug, parentScreen.tab, parentRef.id)}
                          className="font-semibold text-primary hover:underline"
                        >
                          {parentName}
                        </Link>
                        {parentModuleLabel ? (
                          <span className="ml-1.5 text-xs text-text-muted">
                            {parentModuleLabel}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <Link
                        href="#"
                        laterModule={resolveModuleLaterKey(parentModule)}
                        className="font-semibold text-primary hover:underline"
                      >
                        {parentName}
                      </Link>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-text">
                    {ownerLabel(record.fields.Owner, ownerNames)}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-text">{modifiedText}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
