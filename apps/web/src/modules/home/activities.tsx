"use client";

import { formatTime } from "@crm/core/format";
import { HOME_PERIODS, type HomeActivities, type HomePeriod } from "@crm/core/home-pages/model";
import { Fragment } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import type { ReportResult } from "@/modules/reports/port";
import { useReportPresenter } from "@/modules/reports/report-table";
import { HOME_ROWS, type HomeActivity, type HomeActivityKind, type HomeResult } from "./port";

const ICONS = {
  tasks: Icons.task,
  meetings: Icons.calendar,
  appointments: Icons.clock,
  calls: Icons.phone,
} as const satisfies Record<HomeActivityKind, unknown>;
const PREFERENCES = ["hideOverdue", "overdueLast", "allDayFirst"] as const;

/** One activity: when it is, what is told about it and the record it belongs to. */
function ActivityRow({
  orgSlug,
  item,
  table,
}: {
  orgSlug: string;
  item: HomeActivity;
  table: ReportResult;
}) {
  const format = useFormat();
  const presenter = useReportPresenter(table);
  const values = table.rows.find(({ id }) => id === item.id)?.values ?? [];
  const told = table.columns.map((column, index) => ({
    name: column.field?.apiName ?? column.label,
    label: presenter.columnLabel(column),
    text: presenter.cell(column.field, values[index] ?? null),
  }));
  const [title, , ...details] = told;
  const related = details.findLast(
    ({ name, text }) => text && ["Who_Id", "What_Id", "Appointment_For"].includes(name),
  );
  const at = new Date(item.at);
  const timeZone = format.timeZone;
  const parts = new Intl.DateTimeFormat(format.language ?? format.locale, {
    month: "short",
    day: "numeric",
    timeZone,
  }).formatToParts(at);
  const part = (type: string) => parts.find((found) => found.type === type)?.value ?? "";
  const Icon = ICONS[item.kind];
  return (
    <tr className="border-b border-border align-top last:border-b-0">
      <td className={`whitespace-nowrap px-2 py-2 ${item.late ? "text-danger" : ""}`}>
        {part("month")} {part("day")}
        {!item.allDay && `, ${formatTime(at, format)}`}
      </td>
      <td className="px-2 py-2">
        <span className="flex items-center gap-2">
          <Icon aria-hidden className="size-4 shrink-0 text-text-muted" />
          <Link href={moduleRecordPath(orgSlug, table.module, item.id)}>{title?.text}</Link>
        </span>
        <span className="flex flex-wrap gap-x-4 gap-y-1 pl-6 pt-1 text-text-muted">
          {details.map(
            (detail) =>
              detail.text &&
              detail !== related && (
                <span key={detail.name}>
                  {detail.label}: <span className="text-text">{detail.text}</span>
                </span>
              ),
          )}
        </span>
      </td>
      <td className="px-2 py-2">{related?.text}</td>
    </tr>
  );
}

/** The open activities of the person in one list; what is overdue stands apart. */
export function Activities({
  orgSlug,
  result,
  chosen,
  onChoose,
}: {
  orgSlug: string;
  result: Extract<HomeResult, { state: "activities" }>;
  chosen: HomeActivities;
  onChoose(chosen: HomeActivities): void;
}) {
  const t = useUiTranslations();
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
      <div className="mb-2 flex items-center justify-between gap-2">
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
        <MenuTrigger>
          <Button variant="icon" size="compact" aria-label={t("homePages.activities.preferences")}>
            <Icons.settingsSliders aria-hidden className="size-4" />
          </Button>
          <Menu
            aria-label={t("homePages.activities.preferences")}
            selectionMode="multiple"
            selectedKeys={PREFERENCES.filter((id) => chosen[id])}
            onSelectionChange={(keys) => {
              const on = (id: (typeof PREFERENCES)[number]) => keys === "all" || keys.has(id);
              onChoose({
                period: chosen.period,
                hideOverdue: on("hideOverdue"),
                overdueLast: on("overdueLast"),
                allDayFirst: on("allDayFirst"),
              });
            }}
          >
            {PREFERENCES.map((id) => (
              <MenuItem key={id} id={id}>
                {t(`homePages.activities.${id}`)}
              </MenuItem>
            ))}
          </Menu>
        </MenuTrigger>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="sticky top-0 bg-surface">
            <tr className="border-b border-border">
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
                  <th scope="rowgroup" colSpan={3} className="px-2 py-1.5 font-semibold">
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
          {t("homePages.activities.cut", { count: HOME_ROWS })}
        </p>
      )}
    </>
  );
}
