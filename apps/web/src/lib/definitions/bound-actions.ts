import type { ReportBuilderActions, ReportItemActions } from "@/modules/reports/report-actions";
import {
  cloneReport,
  deleteReport,
  exportReport,
  favoriteReport,
  listJoinedReportSources,
  listReports,
  markReportViewed,
  moveReport,
  previewReportChart,
  readJoinedReportSource,
  refreshReport,
  reportFields,
  restoreReport,
  runReport,
  saveReport,
  saveReportChart,
  storedReportFields,
} from "./actions";
import { getReportSchedule, removeReportSchedule, saveReportSchedule } from "./schedule-actions";

/** Server actions bound to one organization, ready to hand to a client screen. */
export const reportItemActions = (orgSlug: string): ReportItemActions => ({
  list: listReports.bind(null, orgSlug),
  refresh: refreshReport.bind(null, orgSlug),
  fields: storedReportFields.bind(null, orgSlug),
  previewChart: previewReportChart.bind(null, orgSlug),
  saveChart: saveReportChart.bind(null, orgSlug),
  export: exportReport.bind(null, orgSlug),
  favorite: favoriteReport.bind(null, orgSlug),
  viewed: markReportViewed.bind(null, orgSlug),
  move: moveReport.bind(null, orgSlug),
  remove: deleteReport.bind(null, orgSlug),
  restore: restoreReport.bind(null, orgSlug),
  clone: cloneReport.bind(null, orgSlug),
  schedule: getReportSchedule.bind(null, orgSlug),
  saveSchedule: saveReportSchedule.bind(null, orgSlug),
  removeSchedule: removeReportSchedule.bind(null, orgSlug),
});

export const reportBuilderActions = (orgSlug: string): ReportBuilderActions => ({
  fields: reportFields.bind(null, orgSlug),
  joinedSources: listJoinedReportSources.bind(null, orgSlug),
  joinedSource: readJoinedReportSource.bind(null, orgSlug),
  run: runReport.bind(null, orgSlug),
  save: saveReport.bind(null, orgSlug),
});
