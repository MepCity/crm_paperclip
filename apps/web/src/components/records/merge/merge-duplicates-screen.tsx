"use client";

import { ForbiddenError } from "@crm/core/errors";
import type { ModuleApiName, RecordData, RecordId } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import {
  useMergeRecords,
  useModule,
  useRecord,
  useRecordList,
  useUserNames,
  useViews,
} from "@/lib/api/client/hooks";
import { useClientRecordService } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import type { ModuleScreenDefinition } from "@/modules/types";
import {
  MergeComparison,
  MergeComparisonHeaderActions,
  MergeComparisonInfoButton,
} from "./merge-comparison";
import { resolveMatchingTableColumns, resolveMergeCriterionFields } from "./merge-config";
import {
  buildMergeSearchCriteria,
  comparatorForField,
  fieldValueToCriterionString,
  initialCriterionRows,
  isInClosedStage,
  type MergeCriterionRow,
  type MergeGroupOperator,
  withOpenStages,
} from "./merge-criteria";
import { buildMergeSources, defaultFieldChoices, fieldValueKey } from "./merge-field-selection";
import { MergeMatchingTable } from "./merge-matching-table";
import "@/components/parts.css";

const LIST_PAGE_SIZE = 30;
const MAX_SELECTED = 3;
const MAX_CRITERIA = 6;

type Step = "search" | "compare";

export type MergeDuplicatesScreenProps = {
  orgSlug: string;
  recordId: RecordId;
  definition: ModuleScreenDefinition;
  paths: {
    record: (orgSlug: string, module: ModuleApiName, recordId: RecordId) => string;
    defaultList: (orgSlug: string, module: ModuleApiName) => string;
  };
};

export function MergeDuplicatesScreen({
  orgSlug,
  recordId,
  definition,
  paths,
}: MergeDuplicatesScreenProps) {
  const t = useUiTranslations();
  const metadataDisplay = useMetadataDisplayAdapter();
  const orgFormat = useFormat();
  const module = definition.apiName;
  const mergeDefinition = definition.merge;
  const router = useRouter();
  const recordService = useClientRecordService();
  const moduleQuery = useModule(module);
  const sourceQuery = useRecord(module, recordId);
  const viewsQuery = useViews(module);
  const mergeMutation = useMergeRecords(module);

  const [step, setStep] = useState<Step>("search");
  const criteriaId = useId();
  const [criteriaOpen, setCriteriaOpen] = useState(true);
  const [groupOperator, setGroupOperator] = useState<MergeGroupOperator>("and");
  const [criteriaRows, setCriteriaRows] = useState<MergeCriterionRow[]>([]);
  const [searchPage, setSearchPage] = useState(1);
  const [hasSearched, setHasSearched] = useState(false);
  const [appliedCriteria, setAppliedCriteria] = useState<ReturnType<
    typeof buildMergeSearchCriteria
  > | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<RecordId>>(() => new Set([recordId]));
  const [compareRecords, setCompareRecords] = useState<readonly RecordData[]>([]);
  const [masterId, setMasterId] = useState<RecordId>(recordId);
  const [fieldChoices, setFieldChoices] = useState<Record<string, RecordId>>({});
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [compareLoadError, setCompareLoadError] = useState<string | null>(null);
  const [selectedRecordCache, setSelectedRecordCache] = useState<Map<RecordId, RecordData>>(
    () => new Map(),
  );

  const defaultViewId = viewsQuery.data?.find((view) => view.isDefault)?.id ?? "";
  const criterionFields = useMemo(
    () =>
      moduleQuery.data && mergeDefinition
        ? resolveMergeCriterionFields(mergeDefinition, moduleQuery.data.fields)
        : [],
    [mergeDefinition, moduleQuery.data],
  );

  useEffect(() => {
    if (!sourceQuery.data) return;
    setSelectedRecordCache((current) => {
      const next = new Map(current);
      next.set(recordId, sourceQuery.data);
      return next;
    });
  }, [sourceQuery.data, recordId]);

  useEffect(() => {
    if (!sourceQuery.data || criterionFields.length === 0) return;
    setCriteriaRows(
      initialCriterionRows(
        criterionFields.filter((field) => !field.custom),
        sourceQuery.data,
        orgFormat,
      ),
    );
  }, [sourceQuery.data, criterionFields, orgFormat]);

  const listQuery = useMemo(
    () => ({
      viewId: defaultViewId,
      page: searchPage,
      perPage: LIST_PAGE_SIZE,
      filters: appliedCriteria ?? undefined,
    }),
    [defaultViewId, searchPage, appliedCriteria],
  );

  const listQueryEnabled =
    Boolean(defaultViewId) && hasSearched && Boolean(mergeDefinition) && criterionFields.length > 0;
  const listResult = useRecordList(module, listQuery, { enabled: listQueryEnabled });

  const matchingColumns = useMemo(
    () =>
      moduleQuery.data && mergeDefinition
        ? resolveMatchingTableColumns(mergeDefinition, moduleQuery.data.fields)
        : [],
    [mergeDefinition, moduleQuery.data],
  );

  const ownerNames = useUserNames();
  const displayFields = useMemo(
    () =>
      (moduleQuery.data?.fields ?? []).map((field) => metadataDisplay.adaptField(module, field)),
    [moduleQuery.data?.fields, metadataDisplay, module],
  );
  const displayMatchingColumns = useMemo(
    () => matchingColumns.map((field) => metadataDisplay.adaptField(module, field)),
    [matchingColumns, metadataDisplay, module],
  );

  const displayRecords = useMemo(() => {
    const source = sourceQuery.data;
    if (!hasSearched) return source ? [source] : [];
    const rows = listResult.data?.records ?? [];
    if (!source) return rows;
    const merged = new Map(rows.map((row) => [row.id, row]));
    merged.set(source.id, source);
    return [...merged.values()];
  }, [listResult.data?.records, sourceQuery.data, hasSearched]);

  const selectedCount = selectedIds.size;
  const canProceed = selectedCount === 2 || selectedCount === 3;

  const runSearch = useCallback(() => {
    if (!mergeDefinition || criterionFields.length === 0) return;
    const criteria = buildMergeSearchCriteria(
      criteriaRows,
      groupOperator,
      criterionFields,
      orgFormat,
    );
    setAppliedCriteria(
      mergeDefinition.openStagesOnly
        ? withOpenStages(criteria, moduleQuery.data?.fields ?? [])
        : criteria,
    );
    setHasSearched(true);
    setSearchPage(1);
    setSelectedIds(new Set([recordId]));
    setSelectedRecordCache(sourceQuery.data ? new Map([[recordId, sourceQuery.data]]) : new Map());
    setCompareLoadError(null);
  }, [
    criteriaRows,
    groupOperator,
    recordId,
    mergeDefinition,
    criterionFields,
    orgFormat,
    sourceQuery.data,
    moduleQuery.data?.fields,
  ]);

  const toggleRow = useCallback(
    (id: RecordId, checked: boolean) => {
      setCompareLoadError(null);
      setSelectedIds((current) => {
        const next = new Set(current);
        if (checked) {
          if (next.size >= MAX_SELECTED) return next;
          next.add(id);
        } else if (id !== recordId) {
          next.delete(id);
        }
        return next;
      });
      if (checked) {
        const row = displayRecords.find((item) => item.id === id);
        if (row) {
          setSelectedRecordCache((current) => {
            const next = new Map(current);
            next.set(id, row);
            return next;
          });
        }
      } else if (id !== recordId) {
        setSelectedRecordCache((current) => {
          const next = new Map(current);
          next.delete(id);
          return next;
        });
      }
    },
    [recordId, displayRecords],
  );

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set([recordId]));
    setSelectedRecordCache(sourceQuery.data ? new Map([[recordId, sourceQuery.data]]) : new Map());
    setCompareLoadError(null);
  }, [recordId, sourceQuery.data]);

  const goToCompare = useCallback(async () => {
    setCompareLoadError(null);
    const ids = [...selectedIds];
    const byId = new Map<RecordId, RecordData>();
    const missingIds: RecordId[] = [];
    for (const id of ids) {
      const cached = selectedRecordCache.get(id);
      if (cached) byId.set(id, cached);
      else missingIds.push(id);
    }
    try {
      for (const id of missingIds) {
        const row = await recordService.get(module, id);
        byId.set(id, row);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t("recordTools.merge.loadSelectedFailed");
      setCompareLoadError(message);
      return;
    }
    const records = ids
      .map((id) => byId.get(id))
      .filter((row): row is RecordData => row !== undefined);
    if (records.length < 2) {
      setCompareLoadError(t("recordTools.merge.loadSelectedFailed"));
      return;
    }
    setCompareRecords(records);
    setMasterId(recordId);
    const fields = moduleQuery.data?.fields ?? [];
    setFieldChoices(defaultFieldChoices(fields, records, recordId, mergeDefinition?.fixedFields));
    setConflictsOnly(false);
    setStep("compare");
  }, [
    selectedIds,
    selectedRecordCache,
    recordService,
    module,
    recordId,
    moduleQuery.data?.fields,
    mergeDefinition?.fixedFields,
    t,
  ]);

  const duplicateIds = useMemo(
    () => [...selectedIds].filter((id) => id !== masterId),
    [selectedIds, masterId],
  );

  const confirmMerge = useCallback(async () => {
    setMergeError(null);
    const fields = moduleQuery.data?.fields ?? [];
    const sources = buildMergeSources(
      fields,
      compareRecords,
      fieldChoices,
      masterId,
      mergeDefinition?.fixedFields,
    );
    try {
      const merged = await mergeMutation.mutateAsync({
        masterId,
        duplicateIds,
        values: {},
        sources,
      });
      setConfirmOpen(false);
      toast({
        variant: "success",
        title: t("recordTools.merge.successTitle"),
        message: t("recordTools.merge.successMessage"),
      });
      router.push(paths.record(orgSlug, module, merged.id));
    } catch (error) {
      const message =
        error instanceof ForbiddenError
          ? t("recordTools.merge.noPermission")
          : error instanceof Error
            ? error.message
            : t("recordTools.merge.failed");
      setMergeError(message);
      toast({ variant: "danger", title: t("recordTools.merge.failedTitle"), message });
      throw error;
    }
  }, [
    moduleQuery.data?.fields,
    mergeDefinition?.fixedFields,
    compareRecords,
    fieldChoices,
    mergeMutation,
    masterId,
    duplicateIds,
    router,
    paths,
    orgSlug,
    module,
    t,
  ]);

  const selectAllFromRecord = useCallback(
    (sourceId: RecordId) => {
      const fields = moduleQuery.data?.fields ?? [];
      const next: Record<string, RecordId> = { ...fieldChoices };
      for (const field of fields) {
        if (field.readOnly) continue;
        const value = compareRecords.find((record) => record.id === sourceId)?.fields[
          field.apiName
        ];
        if (fieldValueKey(value) !== "") next[field.apiName] = sourceId;
      }
      setFieldChoices(next);
      setMasterId(sourceId);
    },
    [moduleQuery.data?.fields, fieldChoices, compareRecords],
  );

  if (moduleQuery.isLoading || sourceQuery.isLoading || viewsQuery.isLoading) {
    return <div className="merge-duplicates-loading p-6" aria-busy="true" />;
  }
  if (!moduleQuery.data || !sourceQuery.data) {
    return <div className="p-6 text-md text-text">{t("recordTools.merge.recordNotFound")}</div>;
  }

  if (!mergeDefinition) {
    return <div className="p-6 text-md text-text">{t("recordTools.merge.notAvailable")}</div>;
  }

  if (
    mergeDefinition.openStagesOnly &&
    isInClosedStage(moduleQuery.data.fields, sourceQuery.data)
  ) {
    return <div className="p-6 text-md text-text">{t("recordTools.merge.closedRecord")}</div>;
  }

  const displayNameField = definition.list.linkField;
  const detailHref = paths.record(orgSlug, module, recordId);

  if (step === "compare") {
    return (
      <div className="merge-duplicates flex h-full min-h-0 flex-col" data-merge-step="compare">
        <header className="flex items-center justify-between border-b border-panel-border px-6 py-4">
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold text-text">
              {t("recordTools.merge.confirmTitle")}
            </h1>
            <MergeComparisonInfoButton />
          </div>
          <MergeComparisonHeaderActions
            onCancel={() => router.push(detailHref)}
            onMerge={() => {
              setMergeError(null);
              setConfirmOpen(true);
            }}
            busy={mergeMutation.isPending}
          />
        </header>
        <div className="min-h-0 flex-1 overflow-hidden p-6">
          <MergeComparison
            records={compareRecords}
            fields={displayFields}
            masterId={masterId}
            fieldChoices={fieldChoices}
            conflictsOnly={conflictsOnly}
            ownerNames={ownerNames}
            format={orgFormat}
            displayNameField={displayNameField}
            fixedFields={mergeDefinition.fixedFields}
            onMasterChange={setMasterId}
            onFieldChoiceChange={(fieldApiName, id) =>
              setFieldChoices((current) => ({ ...current, [fieldApiName]: id }))
            }
            onSelectAllFromRecord={selectAllFromRecord}
            onConflictsOnlyChange={setConflictsOnly}
          />
        </div>
        {confirmOpen ? (
          <ConfirmDialog
            isOpen
            onOpenChange={(open) => {
              if (!open && !mergeMutation.isPending) setConfirmOpen(false);
            }}
            title={t("recordTools.merge.confirmTitle")}
            message={t("recordTools.merge.confirmMessage")}
            confirmLabel={t("recordTools.merge.merge")}
            cancelLabel={t("common.actions.cancel")}
            tone="danger"
            busy={mergeMutation.isPending}
            errorMessage={mergeError}
            onConfirm={confirmMerge}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="merge-duplicates flex h-full min-h-0 flex-col bg-bg" data-merge-step="search">
      <header className="flex items-center gap-3 border-b border-panel-border bg-surface px-6 py-4">
        <Link
          href={detailHref}
          variant="icon"
          className="size-8 shrink-0"
          aria-label={t("common.actions.back")}
        >
          <Icons.arrowLeft aria-hidden className="size-4" />
        </Link>
        <h1 className="text-(length:--text-merge-page-title) font-semibold text-text">
          {t("recordTools.merge.searchTitle")}
        </h1>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-6">
        <section
          className="merge-criteria mb-4 rounded-lg bg-surface p-4 sm:p-6"
          aria-label={t("recordTools.merge.searchCriteriaRegion")}
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 className="text-md font-semibold text-text">
              {t("recordTools.merge.searchCriteria")}
            </h2>
            <div hidden={!criteriaOpen} className="merge-criteria-match">
              <Select
                label={t("recordTools.merge.searchCriteria")}
                hideLabel
                selectedKey={groupOperator}
                onSelectionChange={(key) => {
                  if (key === "and" || key === "or") setGroupOperator(key);
                }}
                items={[
                  { id: "and", label: t("recordTools.merge.matchAll") },
                  { id: "or", label: t("recordTools.merge.matchAny") },
                ]}
              >
                {(item) => <SelectItem id={item.id}>{item.label}</SelectItem>}
              </Select>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="ms-auto gap-2 text-primary!"
              aria-expanded={criteriaOpen}
              aria-controls={criteriaId}
              onPress={() => setCriteriaOpen((open) => !open)}
            >
              {t(
                criteriaOpen ? "recordTools.merge.hideCriteria" : "recordTools.merge.showCriteria",
              )}
              {criteriaOpen ? (
                <Icons.chevronUp aria-hidden className="size-4" />
              ) : (
                <Icons.chevronDown aria-hidden className="size-4" />
              )}
            </Button>
          </div>
          <div id={criteriaId} hidden={!criteriaOpen}>
            <ol className="mt-4">
              {criteriaRows.map((row, index) => {
                const field =
                  criterionFields.find((item) => item.apiName === row.fieldApiName) ??
                  criterionFields[index];
                if (!field) return null;
                return (
                  <li key={row.id} className="merge-criterion">
                    {index > 0 && (
                      <span className="merge-criterion-join">
                        {t(
                          groupOperator === "and"
                            ? "recordTools.merge.and"
                            : "recordTools.merge.or",
                        )}
                      </span>
                    )}
                    <div className="merge-criterion-controls">
                      <span className="merge-criterion-number" aria-hidden="true">
                        {index + 1}
                      </span>
                      <Select
                        label={metadataDisplay.getFieldLabel(module, field)}
                        hideLabel
                        selectedKey={row.fieldApiName}
                        onSelectionChange={(key) => {
                          if (typeof key !== "string") return;
                          const nextField = criterionFields.find((item) => item.apiName === key);
                          if (!nextField) return;
                          setCriteriaRows((rows) =>
                            rows.map((item) =>
                              item.id === row.id
                                ? {
                                    ...item,
                                    fieldApiName: key,
                                    comparator: comparatorForField(nextField),
                                    value: fieldValueToCriterionString(
                                      sourceQuery.data.fields[key],
                                      nextField,
                                      orgFormat,
                                    ),
                                  }
                                : item,
                            ),
                          );
                        }}
                        items={criterionFields.map((item) => ({
                          id: item.apiName,
                          label: metadataDisplay.getFieldLabel(module, item),
                        }))}
                      >
                        {(item) => <SelectItem id={item.id}>{item.label}</SelectItem>}
                      </Select>
                      <Select
                        label={t("recordTools.merge.operator")}
                        hideLabel
                        selectedKey={row.comparator}
                        onSelectionChange={(key) => {
                          if (key !== "contains" && key !== "equal") return;
                          setCriteriaRows((rows) =>
                            rows.map((item) =>
                              item.id === row.id ? { ...item, comparator: key } : item,
                            ),
                          );
                        }}
                        items={[
                          { id: "contains", label: t("criteria.operators.contains") },
                          { id: "equal", label: t("recordTools.merge.equals") },
                        ]}
                      >
                        {(item) => <SelectItem id={item.id}>{item.label}</SelectItem>}
                      </Select>
                      <TextField
                        label={t("recordTools.merge.valueField")}
                        hideLabel
                        value={row.value}
                        onChange={(value) =>
                          setCriteriaRows((rows) =>
                            rows.map((item) => (item.id === row.id ? { ...item, value } : item)),
                          )
                        }
                      />
                      <Button
                        variant="icon"
                        size="compact"
                        className="merge-criterion-remove"
                        aria-label={t("recordTools.merge.removeCriterion")}
                        onPress={() =>
                          setCriteriaRows((rows) => rows.filter((item) => item.id !== row.id))
                        }
                      >
                        <Icons.minus aria-hidden className="size-4" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="icon"
                size="compact"
                aria-label={t("recordTools.merge.addCriterion")}
                isDisabled={criteriaRows.length >= MAX_CRITERIA}
                onPress={() => {
                  const unused = criterionFields.find(
                    (field) => !criteriaRows.some((row) => row.fieldApiName === field.apiName),
                  );
                  if (!unused) return;
                  setCriteriaRows((rows) => [
                    ...rows,
                    {
                      id: `criterion-${unused.apiName}`,
                      fieldApiName: unused.apiName,
                      comparator: comparatorForField(unused),
                      value: fieldValueToCriterionString(
                        sourceQuery.data.fields[unused.apiName],
                        unused,
                        orgFormat,
                      ),
                    },
                  ]);
                }}
              >
                <Icons.plus aria-hidden className="size-4" />
              </Button>
              <Button
                variant="primary"
                onPress={runSearch}
                aria-label={t("common.actions.search")}
                isDisabled={criterionFields.length === 0}
              >
                {t("common.actions.search")}
              </Button>
            </div>
          </div>
        </section>

        <section
          className="rounded-lg bg-surface p-4 sm:p-6"
          aria-label={t("recordTools.merge.matchingRecords")}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-text">
              {t("recordTools.merge.selectedCount", { count: selectedCount })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Link href="#clear" variant="body" onPress={clearSelection}>
                {t("records.list.clear")}
              </Link>
              <Button variant="primary" isDisabled={!canProceed} onPress={() => void goToCompare()}>
                {t("records.list.next")}
              </Button>
              {compareLoadError ? (
                <p className="text-sm text-danger" role="alert">
                  {compareLoadError}
                </p>
              ) : null}
              <Button
                variant="icon"
                size="compact"
                aria-label={t("recordTools.merge.previousPage")}
                isDisabled={searchPage <= 1}
                onPress={() => setSearchPage((page) => Math.max(1, page - 1))}
              >
                <Icons.chevronLeft aria-hidden className="size-4" />
              </Button>
              <Button
                variant="icon"
                size="compact"
                aria-label={t("recordTools.merge.nextPage")}
                isDisabled={!listResult.data?.moreRecords}
                onPress={() => setSearchPage((page) => page + 1)}
              >
                <Icons.chevronRight aria-hidden className="size-4" />
              </Button>
            </div>
          </div>
          <MergeMatchingTable
            records={displayRecords}
            columns={displayMatchingColumns}
            linkField={displayNameField}
            selectedIds={selectedIds}
            anchorId={recordId}
            maxSelected={MAX_SELECTED}
            ownerNames={ownerNames}
            format={orgFormat}
            emptyMessage={t("records.lookup.noResults")}
            onToggle={toggleRow}
          />
        </section>
      </div>
      <footer className="border-t border-panel-border px-6 py-3">
        <Button variant="secondary" onPress={() => router.push(detailHref)}>
          {t("common.actions.cancel")}
        </Button>
      </footer>
    </div>
  );
}
