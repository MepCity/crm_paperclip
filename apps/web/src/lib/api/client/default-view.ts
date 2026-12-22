import type { ListView, ModuleApiName, RecordService } from "@crm/core/records";
import type { ClientRecordService } from "./http-record-service";

type ViewSource = Pick<RecordService, "listViews" | "getView"> &
  Partial<Pick<ClientRecordService, "listViewSummaries">>;

/**
 * The id of a module's default view, or of its first one. In the browser the view summaries
 * answer it in one request; reading every view in full asked for each view separately.
 */
export async function readDefaultViewId(
  service: ViewSource,
  module: ModuleApiName,
): Promise<string | null> {
  const views = service.listViewSummaries
    ? await service.listViewSummaries(module)
    : await service.listViews(module);
  return (views.find((view) => view.isDefault) ?? views[0])?.id ?? null;
}

/** The default view in full (with its columns), read with two requests instead of one per view. */
export async function readDefaultView(
  service: ViewSource,
  module: ModuleApiName,
): Promise<ListView | null> {
  if (!service.listViewSummaries) {
    const views = await service.listViews(module);
    return views.find((view) => view.isDefault) ?? views[0] ?? null;
  }
  const id = await readDefaultViewId(service, module);
  return id ? service.getView(module, id) : null;
}
