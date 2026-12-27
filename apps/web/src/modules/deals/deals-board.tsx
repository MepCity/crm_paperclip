"use client";

import { ValidationError } from "@crm/core/errors";
import {
  type FormatOptions,
  formatCurrency,
  formatNumber,
  formatNumericDate,
  zonedDay,
} from "@crm/core/format";
import {
  type FieldDefinition,
  homeAmount,
  type KanbanView,
  type ModuleMetadata,
  type RecordData,
} from "@crm/core/records";
import { offeredOptions } from "@crm/core/records/field-dependencies";
import { PIPELINE_FIELD, pipelinesOf } from "@crm/core/records/pipelines";
import { isRestrictedId } from "@crm/core/records/restricted";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { useSelectedKanbanView } from "@/components/records/board/kanban-selection";
import { ModuleBoard } from "@/components/records/board/module-board";
import {
  type BoardCard,
  type BoardColumn,
  type BoardMoveResult,
  RecordBoard,
  type RecordBoardProps,
} from "@/components/records/board/record-board";
import { useBoardCards } from "@/components/records/board/use-board-cards";
import { useRecordConflict } from "@/components/records/conflict/use-record-conflict";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  type StageBarStage,
  StageChangeDialog,
  type StageChangeFormValues,
  StageChangeSubmitError,
} from "@/components/records/detail/stage-bar";
import { formatFieldValue } from "@/components/records/field-format";
import type { ModuleListBoardProps } from "@/components/records/list/module-list-screen";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { recordAllows, useModulePermission } from "@/lib/access";
import { invalidateModuleLists, useRecordSummary } from "@/lib/api/client/hooks";
import { useClientRecordService } from "@/lib/api/client/provider";
import { summarizeQueriesPrefix } from "@/lib/api/client/query-keys";
import { moduleCreatePath, moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { usePreference } from "@/lib/preferences";
import { combineCriteriaAnd } from "@/lib/records/filter-criteria";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import {
  amountCurrencyCode,
  currencySymbol,
  homeCurrencyCode,
  recordFormat,
} from "@/lib/records/record-format";
import { useCrmTranslate } from "../leads/crm-i18n";
import { DealCardActions } from "./deal-card-actions";
import { dealsBoardToolbar } from "./deals-kanban-toolbar";

export function buildOptimisticDealCard(card: BoardCard, targetColumn: BoardColumn): BoardCard {
  return {
    ...card,
    rows: card.rows.map((row, index) =>
      (row.fieldKey ?? (index === 1 ? "Stage" : "")) === "Stage"
        ? { ...row, text: targetColumn.label }
        : row,
    ),
  };
}

/** Stored values of the terminal stages (Closed Won, Closed Lost, Closed Lost to Competition). */
function closedStageKeys(
  options: readonly { storedValue: string; stage?: { category?: string } }[],
): ReadonlySet<string> {
  return new Set(options.filter((o) => o.stage?.category !== "Open").map((o) => o.storedValue));
}

/** Open stage = not a terminal stage; a Closing Date before today in the reader's zone is overdue. */
export function isOverdueClosingDate(
  closingDate: string,
  closedStage: boolean,
  now: Date,
  timeZone: string,
): boolean {
  if (closedStage) return false;
  const match = closingDate.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? (match[1] as string) < zonedDay(now, timeZone) : false;
}

/** Card fields of the seeded stage view; used until a saved view is available. */
export const DEFAULT_DEAL_CARD_FIELDS: readonly string[] = [
  "Deal_Name",
  "Stage",
  "Account_Name",
  "Owner",
  "Contact_Name",
  "Amount",
  "Closing_Date",
];

type DealCardRow = NonNullable<BoardCard["rows"]>[number];

const LOOKUP_MODULES: Readonly<Record<string, string>> = {
  Account_Name: "Accounts",
  Contact_Name: "Contacts",
};

function lookupRow(
  value: RecordData["fields"][string] | undefined,
  moduleName: string,
  orgSlug: string,
): DealCardRow | null {
  if (value && typeof value === "object" && "id" in value && value.id) {
    const name =
      "name" in value && typeof value.name === "string" && value.name.trim()
        ? value.name.trim()
        : String(value.id);
    if (isRestrictedId(value.id)) return { text: name };
    return { text: name, href: moduleRecordPath(orgSlug, moduleName, String(value.id)) };
  }
  if (typeof value === "string" && value.trim()) {
    return { text: value.trim(), href: moduleRecordPath(orgSlug, moduleName, value.trim()) };
  }
  return null;
}

export function buildDealCardRows(
  deal: RecordData,
  stageDisplayMap: Readonly<Record<string, string>>,
  ownerNames: Readonly<Record<string, string>>,
  orgSlug: string,
  options: {
    closedStages?: ReadonlySet<string>;
    now?: Date;
    /** Card field API names in display order; defaults to the seeded stage view. */
    fields?: readonly string[];
    fieldDefinitions?: readonly FieldDefinition[];
    format?: FormatOptions;
  } = {},
): readonly DealCardRow[] {
  const orgFormat = options.format ?? DEFAULT_FORMAT;
  const dealFormat = recordFormat(orgFormat, deal.fields);
  const rows: DealCardRow[] = [];
  const push = (fieldKey: string, row: Omit<DealCardRow, "fieldKey"> | null) => {
    if (row) rows.push({ ...row, fieldKey });
  };

  for (const key of options.fields ?? DEFAULT_DEAL_CARD_FIELDS) {
    const value = deal.fields[key];
    if (key === "Deal_Name") {
      const name = typeof value === "string" ? value.trim() : "";
      push(
        key,
        name
          ? { text: name, href: moduleRecordPath(orgSlug, "Deals", deal.id), strong: true }
          : null,
      );
    } else if (key === "Stage") {
      const stage = typeof value === "string" ? value.trim() : "";
      const text = stage ? (stageDisplayMap[stage] ?? stage) : "";
      push(key, text ? { text } : null);
    } else if (key in LOOKUP_MODULES) {
      push(key, lookupRow(value, LOOKUP_MODULES[key] as string, orgSlug));
    } else if (key === "Owner") {
      const ownerId = typeof value === "string" ? value.trim() : "";
      const text = ownerId ? (ownerNames[ownerId] ?? ownerId) : "";
      push(key, text ? { text } : null);
    } else if (key === "Amount") {
      push(
        key,
        typeof value === "number"
          ? { text: formatCurrency(value, amountCurrencyCode(dealFormat), orgFormat) }
          : null,
      );
    } else if (key === "Closing_Date") {
      const closingDate = typeof value === "string" ? value.trim() : "";
      const formatted = formatNumericDate(closingDate.slice(0, 10) || null, orgFormat);
      if (formatted) {
        const stageKey = typeof deal.fields.Stage === "string" ? deal.fields.Stage : "";
        const overdue = isOverdueClosingDate(
          closingDate,
          options.closedStages?.has(stageKey) ?? false,
          options.now ?? new Date(),
          orgFormat.timeZone,
        );
        push(key, overdue ? { text: formatted, tone: "danger" } : { text: formatted });
      }
    } else {
      const definition = options.fieldDefinitions?.find((f) => f.apiName === key);
      if (!definition || value === undefined) continue;
      const formatted = formatFieldValue(definition, value, ownerNames, dealFormat, {
        orgSlug,
      });
      if (formatted.kind === "text" || formatted.kind === "multiline") {
        push(key, { text: formatted.text });
      } else if (formatted.kind === "link") {
        push(key, { text: formatted.link.text, href: formatted.link.href });
      } else if (formatted.kind === "audit") {
        push(key, { text: formatted.name });
      }
    }
  }
  return rows;
}

/** Column total text for the summed field; `undefined` when the view has no Aggregate By. */
export function formatColumnTotal(
  sum: number,
  aggregateBy: string | null | undefined,
  fieldDefinitions: readonly FieldDefinition[],
  orgFormat: FormatOptions = DEFAULT_FORMAT,
): string | undefined {
  if (!aggregateBy) return undefined;
  const definition = fieldDefinitions.find((f) => f.apiName === aggregateBy);
  if (!definition || definition.dataType === "currency") {
    return formatCurrency(sum, homeCurrencyCode(orgFormat), orgFormat);
  }
  return formatNumber(sum, orgFormat);
}

export function buildDealsBoardProps(input: {
  records: readonly RecordData[];
  metadata: ModuleMetadata;
  orgSlug: string;
  ownerNames: Readonly<Record<string, string>>;
  format?: FormatOptions;
}): RecordBoardProps {
  const orgFormat = input.format ?? DEFAULT_FORMAT;
  const { records, metadata, orgSlug, ownerNames } = input;
  const stageField = metadata.fields.find((f) => f.apiName === "Stage");
  const stageOptions = stageField?.picklist ?? [];
  const closedStages = closedStageKeys(stageOptions);
  const stageDisplayMap: Record<string, string> = {};
  for (const opt of stageOptions) {
    stageDisplayMap[opt.storedValue] = opt.displayValue;
  }

  const columns: BoardColumn[] = stageOptions.map((opt) => {
    const stageRecords = records.filter((r) => r.fields.Stage === opt.storedValue);
    const sum = stageRecords.reduce(
      (total, r) =>
        total + (typeof r.fields.Amount === "number" ? homeAmount(r.fields, r.fields.Amount) : 0),
      0,
    );
    const cards: BoardCard[] = stageRecords.map((r) => ({
      id: r.id,
      rows: buildDealCardRows(r, stageDisplayMap, ownerNames, orgSlug, {
        closedStages,
        format: orgFormat,
      }),
    }));
    return {
      key: opt.storedValue,
      label: opt.displayValue,
      ...(opt.color ? { color: opt.color } : {}),
      count: stageRecords.length,
      percentage: `${opt.stage?.probability ?? 0}%`,
      totalText: formatCurrency(sum, homeCurrencyCode(orgFormat), orgFormat),
      cards,
    };
  });

  return {
    columns,
    toolbar: dealsBoardToolbar,
    buildOptimisticCard: buildOptimisticDealCard,
    createLabel: "Create Deal",
    onCreate: () => {},
    onMove: async () => {},
  };
}

interface PendingMoveState {
  cardId: string;
  deal: RecordData | undefined;
  fromKey: string;
  toKey: string;
  initialValues: StageChangeFormValues;
  showReasonForLoss: boolean;
  resolve: (result: BoardMoveResult) => void;
}

/** Stages have their own rules; a board by any other picklist is the shared one. */
export function DealsBoard(props: ModuleListBoardProps) {
  const { view } = useSelectedKanbanView("Deals");
  return view && view.categorizeBy !== "Stage" ? (
    <ModuleBoard {...props} />
  ) : (
    <StageBoard {...props} view={view} />
  );
}

function StageBoard({
  metadata,
  orgSlug,
  ownerNames,
  viewId,
  filters: listFilters,
  search,
  sort,
  perPage,
  conditions,
  selection,
  view: kanbanView,
}: ModuleListBoardProps & { view: KanbanView | undefined }) {
  const orgFormat = useFormat();
  const t = useCrmTranslate();
  const ui = useUiTranslations();
  const router = useRouter();
  const service = useClientRecordService();
  const { save, dialog } = useRecordConflict();
  const queryClient = useQueryClient();
  const [pendingMove, setPendingMove] = useState<PendingMoveState | null>(null);

  const stageField = metadata.fields.find((f) => f.apiName === "Stage");
  const pipelines = useMemo(() => pipelinesOf(metadata), [metadata]);
  const [chosen, setChosen] = usePreference("deals.board.pipeline", "");
  const pipeline =
    pipelines.find(({ value }) => value === chosen) ??
    pipelines.find(({ isDefault }) => isDefault) ??
    pipelines[0];
  const pipelineName = pipeline?.value;
  const stageOptions = useMemo(
    () =>
      (stageField &&
        offeredOptions(metadata.fieldDependencies, stageField, {
          [PIPELINE_FIELD]: pipelineName,
        })) ??
      [],
    [metadata.fieldDependencies, pipelineName, stageField],
  );
  const filters = useMemo(
    () =>
      pipelineName === undefined
        ? listFilters
        : combineCriteriaAnd([
            listFilters,
            { field: PIPELINE_FIELD, comparator: "equal", value: pipelineName },
          ]),
    [listFilters, pipelineName],
  );

  const stageDisplayMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const opt of stageOptions) {
      map[opt.storedValue] = opt.displayValue;
    }
    return map;
  }, [stageOptions]);

  const dialogStages: readonly StageBarStage[] = useMemo(
    () =>
      stageOptions.map((s) => ({
        label: s.displayValue,
        value: s.storedValue,
        kind:
          s.stage?.category === "Closed Won"
            ? "won"
            : s.stage?.category === "Closed Lost"
              ? "lost"
              : "open",
        stage: s.stage,
      })),
    [stageOptions],
  );

  const closedStages = useMemo(() => closedStageKeys(stageOptions), [stageOptions]);

  const reasonForLossOptions = useMemo(() => {
    const reasonField = metadata.fields.find((f) => f.apiName === "Reason_For_Loss__s");
    return (reasonField?.picklist ?? [])
      .filter((opt) => opt.storedValue !== "-None-")
      .map((opt) => ({ storedValue: opt.storedValue, displayValue: opt.displayValue }));
  }, [metadata.fields]);

  // Summarize query for stage header counts and sums
  const aggregateBy = kanbanView ? kanbanView.aggregateBy : "Amount";
  const cardFields = kanbanView?.fields ?? DEFAULT_DEAL_CARD_FIELDS;
  const summaryQuery = useMemo(
    () => ({
      viewId,
      ...(filters ? { filters } : {}),
      ...(search ? { search } : {}),
      ...conditions,
      groupBy: "Stage",
      ...(aggregateBy ? { sum: aggregateBy } : {}),
    }),
    [aggregateBy, conditions, filters, search, viewId],
  );
  const summary = useRecordSummary("Deals", summaryQuery, { enabled: Boolean(viewId) });

  const summaryMap = useMemo(() => {
    const map = new Map<string, { count: number; sum: number | null }>();
    for (const item of summary.data ?? []) {
      if (item.value !== null) {
        map.set(item.value, { count: item.count, sum: item.sum });
      }
    }
    return map;
  }, [summary.data]);

  const {
    cards: stageCards,
    overdueIds,
    loading: cardsLoading,
  } = useBoardCards({
    module: "Deals",
    orgSlug,
    query: {
      viewId,
      perPage,
      ...(filters ? { filters } : {}),
      ...(sort ? { sort } : {}),
      ...(search ? { search } : {}),
      ...conditions,
    },
    columns: stageOptions.map((stage) => ({
      key: stage.storedValue,
      criteria: { field: "Stage", comparator: "equal", value: stage.storedValue },
    })),
    enabled: Boolean(viewId),
  });
  const mayCreate = useModulePermission("Deals", "create");
  const mayEdit = useModulePermission("Deals", "edit");

  const columns = useMemo((): readonly BoardColumn[] => {
    return stageOptions.map((stage) => {
      const own = stageCards.get(stage.storedValue);
      const records = own?.records ?? [];
      const summaryItem = summaryMap.get(stage.storedValue);
      const count = summaryItem?.count ?? records.length;
      const sum = summaryItem?.sum ?? 0;

      const cards: BoardCard[] = records.map((deal) => ({
        id: deal.id,
        locked: !mayEdit || !recordAllows(deal.$access, "edit"),
        rows: buildDealCardRows(deal, stageDisplayMap, ownerNames, orgSlug, {
          closedStages,
          fields: cardFields,
          fieldDefinitions: metadata.fields,
          format: orgFormat,
        }),
        actions: (
          <DealCardActions orgSlug={orgSlug} deal={deal} overdue={overdueIds.has(deal.id)} />
        ),
      }));

      return {
        key: stage.storedValue,
        label: stage.displayValue,
        ...(stage.color ? { color: stage.color } : {}),
        count,
        percentage: `${stage.stage?.probability ?? 0}%`,
        totalText: formatColumnTotal(sum ?? 0, aggregateBy, metadata.fields, orgFormat),
        ...(own?.showMore ? { onShowMore: own.showMore } : {}),
        cards,
      };
    });
  }, [
    stageOptions,
    stageCards,
    overdueIds,
    mayEdit,
    summaryMap,
    stageDisplayMap,
    ownerNames,
    orgSlug,
    closedStages,
    cardFields,
    aggregateBy,
    metadata.fields,
    orgFormat,
  ]);

  const handleCreate = useCallback(
    (stageKey: string) => {
      writeRecordCreatePrefill(orgSlug, {
        module: "Deals",
        fields: { ...(pipelineName ? { [PIPELINE_FIELD]: pipelineName } : {}), Stage: stageKey },
      });
      router.push(`${moduleCreatePath(orgSlug, "Deals")}?Stage=${encodeURIComponent(stageKey)}`);
    },
    [orgSlug, pipelineName, router],
  );

  const handleMove = useCallback(
    async (cardId: string, fromKey: string, toKey: string): Promise<BoardMoveResult> => {
      const targetStage = stageOptions.find((s) => s.storedValue === toKey);
      if (!targetStage) return "cancelled";

      // Look up card's deal data across stage queries
      let deal: RecordData | undefined;
      for (const { records } of stageCards.values()) {
        deal = records.find((r) => r.id === cardId);
        if (deal) break;
      }

      if (targetStage.stage?.category === "Open") {
        try {
          const saved = await save(
            { Stage: toKey },
            { Stage: fromKey },
            metadata.fields,
            (input, seen) => service.update("Deals", cardId, input, { seen }),
          );
          if (!saved) return "cancelled";
          invalidateModuleLists(queryClient, orgSlug, "Deals", cardId);
          void queryClient.invalidateQueries({
            queryKey: summarizeQueriesPrefix(orgSlug, "Deals"),
          });
          const stage = saved.fields.Stage;
          return stage === toKey
            ? "moved"
            : typeof stage === "string"
              ? { to: stage }
              : "cancelled";
        } catch (error) {
          toast({
            variant: "danger",
            title: t("crm.deals.updateFailed"),
            message: error instanceof Error ? error.message : t("crm.deals.stageUpdateFailed"),
          });
          return "cancelled";
        }
      }

      // Target stage is Closed Won or Closed Lost -> open Verify Details modal
      const isLost = targetStage.stage?.category === "Closed Lost";
      return new Promise<BoardMoveResult>((resolve) => {
        setPendingMove({
          cardId,
          deal,
          fromKey,
          toKey,
          initialValues: {
            amount: typeof deal?.fields.Amount === "number" ? deal.fields.Amount : null,
            closingDate:
              typeof deal?.fields.Closing_Date === "string" ? deal.fields.Closing_Date : "",
            stage: toKey,
            reasonForLoss:
              isLost && typeof deal?.fields.Reason_For_Loss__s === "string"
                ? deal.fields.Reason_For_Loss__s
                : null,
          },
          showReasonForLoss: isLost,
          resolve,
        });
      });
    },
    [metadata.fields, orgSlug, queryClient, save, service, stageOptions, stageCards, t],
  );

  const handleDialogSubmit = useCallback(
    async (values: StageChangeFormValues) => {
      if (!pendingMove) return;
      const targetStage = stageOptions.find((s) => s.storedValue === values.stage);
      const isLost = targetStage?.stage?.category === "Closed Lost";
      try {
        const saved = await save(
          {
            Stage: values.stage,
            Amount: values.amount,
            Closing_Date: values.closingDate,
            ...(isLost
              ? { Reason_For_Loss__s: values.reasonForLoss }
              : { Reason_For_Loss__s: null }),
          },
          { ...pendingMove.deal?.fields, Stage: pendingMove.fromKey },
          metadata.fields,
          (input, seen) => service.update("Deals", pendingMove.cardId, input, { seen }),
        );
        if (!saved) return false as const;
        invalidateModuleLists(queryClient, orgSlug, "Deals", pendingMove.cardId);
        void queryClient.invalidateQueries({
          queryKey: summarizeQueriesPrefix(orgSlug, "Deals"),
        });
        const stage = saved.fields.Stage;
        pendingMove.resolve(
          stage === pendingMove.toKey
            ? "moved"
            : typeof stage === "string"
              ? { to: stage }
              : "cancelled",
        );
        setPendingMove(null);
      } catch (error) {
        if (error instanceof ValidationError) {
          throw new StageChangeSubmitError({
            amount: error.fieldErrors.Amount?.[0],
            closingDate: error.fieldErrors.Closing_Date?.[0],
            stage: error.fieldErrors.Stage?.[0],
            reasonForLoss: error.fieldErrors.Reason_For_Loss__s?.[0],
          });
        }
        pendingMove.resolve("cancelled");
        setPendingMove(null);
        toast({
          variant: "danger",
          title: t("crm.deals.updateFailed"),
          message: error instanceof Error ? error.message : t("crm.deals.dealUpdateFailed"),
        });
      }
    },
    [metadata.fields, orgSlug, pendingMove, queryClient, save, service, stageOptions, t],
  );

  const handleDialogCancel = useCallback(() => {
    if (pendingMove) {
      pendingMove.resolve("cancelled");
      setPendingMove(null);
    }
  }, [pendingMove]);

  const isLoading = summary.isLoading || cardsLoading;

  return (
    <>
      {pipelines.length ? (
        <label className="mb-2 flex items-center gap-2 text-sm text-text">
          {ui("settings.pipelines.choose")}
          <select
            className={controlClass}
            value={pipelineName}
            onChange={(event) => setChosen(event.target.value)}
          >
            {pipelines.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <RecordBoard
        columns={columns}
        createLabel="Create Deal"
        onCreate={mayCreate ? handleCreate : undefined}
        selection={selection}
        onMove={handleMove}
        buildOptimisticCard={buildOptimisticDealCard}
        loading={isLoading}
        headerStyle={kanbanView?.headerStyle}
      />
      {dialog}
      {pendingMove ? (
        <StageChangeDialog
          isOpen
          onOpenChange={(open) => {
            if (!open) handleDialogCancel();
          }}
          stages={dialogStages}
          initialValues={pendingMove.initialValues}
          reasonForLossOptions={reasonForLossOptions}
          showReasonForLoss={pendingMove.showReasonForLoss}
          onSubmit={handleDialogSubmit}
          currencyPrefix={currencySymbol(orgFormat, pendingMove.deal?.fields)}
        />
      ) : null}
    </>
  );
}
