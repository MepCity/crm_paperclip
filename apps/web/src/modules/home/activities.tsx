"use client";

import { formatTime } from "@crm/core/format";
import {
  HOME_PERIODS,
  type HomeActivities,
  type HomeActivityKind,
  type HomePeriod,
} from "@crm/core/home-pages/model";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { Fragment, useState } from "react";
import { Header } from "react-aria-components";
import { formatFieldValue } from "@/components/records/field-format";
import { ManageColumnsDialog } from "@/components/records/search/manage-columns-dialog";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuSection, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { RecordAccess } from "@/lib/access";
import { useModule } from "@/lib/api/client/hooks";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import type { ReportResult } from "@/modules/reports/port";
import { useReportPresenter } from "@/modules/reports/report-table";
import { isQueueSortable } from "@/modules/workqueue/sort";
import {
  HOME_ACTIVITY_FIELDS,
  HOME_ACTIVITY_ROWS,
  type HomeActivity,
  type HomeResult,
} from "./port";
import { RowActions } from "./row-actions";

const ICONS = {
  tasks: Icons.task,
  meetings: Icons.calendar,
  appointments: Icons.clock,
  calls: Icons.phone,
} as const satisfies Record<HomeActivityKind, unknown>;
const MENU_HEADING = "px-3 pt-2 pb-1 text-xs font-semibold text-text-muted";
const PREFERENCES = ["hideOverdue", "overdueLast", "allDayFirst"] as const;

/** The value of one field; a record it names is a link with the sign of its module. */
function Told({
  orgSlug,
  field,
  value,
  text,
}: {
  orgSlug: string;
  field: FieldDefinition | null;
  value: FieldValue;
  text: string;
}) {
  const format = useFormat();
  if (field?.dataType !== "lookup") return text;
  const shown = formatFieldValue(field, value, {}, format, { orgSlug });
  if (shown.kind !== "link" || shown.link.laterModule) return text;
  const module = value && typeof value === "object" && "module" in value ? value.module : "";
  const Icon =
    module === "Accounts" ? Icons.building : module === "Contacts" ? Icons.userRound : Icons.folder;
  return (
    <span>
      <Icon aria-hidden className="-mt-0.5 mr-1 inline size-3.5 text-text-muted" />
      <Link href={shown.link.href ?? "#"} prefetch={false}>
        {shown.link.text}
      </Link>
    </span>
  );
}

/** One activity: when it is, what is told about it and the record it belongs to. */
function ActivityRow({
  orgSlug,
  item,
  table,
  access,
  onProblem,
}: {
  orgSlug: string;
  item: HomeActivity;
  table: ReportResult;
  access: RecordAccess | undefined;
  onProblem(message: string | null): void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const presenter = useReportPresenter(table);
  const values = table.rows.find(({ id }) => id === item.id)?.values ?? [];
  const fields = HOME_ACTIVITY_FIELDS[item.kind];
  // A field the person may not see is no column, so each is looked up by its name.
  const told = table.columns.map((column, index) => ({
    name: column.field?.apiName ?? column.label,
    label: presenter.columnLabel(column),
    text: presenter.cell(column.field, values[index] ?? null),
    field: column.field,
    value: values[index] ?? null,
  }));
  const title =
    told.find(({ name }) => name === fields.name)?.text || t("homePages.activities.unnamed");
  const related = told.find(({ name }) => name === fields.related);
  const apart: readonly string[] = [fields.name, fields.start, fields.related];
  const details = told.filter(({ name, text }) => text && !apart.includes(name));
  const at = item.at === null ? null : new Date(item.at);
  const timeZone = format.timeZone;
  const parts = at
    ? new Intl.DateTimeFormat(format.language ?? format.locale, {
        month: "short",
        day: "numeric",
        timeZone,
      }).formatToParts(at)
    : [];
  const part = (type: string) => parts.find((found) => found.type === type)?.value ?? "";
  const Icon = ICONS[item.kind];
  return (
    <tr className="group border-b border-border align-top last:border-b-0">
      <td className="w-px whitespace-nowrap py-1.5 pl-1">
        <RowActions
          orgSlug={orgSlug}
          module={table.module}
          id={item.id}
          name={title}
          access={access}
          onProblem={onProblem}
        />
      </td>
      <td className={`whitespace-nowrap px-2 py-2 ${item.late ? "text-danger" : ""}`}>
        {at && `${part("month")} ${part("day")}`}
        {at && !item.allDay && `, ${formatTime(at, format)}`}
      </td>
      <td className="px-2 py-2">
        <span className="flex items-center gap-2">
          <Icon aria-hidden className="size-4 shrink-0 text-text-muted" />
          <Link href={moduleRecordPath(orgSlug, table.module, item.id)}>{title}</Link>
        </span>
        <span className="flex flex-wrap gap-x-4 gap-y-1 pl-6 pt-1 text-text-muted">
          {details.map((detail) => (
            <span key={detail.name}>
              {detail.label}:{" "}
              <span className="text-text">
                <Told orgSlug={orgSlug} {...detail} />
              </span>
            </span>
          ))}
        </span>
      </td>
      <td className="px-2 py-2">{related && <Told orgSlug={orgSlug} {...related} />}</td>
    </tr>
  );
}

/** What is told about one kind of activity: the choice of the person, saved with the list. */
function ColumnsDialog({
  kind,
  chosen,
  onSave,
  onClose,
}: {
  kind: HomeActivityKind;
  chosen: readonly string[] | undefined;
  onSave(columns: string[]): void;
  onClose(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { module, name, start, required, standard } = HOME_ACTIVITY_FIELDS[kind];
  const { data } = useModule(module);
  if (!data) return null;
  const always: readonly string[] = [name, start, ...required];
  const fields = data.fields
    .filter(isQueueSortable)
    .map((field) => ({ ...field, label: display.getFieldLabel(module, field) }));
  return (
    <ManageColumnsDialog
      isOpen
      onClose={onClose}
      moduleLabel={display.getModulePlural(module)}
      title={t("records.actions.manageColumns")}
      closeLabel={t("common.actions.close")}
      allFields={fields}
      selectedColumns={[...always, ...(chosen ?? standard)].filter((column) =>
        fields.some(({ apiName }) => apiName === column),
      )}
      required={always}
      onSave={(columns) => onSave(columns.filter((column) => !always.includes(column)))}
    />
  );
}

/** The open activities of the person in one list; what is overdue stands apart. */
export function Activities({
  orgSlug,
  result,
  chosen,
  onChoose,
  onRefresh,
}: {
  orgSlug: string;
  result: Extract<HomeResult, { state: "activities" }>;
  chosen: HomeActivities;
  onChoose(chosen: HomeActivities): void;
  onRefresh(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [problem, setProblem] = useState<string | null>(null);
  const [managing, setManaging] = useState<HomeActivityKind | null>(null);
  const { items, lists } = result;
  const coming = items.filter(({ late }) => !late);
  const groups = [
    { id: "overdue", items: chosen.hideOverdue ? [] : items.filter(({ late }) => late) },
    {
      id: "upcoming",
      items: chosen.allDayFirst
        ? [...coming.filter(({ allDay }) => allDay), ...coming.filter(({ allDay }) => !allDay)]
        : coming,
    },
  ] as const;
  const shown = (chosen.overdueLast ? groups.toReversed() : groups).filter(
    (group) => group.items.length,
  );
  return (
    <>
      <div className="mb-2 flex items-center gap-1">
        <select
          aria-label={t("modules.home.activityPeriod")}
          className="h-8 w-fit rounded-md border border-border bg-surface px-2 text-sm"
          value={chosen.period}
          onChange={(event) => onChoose({ ...chosen, period: event.target.value as HomePeriod })}
        >
          {HOME_PERIODS.map((id) => (
            <option key={id} value={id}>
              {t(`homePages.activities.periods.${id}`)}
            </option>
          ))}
        </select>
        <Button
          variant="icon"
          size="compact"
          aria-label={t("homePages.refresh", { name: t("homePages.kinds.activities") })}
          onPress={onRefresh}
        >
          <Icons.refresh aria-hidden className="size-3.5" />
        </Button>
        <span className="grow" />
        <MenuTrigger>
          <Button variant="icon" size="compact" aria-label={t("homePages.activities.preferences")}>
            <Icons.settingsSliders aria-hidden className="size-4" />
          </Button>
          <Menu aria-label={t("homePages.activities.preferences")}>
            <MenuSection
              selectionMode="multiple"
              selectedKeys={PREFERENCES.filter((id) => chosen[id])}
              onSelectionChange={(keys) => {
                const on = (id: (typeof PREFERENCES)[number]) => keys === "all" || keys.has(id);
                onChoose({
                  ...chosen,
                  hideOverdue: on("hideOverdue"),
                  overdueLast: on("overdueLast"),
                  allDayFirst: on("allDayFirst"),
                });
              }}
            >
              <Header className={MENU_HEADING}>{t("homePages.activities.preferences")}</Header>
              {PREFERENCES.map((id) => (
                <MenuItem key={id} id={id}>
                  {t(`homePages.activities.${id}`)}
                </MenuItem>
              ))}
            </MenuSection>
            <MenuSection>
              <Header className={MENU_HEADING}>{t("records.actions.manageColumns")}</Header>
              {lists.map(({ id, table }) => (
                <MenuItem key={id} id={`columns ${id}`} onAction={() => setManaging(id)}>
                  {display.getModulePlural(table.module)}
                </MenuItem>
              ))}
            </MenuSection>
          </Menu>
        </MenuTrigger>
      </div>
      {problem && (
        <p role="alert" className="pb-2 text-sm text-danger">
          {problem}
        </p>
      )}
      {managing && (
        <ColumnsDialog
          kind={managing}
          chosen={chosen.columns[managing]}
          onClose={() => setManaging(null)}
          onSave={(columns) =>
            onChoose({ ...chosen, columns: { ...chosen.columns, [managing]: columns } })
          }
        />
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="sticky top-0 bg-surface">
            <tr className="border-b border-border">
              <th scope="col">
                <span className="sr-only">{t("homePages.rows.actions")}</span>
              </th>
              {(["time", "details", "related"] as const).map((id) => (
                <th key={id} scope="col" className="px-2 py-1.5 font-semibold text-text-muted">
                  {t(`homePages.activities.${id}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((group) => (
              <Fragment key={group.id}>
                <tr className="border-b border-border">
                  <th scope="rowgroup" colSpan={4} className="px-2 py-1.5 font-semibold">
                    {t(`homePages.activities.${group.id}`)}
                  </th>
                </tr>
                {group.items.map((item) => {
                  const table = lists.find(({ id }) => id === item.kind)?.table;
                  return (
                    table && (
                      <ActivityRow
                        key={`${item.kind} ${item.id}`}
                        orgSlug={orgSlug}
                        item={item}
                        table={table}
                        access={result.access[item.id]}
                        onProblem={setProblem}
                      />
                    )
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
        {!shown.length && (
          <p className="py-6 text-center text-sm text-text-muted">{t("homePages.noRecords")}</p>
        )}
      </div>
      {result.cut && (
        <p className="pt-2 text-sm text-text-muted">
          {t("homePages.activities.cut", { count: HOME_ACTIVITY_ROWS })}
        </p>
      )}
    </>
  );
}
