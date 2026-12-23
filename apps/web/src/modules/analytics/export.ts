import type { DashboardComponent } from "@crm/core/dashboards/types";
import type { FormatOptions } from "@crm/core/format";
import type { XlsxRow } from "@crm/core/transfer/xlsx";
import type { MetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { componentTitle, createComponentPresenter, dayRange, type Translate } from "./labels";
import type { ComponentResult, MeasureInfo } from "./port";

/** One line per number on the dashboard, so the file can be sorted and filtered. */
export function dashboardRows(
  components: readonly DashboardComponent[],
  results: readonly ComponentResult[],
  readyMade: boolean,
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
    const title = componentTitle(component.title, readyMade, t);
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
              `${title}: ${componentTitle(line.title, readyMade, t)}`,
              period,
              measure(line.module, line.measure),
              { date: result.months[index] as string },
              amount,
            ],
          });
      continue;
    }
    if (result.state === "cohort") {
      const presenter = createComponentPresenter(result, t, display, format);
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
        }
        rows.push({ cells: [title, period, measured, name, row.amount], bold: true });
      }
      rows.push({
        cells: [title, period, measured, t("dashboards.total"), result.amount],
        bold: true,
      });
      continue;
    }
    const { grouping } = result;
    const measured = measure(result.module, result.measure);
    if (grouping) {
      const presenter = createComponentPresenter(result, t, display, format);
      for (const point of result.points)
        rows.push({
          cells: [title, period, measured, presenter.group(grouping, point), point.amount],
        });
      if (result.second)
        for (const [index, point] of result.points.entries())
          rows.push({
            cells: [
              title,
              period,
              measure(result.module, result.second.measure),
              presenter.group(grouping, point),
              result.second.amounts[index] ?? null,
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
