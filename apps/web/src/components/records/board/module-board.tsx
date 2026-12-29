"use client";

import type { FormatOptions } from "@crm/core/format";
import { formatCurrency, formatNumber } from "@crm/core/format";
import type { FieldDefinition, KanbanView, PicklistOption, RecordData } from "@crm/core/records";
import { isActivityParent } from "@crm/core/records/activities";
import { sumAmounts } from "@crm/core/records/decimal";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { useRecordConflict } from "@/components/records/conflict/use-record-conflict";
import { formatFieldValue } from "@/components/records/field-format";
import type { ModuleListBoardProps } from "@/components/records/list/module-list-screen";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { recordAllows, useModulePermission, useToolPermission } from "@/lib/access";
import { invalidateModuleLists, useRecordSummary } from "@/lib/api/client/hooks";
import { useClientRecordService } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { RELATED_TO_PARENTS } from "@/lib/records/parent-activities";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import { homeCurrencyCode, recordFormat } from "@/lib/records/record-format";
import { BoardCardActions } from "./board-card-actions";
import { useSelectedKanbanView } from "./kanban-selection";
import { KanbanViewDialog, kanbanGroupFields } from "./kanban-view-dialog";
import {
  type BoardCard,
  type BoardColumn,
  type BoardMoveResult,
  RecordBoard,
} from "./record-board";
import { useBoardCards } from "./use-board-cards";

/** Records without a value stand in a column of their own; no option is stored like this. */
const UNACCOUNTED = "\u0000none";
/** The option that stands for "no value"; its records are unaccounted too. */
const NONE_OPTION = "-None-";
const columnOf = (value: string | null) =>
  value === null || value === NONE_OPTION ? UNACCOUNTED : value;

type CardRow = BoardCard["rows"][number];

/** The lines of a card: the chosen fields of the record that have a value, without labels. */
export function buildCardRows(
  record: RecordData,
  names: readonly string[],
  fields: ReadonlyMap<string, FieldDefinition>,
  context: {
    linkField: string;
    href: string;
    ownerNames: Readonly<Record<string, string>>;
    format: FormatOptions;
    orgSlug: string;
  },
): CardRow[] {
  const format = recordFormat(context.format, record.fields);
  return names.flatMap((name): CardRow[] => {
    const field = fields.get(name);
    const value = record.fields[name];
    if (name === context.linkField) {
      const text = typeof value === "string" ? value.trim() : "";
      return [{ text: text || record.id, href: context.href, strong: true, fieldKey: name }];
    }
    if (!field || value === undefined || value === null) return [];
    const shown = formatFieldValue(field, value, context.ownerNames, format, {
      orgSlug: context.orgSlug,
    });
    if (shown.kind === "empty") return [];
    if (shown.kind === "link")
      return [
        shown.link.href === "#"
          ? { text: shown.link.text, fieldKey: name }
          : { text: shown.link.text, href: shown.link.href, fieldKey: name },
      ];
    return [{ text: shown.kind === "audit" ? shown.name : shown.text, fieldKey: name }];
  });
}

/** The Kanban presentation of any module, drawn from its saved Kanban views. */
export function ModuleBoard(props: ModuleListBoardProps) {
  const t = useUiTranslations();
  const { view, loaded, select } = useSelectedKanbanView(props.metadata.apiName);
  const mayManage = useToolPermission("manageViews");
  const field = props.metadata.fields.find((item) => item.apiName === view?.categorizeBy);
  if (!loaded) return null;
  if (kanbanGroupFields(props.metadata.fields).length === 0)
    return <p className="p-6 text-md text-text-muted">{t("records.kanban.noFields")}</p>;
  // The first board of a module starts by describing it, as in the reference CRM.
  if (!view || !field)
    return mayManage ? (
      <KanbanViewDialog
        module={props.metadata.apiName}
        linkField={props.linkField}
        onSaved={(saved) => select(saved.id)}
        onCancel={props.onExit}
      />
    ) : (
      <p className="p-6 text-md text-text-muted">{t("records.kanban.noViews")}</p>
    );
  return <CategorizedBoard {...props} view={view} field={field} />;
}

function CategorizedBoard({
  metadata,
  orgSlug,
  ownerNames,
  viewId,
  filters,
  search,
  sort,
  perPage,
  conditions,
  linkField,
  recordHref,
  createHref,
  createLabel,
  selection,
  view,
  field,
}: ModuleListBoardProps & { view: KanbanView; field: FieldDefinition }) {
  const t = useUiTranslations();
  const module = metadata.apiName;
  const format = useFormat();
  const router = useRouter();
  const service = useClientRecordService();
  const conflict = useRecordConflict();
  const queryClient = useQueryClient();
  const mayCreate = useModulePermission(module, "create");
  const mayEdit = useModulePermission(module, "edit") && !field.readOnly;
  const fields = useMemo(
    () => new Map(metadata.fields.map((item) => [item.apiName, item])),
    [metadata.fields],
  );
  const aggregate = view.aggregateBy ? fields.get(view.aggregateBy) : undefined;
  const summed = aggregate && aggregate.dataType !== "bigint" ? aggregate : undefined;
  const scope = useMemo(
    () => ({
      viewId,
      ...(filters ? { filters } : {}),
      ...(search ? { search } : {}),
      ...conditions,
    }),
    [conditions, filters, search, viewId],
  );
  const summary = useRecordSummary(module, {
    ...scope,
    groupBy: field.apiName,
    ...(summed ? { sum: summed.apiName } : {}),
  });
  const options: readonly PicklistOption[] = (field.picklist ?? []).filter(
    (option) => option.storedValue !== NONE_OPTION,
  );
  const optionsByValue = new Map(options.map((option) => [option.storedValue, option]));
  const supportsActivities = isActivityParent(module) || Object.hasOwn(RELATED_TO_PARENTS, module);
  // Options first, then values that are no option any more, then the records without a value.
  const keys = [
    ...new Set([
      ...options.map((option) => option.storedValue),
      ...(summary.data ?? [])
        .filter((group) => group.count > 0)
        .map((group) => columnOf(group.value))
        .sort((a, b) => Number(a === UNACCOUNTED) - Number(b === UNACCOUNTED)),
    ]),
  ];
  const { cards, overdueIds, loading } = useBoardCards({
    module,
    orgSlug,
    query: { ...scope, perPage, ...(sort ? { sort } : {}) },
    columns: keys.map((key) => ({
      key,
      criteria:
        key === UNACCOUNTED
          ? {
              groupOperator: "or",
              group: [
                { field: field.apiName, comparator: "is_empty", value: null },
                { field: field.apiName, comparator: "equal", value: NONE_OPTION },
              ],
            }
          : { field: field.apiName, comparator: "equal", value: key },
    })),
    enabled: summary.data !== undefined,
  });
  const columns: BoardColumn[] = keys.map((key) => {
    const groups = (summary.data ?? []).filter((item) => columnOf(item.value) === key);
    const sum = sumAmounts(groups.map((group) => group.sum ?? 0));
    const own = cards.get(key);
    const option = optionsByValue.get(key);
    return {
      key,
      label: key === UNACCOUNTED ? t("records.kanban.unaccounted") : (option?.displayValue ?? key),
      ...(option?.color ? { color: option.color } : {}),
      count: groups.reduce((total, group) => total + group.count, 0),
      ...(summed
        ? {
            totalText:
              summed.dataType === "currency"
                ? formatCurrency(sum, homeCurrencyCode(format), format)
                : formatNumber(sum, format),
          }
        : {}),
      ...(own?.showMore ? { onShowMore: own.showMore } : {}),
      cards: (own?.records ?? []).map((record) => ({
        id: record.id,
        locked: !mayEdit || !recordAllows(record.$access, "edit"),
        rows: buildCardRows(record, view.fields, fields, {
          linkField,
          href: recordHref(record.id),
          ownerNames,
          format,
          orgSlug,
        }),
        ...(supportsActivities
          ? {
              actions: (
                <BoardCardActions
                  orgSlug={orgSlug}
                  module={module}
                  record={record}
                  name={String(record.fields[linkField] ?? record.id)}
                  overdue={overdueIds.has(record.id)}
                />
              ),
            }
          : {}),
      })),
    };
  });

  async function move(id: string, from: string, to: string): Promise<BoardMoveResult> {
    try {
      const original = cards.get(from)?.records.find((record) => record.id === id);
      const seen = from === UNACCOUNTED ? (original?.fields[field.apiName] ?? null) : from;
      const saved = await conflict.save(
        { [field.apiName]: to === UNACCOUNTED ? null : to },
        { [field.apiName]: seen },
        [field],
        (input, seen) => service.update(module, id, input, { seen }),
      );
      if (!saved) return "cancelled";
      invalidateModuleLists(queryClient, orgSlug, module, id);
      const value = saved.fields[field.apiName];
      const destination = columnOf(typeof value === "string" ? value : null);
      return destination === to ? "moved" : { to: destination };
    } catch (error) {
      toast({
        variant: "danger",
        title: t("records.kanban.moveFailed"),
        ...(error instanceof Error ? { message: error.message } : {}),
      });
      return "cancelled";
    }
  }

  return (
    <>
      {conflict.dialog}
      <RecordBoard
        columns={columns}
        createLabel={createLabel}
        onCreate={
          mayCreate
            ? (key) => {
                if (key === UNACCOUNTED) {
                  router.push(createHref);
                  return;
                }
                writeRecordCreatePrefill(orgSlug, { module, fields: { [field.apiName]: key } });
                const params = new URLSearchParams({ [field.apiName]: key });
                router.push(`${createHref}?${params.toString()}`);
              }
            : undefined
        }
        onMove={move}
        buildOptimisticCard={(card, target) => ({
          ...card,
          rows: card.rows.map((row) =>
            row.fieldKey === field.apiName ? { ...row, text: target.label } : row,
          ),
        })}
        loading={summary.isLoading || loading}
        headerStyle={view.headerStyle}
        selection={selection}
      />
    </>
  );
}
