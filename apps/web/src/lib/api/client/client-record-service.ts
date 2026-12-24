import type { ModuleApiName, RecordService } from "@crm/core/records";
import {
  createProjectFromTemplate,
  saveProjectAsTemplate,
} from "@crm/core/records/project-templates";
import { retireService } from "@crm/core/records/retire-service";
import type { ClientRecordService, ViewSummary } from "./http-record-service";

/** Wraps a port `RecordService` with browser-only helpers for tests and fixtures. */
export function createClientRecordService(
  records: RecordService,
  extensions: Pick<ClientRecordService, "listUsers"> &
    Partial<
      Pick<
        ClientRecordService,
        "changeModuleViews" | "changeViewState" | "listViewShareSubjects" | "lockReadyView"
      >
    >,
): ClientRecordService {
  return {
    ...records,
    search: (query) => records.search(query),
    findDuplicateGroups: (module, fields) => records.findDuplicateGroups(module, fields),
    merge: (module, input) => records.merge(module, input),
    deduplicate: (module, fields) => records.deduplicate(module, fields),
    getHomeCurrency: () => records.getHomeCurrency(),
    projectFromTemplate: (id, input) => createProjectFromTemplate(records, id, input),
    saveProjectAsTemplate: (id, input) => saveProjectAsTemplate(records, id, input),
    retireService: (id, input) => retireService(records, id, input),
    ...extensions,
    async listViewSummaries(module: ModuleApiName): Promise<readonly ViewSummary[]> {
      const views = await records.listViews(module);
      return views.map(({ columns: _columns, criteria: _criteria, sort: _sort, ...view }) => view);
    },
  };
}
