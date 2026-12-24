"use client";

import type { ActivityKind, FieldDefinition } from "@crm/core/records";
import { type ComponentType, type ReactNode, type SVGProps, useState } from "react";
import { CellValue } from "@/components/records/list/cell-value";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { english } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModuleProjection, useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import {
  ACTIVITY_MODULE,
  type ParentActivityCategory,
  type ParentActivityRow,
} from "@/lib/records/parent-activities";
import { recordFormat } from "@/lib/records/record-format";
import { type ActivityVariant, useActivityFields } from "./activity-view";

const ICONS: Record<ActivityKind, ComponentType<SVGProps<SVGSVGElement>>> = {
  task: Icons.task,
  meeting: Icons.calendar,
  call: Icons.phone,
  appointment: Icons.clock,
};

/** The fields the reader added to a kind of activity, as far as they may see them. */
function useChosenFields(variant: ActivityVariant, kind: ActivityKind): FieldDefinition[] {
  const adapter = useMetadataDisplayAdapter();
  const [names] = useActivityFields(variant, kind);
  const projection = useModuleProjection(ACTIVITY_MODULE[kind], { enabled: names.length > 0 });
  const fields = projection.data && names.length ? adapter.adaptModule(projection.data).fields : [];
  return names.flatMap((name) => fields.find((field) => field.apiName === name) ?? []);
}

function ActivityFieldValue({ field, row }: { field: FieldDefinition; row: ParentActivityRow }) {
  const format = useFormat();
  const ownerNames = useUserNames();
  const fields = row.record?.fields ?? {};
  return (
    <CellValue
      field={field}
      value={fields[field.apiName] ?? null}
      ownerNames={ownerNames}
      format={recordFormat(format, fields)}
      dateOnly={fields.All_day === true}
    />
  );
}

/** The added fields of one activity, below what every card shows. */
export function AddedActivityFields({
  variant,
  kind,
  row,
}: {
  variant: ActivityVariant;
  kind: ActivityKind;
  row: ParentActivityRow;
}) {
  const fields = useChosenFields(variant, kind);
  if (!fields.length || !row.record) return null;
  return (
    <dl className="activity-categories-details">
      {fields.map((field) => (
        <div key={field.apiName}>
          <dt>{field.label}</dt>
          <dd>
            : <ActivityFieldValue field={field} row={row} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

const Empty = () => {
  const t = useUiTranslations();
  return (
    <p data-part="empty" className="py-8 text-center text-md text-text-empty">
      {t("records.chrome.noRecords")}
    </p>
  );
};

/** All kinds in one list: open activities soonest first, closed ones latest first. */
export function ChronologicalActivities({
  variant,
  categories,
}: {
  variant: ActivityVariant;
  categories: readonly ParentActivityCategory[];
}) {
  const adapter = useMetadataDisplayAdapter();
  const rows = categories
    .flatMap(({ kind, rows }) => rows.map((row) => ({ kind, row })))
    .sort((a, b) => {
      if (a.row.date === null || b.row.date === null)
        return Number(a.row.date === null) - Number(b.row.date === null);
      const difference = Date.parse(a.row.date) - Date.parse(b.row.date);
      return variant === "open" ? difference : -difference;
    });
  if (!rows.length) return <Empty />;
  return (
    <ol className="divide-y divide-(--color-detail-divider) text-md">
      {rows.map(({ kind, row }) => {
        const Icon = ICONS[kind];
        return (
          <li key={row.id} className="flex gap-3 px-3 py-3">
            <Icon
              role="img"
              aria-label={adapter.getModuleSingular(ACTIVITY_MODULE[kind])}
              className="mt-0.5 size-4 shrink-0 text-text-muted"
            />
            <div className="min-w-0 flex-1">
              <Link href={row.href}>{row.subject}</Link>
              <div className="flex flex-wrap gap-x-4 text-text-muted">
                {[
                  row.dateText,
                  row.ownerName,
                  row.contactName,
                  ...row.details.map(({ label, value }) => `${label}: ${value}`),
                ]
                  .filter(Boolean)
                  .map((text) => (
                    <span key={text}>{text}</span>
                  ))}
              </div>
              <AddedActivityFields variant={variant} kind={kind} row={row} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** One table per kind of activity, which every column can sort. */
export function TabbedActivities({
  variant,
  categories,
}: {
  variant: ActivityVariant;
  categories: readonly ParentActivityCategory[];
}) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const shown = categories.filter(({ kind, count }) => kind !== "appointment" || count > 0);
  return (
    <Tabs className="px-3 py-2">
      <TabList aria-label={t("recordTools.activities.kinds")}>
        {shown.map(({ kind, count }) => (
          <Tab key={kind} id={kind}>
            {`${adapter.getModulePlural(ACTIVITY_MODULE[kind])} (${count})`}
          </Tab>
        ))}
      </TabList>
      {shown.map(({ kind, rows }) => (
        <TabPanel key={kind} id={kind}>
          {rows.length ? <ActivityTable variant={variant} kind={kind} rows={rows} /> : <Empty />}
        </TabPanel>
      ))}
    </Tabs>
  );
}

interface Column {
  id: string;
  label: string;
  cell: (row: ParentActivityRow) => ReactNode;
  /** What the column is sorted by. */
  key: (row: ParentActivityRow) => string | number | null;
}

function ActivityTable({
  variant,
  kind,
  rows,
}: {
  variant: ActivityVariant;
  kind: ActivityKind;
  rows: readonly ParentActivityRow[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const adapter = useMetadataDisplayAdapter();
  const added = useChosenFields(variant, kind);
  const [sort, setSort] = useState<{ id: string; down: boolean } | null>(null);
  const module = ACTIVITY_MODULE[kind];
  const text = (
    id: string,
    label: string,
    value: (row: ParentActivityRow) => string | null,
  ): Column => ({ id, label, cell: value, key: value });
  const detailLabels = [...new Set(rows.flatMap((row) => row.details.map(({ label }) => label)))];
  const columns: Column[] = [
    {
      id: "subject",
      label: t("recordTools.activities.subject"),
      cell: (row) => <Link href={row.href}>{row.subject}</Link>,
      key: (row) => row.subject,
    },
    {
      id: "date",
      label: t("recordTools.activities.date"),
      cell: (row) => row.dateText,
      key: (row) => (row.date === null ? null : Date.parse(row.date)),
    },
    ...detailLabels.map((label) =>
      text(
        `detail:${label}`,
        label,
        (row) => row.details.find((detail) => detail.label === label)?.value ?? null,
      ),
    ),
    ...(rows.some((row) => row.contactName)
      ? [
          text(
            "contact",
            adapter.getFieldLabel(module, {
              apiName: "Who_Id",
              label: english.metadata.fields.Contact_Name,
            }),
            (row) => row.contactName ?? null,
          ),
        ]
      : []),
    text(
      "owner",
      adapter.getFieldLabel(module, { apiName: "Owner", label: english.metadata.fields.Owner }),
      (row) => row.ownerName,
    ),
    ...added.map(
      (field): Column => ({
        id: field.apiName,
        label: field.label,
        cell: (row) => <ActivityFieldValue field={field} row={row} />,
        key: (row) => {
          const value = row.record?.fields[field.apiName] ?? null;
          if (typeof value === "number" || typeof value === "string") return value;
          if (typeof value === "boolean") return Number(value);
          return value && typeof value === "object" && "name" in value ? String(value.name) : null;
        },
      }),
    ),
  ];
  const by = sort && columns.find(({ id }) => id === sort.id);
  const compare = new Intl.Collator(format.locale, { numeric: true, sensitivity: "base" }).compare;
  const sorted = by
    ? [...rows].sort((a, b) => {
        const [left, right] = [by.key(a), by.key(b)];
        // Empty values stay at the end in both directions.
        if (left === null || right === null) return Number(left === null) - Number(right === null);
        const order =
          typeof left === "number" && typeof right === "number"
            ? left - right
            : compare(String(left), String(right));
        return sort.down ? -order : order;
      })
    : rows;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard focusable
    <div className="overflow-x-auto" tabIndex={0}>
      <table className="w-full text-left text-md">
        <thead>
          <tr className="border-b border-panel-border">
            {columns.map(({ id, label }) => {
              const active = sort?.id === id;
              return (
                <th
                  key={id}
                  scope="col"
                  aria-sort={active ? (sort.down ? "descending" : "ascending") : "none"}
                  className="px-2 py-2 font-semibold whitespace-nowrap text-text-strong"
                >
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1"
                    onClick={() => setSort({ id, down: active && !sort.down })}
                  >
                    {label}
                    {active ? (
                      <Icons.chevronDown
                        aria-hidden
                        className={`size-3 ${sort.down ? "" : "rotate-180"}`}
                      />
                    ) : null}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr key={row.id} className="border-b border-(--color-detail-divider) last:border-b-0">
              {columns.map(({ id, cell }) => (
                <td key={id} className="px-2 py-2 align-top text-text">
                  {cell(row) ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
