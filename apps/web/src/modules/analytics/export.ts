import type { DashboardComponent } from "@crm/core/dashboards/types";
import type { FormatOptions } from "@crm/core/format";
import type { XlsxRow } from "@crm/core/transfer/xlsx";
import type { MetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import {
  comparedName,
  componentTitle,
  createComponentPresenter,
  dayRange,
  measureName,
  type Translate,
} from "./labels";
import type { ComponentResult, MeasureInfo } from "./port";
import { STAGE_KINDS } from "./stages";

/** One line per number on the dashboard, so the file can be sorted and filtered. */
export function dashboardRows(
  components: readonly DashboardComponent[],
  results: readonly ComponentResult[],
  t: Translate,
  display: MetadataDisplayAdapter,
  format: FormatOptions,
): XlsxRow[] {
  const rows: XlsxRow[] = [
    {
      cells: (["component", "period", "measure", "group", "value", "previous"] as const).map(
        (name) => t(`dashboards.export.${name}`),
      ),
      bold: true,
    },
  ];
  for (const component of components) {
    const result = results.find((item) => item.id === component.id);
    if (!result) continue;
    const title = componentTitle(component.title, t);
    if (result.state === "unavailable") {
      rows.push({ cells: [title, null, null, t(`dashboards.unavailable.${result.reason}`)] });
      continue;
    }
    const period = result.range ? dayRange(result.range, t, format) : t("dashboards.noPeriod");
    const measure = (module: string, info: MeasureInfo) => {
      const label = createComponentPresenter({ ...result, module }, t, display, format).measure(
        info,
      );
      return result.currency && info.field?.dataType === "currency"
        ? `${label} (${result.currency})`
        : label;
    };
    if (result.state === "monitor") {
      for (const line of result.lines.filter((item) => !item.hidden))
        for (const [index, amount] of line.amounts.entries())
          rows.push({
            cells: [
              `${title}: ${componentTitle(line.title, t)}`,
              period,
              measure(line.module, line.measure),
              { date: result.months[index] as string },
              amount,
            ],
          });
      continue;
    }
    if (result.state === "comparator") {
      for (const line of result.lines.filter((item) => !item.hidden))
        for (const [index, column] of result.columns.entries())
          rows.push({
            cells: [
              `${title}: ${line.title}`,
              period,
              measure(line.module, line.measure),
              comparedName(result, column, t, display, format),
              line.cells[index]?.amount ?? null,
            ],
          });
      continue;
    }
    if (result.state === "conversion") {
      const presenter = createComponentPresenter(result, t, display, format, { forExport: true });
      for (const [index, name] of result.stages.entries()) {
        const stage = componentTitle(name, t);
        for (const row of result.grouping ? result.rows : [])
          rows.push({
            cells: [
              title,
              period,
              stage,
              result.grouping && presenter.group(result.grouping, row),
              row.counts[index] ?? 0,
            ],
          });
        rows.push({
          cells: [title, period, stage, t("dashboards.total"), result.totals[index] ?? 0],
          bold: true,
        });
      }
      continue;
    }
    if (result.state === "stage") {
      const presenter = createComponentPresenter(result, t, display, format, { forExport: true });
      const { summary, field } = result;
      const add = (measured: string, group: string | null, value: number, bold = false) =>
        rows.push({ cells: [title, period, measured, group, value], bold });
      for (const row of summary.rows) {
        const name = presenter.group({ field, unit: null }, { key: row.stage, value: row.stage });
        for (const kind of STAGE_KINDS) add(t(`dashboards.stages.${kind}`), name, row.counts[kind]);
        add(t("dashboards.stages.won"), name, row.won);
        add(t("dashboards.stages.lost"), name, row.lost);
        add(t("dashboards.stages.total"), name, row.total, true);
      }
      add(t("dashboards.stages.won"), t("dashboards.total"), summary.won, true);
      add(t("dashboards.stages.lost"), t("dashboards.total"), summary.lost, true);
      add(t("dashboards.count"), t("dashboards.total"), summary.records, true);
      continue;
    }
    if (result.state === "cohort") {
      const presenter = createComponentPresenter(result, t, display, format, { forExport: true });
      const measured = measure(result.module, result.measure);
      for (const row of result.rows) {
        const name = presenter.group(result.grouping, row);
        for (const [index, cell] of row.cells.entries()) {
          const column = result.columns[index];
          if (!cell || !column) continue;
          const group = t("dashboards.cell", {
            row: name,
            column: presenter.column(result, column),
          });
          rows.push({ cells: [title, period, measured, group, cell.amount] });
          if (result.against)
            rows.push({
              cells: [
                title,
                period,
                measure(result.module, result.against),
                group,
                cell.against ?? null,
              ],
            });
        }
        rows.push({ cells: [title, period, measured, name, row.amount], bold: true });
        for (const [index, info] of (result.metrics ?? []).entries())
          rows.push({
            cells: [
              title,
              period,
              measure(result.module, info),
              name,
              row.metrics?.[index] ?? null,
            ],
          });
      }
      rows.push({
        cells: [title, period, measured, t("dashboards.total"), result.amount],
        bold: true,
      });
      continue;
    }
    const { grouping, split } = result;
    const measured = result.ratio
      ? result.ratio
          .map((part) => measureName(part.module, part.measure, t, display, format))
          .join(" / ")
      : measure(result.module, result.measure);
    if (grouping) {
      const presenter = createComponentPresenter(result, t, display, format, { forExport: true });
      for (const [index, point] of result.points.entries())
        rows.push({
          cells: [
            title,
            period,
            measured,
            presenter.group(grouping, point),
            point.amount,
            ...(result.before ? [result.before[index] ?? null] : []),
          ],
        });
      for (const other of [result.second, result.size])
        for (const [index, point] of other ? result.points.entries() : [])
          rows.push({
            cells: [
              title,
              period,
              other ? measure(result.module, other.measure) : null,
              presenter.group(grouping, point),
              other?.amounts[index] ?? null,
            ],
          });
      for (const line of (split && result.series) ?? [])
        for (const point of line.points)
          rows.push({
            cells: [
              title,
              period,
              measured,
              t("dashboards.cell", {
                row: split ? presenter.group(split, line) : "",
                column: presenter.group(grouping, point),
              }),
              point.amount,
            ],
          });
      if (result.rest)
        rows.push({
          cells: [
            title,
            period,
            measured,
            t("dashboards.rest", { count: result.rest.groups }),
            result.rest.amount,
          ],
        });
    }
    rows.push({
      cells: [
        title,
        period,
        measured,
        grouping ? t("dashboards.total") : null,
        result.amount,
        result.previous?.amount ?? null,
      ],
      bold: true,
    });
  }
  return rows;
}
