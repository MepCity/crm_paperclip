"use client";

import type { ReportChart } from "@crm/core/definitions";
import { formatNumber } from "@crm/core/format";
import type { Criteria } from "@crm/core/records";
import { useEffect, useState } from "react";
import { Header } from "react-aria-components";
import { EMPTY_FIELD_DISPLAY } from "@/components/records/field-format";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuSection, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access";
import { useFormat } from "@/lib/format-context";
import type { ReportListItem, ReportResult } from "./port";
import {
  download,
  type ExportFormat,
  type ExportLayout,
  exportFile,
  exportRows,
  SHOWN_EXPORT_ROWS,
} from "./present";
import { checkedReportExport, type ReportItemActions, reportErrorKey } from "./report-actions";
import { ReportChartCard, ReportChartDialog } from "./report-chart";
import { reportRowCount, showsJoinedRows } from "./report-count";
import { useReportFields } from "./report-fields";
import { ReportFilter } from "./report-filter";
import { reportPath, reportQuarterPath, reportTitle } from "./report-paths";
import { ReportScheduleDialog } from "./report-schedule-dialog";
import { ReportTable, useReportPresenter } from "./report-table";
import { relativeUpdate } from "./updated";

export function ReportResultScreen({
  orgSlug,
  initialResult,
  item,
  canExport,
  actions,
}: {
  orgSlug: string;
  initialResult: ReportResult;
  item: ReportListItem;
  canExport: boolean;
  actions: ReportItemActions;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [result, setResult] = useState(initialResult);
  const [now, setNow] = useState(() => Date.parse(initialResult.updatedAt));
  const [details, setDetails] = useState(true);
  const [favorite, setFavorite] = useState(item.favorite);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const { schedule, saveSchedule, removeSchedule } = actions;
  const maySchedule = usePermissions()?.features.reports.schedule ?? true;
  const scheduleActions =
    maySchedule && schedule && saveSchedule && removeSchedule && item.canManage && !item.ready
      ? { schedule, saveSchedule, removeSchedule }
      : null;
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [charting, setCharting] = useState<"form" | "remove" | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  /** The conditions added on this page; refresh and export keep them. */
  const [filter, setFilter] = useState<Criteria | null>(null);
  /** Asked for on this page, and until it is left. */
  const [uncovered, setUncovered] = useState(false);
  const presenter = useReportPresenter(result);
  const fields = useReportFields(item.id, initialResult, actions.fields);
  const name = reportTitle(item, t);
  const menuName = t(item.canManage || item.canClone ? "reports.edit" : "reports.more");
  const edit = `${reportPath(orgSlug, item.id)}/edit`;

  useEffect(() => {
    // "Recently viewed" is a convenience: a failure must not disturb the report.
    actions.viewed(item.id).catch(() => undefined);
  }, [actions, item.id]);

  /** Runs one action at a time and shows why it failed. True when it worked. */
  async function perform<T>(
    work: () => Promise<{ ok: true; value: T } | { ok: false; error: { code: string } }>,
    done: (value: T) => void,
  ): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await work();
      if (outcome.ok) done(outcome.value);
      else setMessage({ error: true, text: t(reportErrorKey(outcome.error.code)) });
      return outcome.ok;
    } catch {
      setMessage({ error: true, text: t("reports.actionError") });
      return false;
    } finally {
      setBusy(false);
    }
  }
  const show = (next: Criteria | null, lifted = uncovered) =>
    perform(
      () => actions.refresh(item.id, next, lifted),
      (value) => {
        setFilter(next);
        setUncovered(lifted);
        setResult(value);
        setNow(Date.now());
      },
    );
  const openChart = () => {
    setMessage(null);
    fields.load();
    setCharting("form");
  };
  /** Stores the chart, then reads the report again: the server draws it. */
  const saveChart = (chart: ReportChart | null) =>
    perform(
      async () => {
        const saved = await actions.saveChart(item.id, chart);
        return saved.ok ? actions.refresh(item.id, filter, uncovered) : saved;
      },
      (value) => {
        setResult(value);
        setNow(Date.now());
      },
    ).then((done) => done && setCharting(null));
  const save = (fileFormat: ExportFormat, layout: ExportLayout) =>
    perform(
      async () => checkedReportExport(await actions.export(item.id, filter)),
      (value) => {
        const chained = value.primaryCount !== undefined || Boolean(value.joined);
        // A matrix holds figures, not records.
        if (layout === "shown" && !value.matrix && value.rowCount > SHOWN_EXPORT_ROWS) {
          const count = formatNumber(SHOWN_EXPORT_ROWS, format);
          setMessage({
            error: true,
            text: t(chained ? "reports.joinedExportTooLarge" : "reports.exportTooLarge", { count }),
          });
          return;
        }
        const words = {
          recordCount: t(
            value.joined || showsJoinedRows(value) ? "reports.rowCount" : "reports.recordCount",
          ),
          subtotal: t("reports.subtotal"),
          total: t("reports.grandTotal"),
        };
        download(exportFile(name, fileFormat, exportRows(value, presenter, layout, words), format));
        const shown = value.joined?.detailCount ?? value.rows.length;
        if (shown < value.rowCount) {
          const count = formatNumber(shown, format);
          setMessage({
            error: false,
            text: t(chained ? "reports.joinedExportCut" : "reports.exportCut", { count }),
          });
        }
      },
    );
  const exports = [
    ["xlsx", "shown", "reports.exportXlsx"],
    ["csv", "shown", "reports.exportCsv"],
    ["xlsx", "details", "reports.exportXlsxDetails"],
    ["csv", "details", "reports.exportCsvDetails"],
  ] as const;

  return (
    <section
      aria-label={t("modules.reports.reportDetail")}
      className="min-h-full bg-bg text-md text-text"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-surface px-3 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link href={reportPath(orgSlug)} aria-label={t("modules.reports.backToReports")}>
            <Icons.arrowLeft className="size-4" aria-hidden />
          </Link>
          <Button
            variant="icon"
            aria-pressed={favorite}
            aria-label={t(favorite ? "reports.removeFavorite" : "reports.addFavorite", { name })}
            onPress={() =>
              void perform(
                () => actions.favorite(item.id, !favorite),
                () => setFavorite(!favorite),
              )
            }
          >
            <span aria-hidden>{favorite ? "★" : "☆"}</span>
          </Button>
          <h1 className="truncate text-xl font-semibold">{name}</h1>
        </div>
        <div className="flex items-center gap-3 max-md:flex-wrap">
          <Button
            variant="icon"
            aria-label={t("modules.reports.refreshReport")}
            isDisabled={busy}
            onPress={() => void show(filter)}
          >
            <Icons.refresh className="size-4" aria-hidden />
          </Button>
          <span className="text-text-muted">{relativeUpdate(result.updatedAt, now, t)}</span>
          {(canExport || item.canClone || item.canManage) && (
            <MenuTrigger>
              <Button variant="secondary" isDisabled={busy}>
                {menuName} <Icons.chevronDown className="size-4" aria-hidden />
              </Button>
              <Menu tall width="create" aria-label={menuName}>
                {item.canEdit && (
                  <MenuItem onAction={() => window.location.assign(edit)}>
                    {t("reports.edit")}
                  </MenuItem>
                )}
                {item.canClone && (
                  <MenuItem
                    onAction={() =>
                      void perform(
                        () => actions.clone(item.id, t("reports.cloneName", { name })),
                        (copy) => window.location.assign(reportPath(orgSlug, copy.id)),
                      )
                    }
                  >
                    {t("reports.clone")}
                  </MenuItem>
                )}
                {canExport && (
                  <MenuSection aria-label={t("reports.export")}>
                    <Header className="px-3 pt-2 text-sm text-text-muted">
                      {t("reports.export")}
                    </Header>
                    {exports.map(([fileFormat, layout, label]) => (
                      <MenuItem key={label} onAction={() => void save(fileFormat, layout)}>
                        {t(label)}
                      </MenuItem>
                    ))}
                  </MenuSection>
                )}
                {canExport && (
                  <MenuItem
                    // No provider sends mail yet, so this says so instead of taking an address.
                    onAction={() => setMessage({ error: false, text: t("reports.emailNoMail") })}
                  >
                    {t("reports.sendEmail")}
                  </MenuItem>
                )}
                {scheduleActions && (
                  <MenuItem onAction={() => setScheduleOpen(true)}>
                    {t("reports.schedule")}
                  </MenuItem>
                )}
                {item.canManage && (
                  <MenuItem variant="danger" onAction={() => setDeleting(true)}>
                    {t("reports.delete")}
                  </MenuItem>
                )}
              </Menu>
            </MenuTrigger>
          )}
        </div>
      </header>
      {message && (
        <p
          role={message.error ? "alert" : "status"}
          className={`px-3 pt-3 ${message.error ? "text-danger" : ""}`}
        >
          {message.text}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-3 py-3">
        {!result.fixed && !result.joined && (
          <ReportFilter
            module={result.module}
            fields={fields}
            busy={busy}
            applied={filter !== null}
            onApply={(next) => show(next)}
          />
        )}
        <p>
          {t(
            result.joined
              ? "reports.rows"
              : result.relations.length
                ? "modules.definitionWrites.total"
                : "reports.records",
            {
              count: formatNumber(reportRowCount(result), format),
            },
          )}
        </p>
        {result.aggregates.map((aggregate, index) => (
          <p key={`${aggregate.function} ${aggregate.field.apiName}`}>
            {t("reports.totalOf", {
              name: presenter.aggregateLabel(aggregate),
              value:
                presenter.aggregateValue(aggregate, result.totals[index] ?? null) ||
                EMPTY_FIELD_DISPLAY,
            })}
          </p>
        ))}
        {(result.covered || uncovered) && (
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={() => void show(filter, !uncovered)}
          >
            {uncovered ? (
              <Icons.eyeOff className="size-4" aria-hidden />
            ) : (
              <Icons.eye className="size-4" aria-hidden />
            )}{" "}
            {t(`recordUi.masking.${uncovered ? "hideReport" : "showReport"}`)}
          </Button>
        )}
        {item.canChart && !result.joined && !result.chart && (
          <Button variant="secondary" isDisabled={busy} onPress={openChart}>
            <Icons.barChart className="size-4" aria-hidden /> {t("reports.chart.create")}
          </Button>
        )}
        {(result.groups.length > 0 || Boolean(result.joined?.groups.length)) && !result.matrix && (
          <button
            type="button"
            aria-pressed={details}
            onClick={() => setDetails((shown) => !shown)}
            className="ml-auto cursor-pointer px-1 text-text underline decoration-dashed underline-offset-4"
          >
            {t(details ? "reports.hideDetails" : "reports.showDetails")}
          </button>
        )}
      </div>
      {result.chart && (
        <ReportChartCard
          result={result}
          canEdit={item.canChart}
          busy={busy}
          link={
            result.chart.drawing?.grouping.unit === "calendar_quarter" &&
            !result.chart.drawing.grouping.field.masked
              ? ({ group }) => reportQuarterPath(orgSlug, item.id, group ?? null, filter)
              : null
          }
          onEdit={openChart}
          onRemove={() => {
            setMessage(null);
            setCharting("remove");
          }}
        />
      )}
      <ReportTable result={result} details={details} />
      {charting === "form" && (
        <ReportChartDialog
          result={result}
          fields={fields}
          busy={busy}
          error={message?.error ? message.text : null}
          preview={(chart) => actions.previewChart(item.id, chart, filter)}
          onSave={(chart) => void saveChart(chart)}
          onCancel={() => setCharting(null)}
        />
      )}
      <ConfirmDialog
        isOpen={charting === "remove"}
        onOpenChange={(open) => !open && setCharting(null)}
        title={t("reports.chart.remove")}
        message={t("reports.chart.removeText")}
        confirmLabel={t("reports.chart.remove")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={busy}
        errorMessage={message?.error ? message.text : null}
        onConfirm={() => void saveChart(null)}
      />
      {scheduleActions ? (
        <ReportScheduleDialog
          reportId={item.id}
          isOpen={scheduleOpen}
          onClose={() => setScheduleOpen(false)}
          actions={scheduleActions}
        />
      ) : null}
      <ConfirmDialog
        isOpen={deleting}
        onOpenChange={setDeleting}
        title={t("reports.deleteTitle")}
        message={t("reports.deleteText", { name })}
        confirmLabel={t("reports.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={busy}
        onConfirm={() => {
          setDeleting(false);
          void perform(
            () => actions.remove(item.id),
            () => window.location.assign(reportPath(orgSlug)),
          );
        }}
      />
    </section>
  );
}
