import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import type { ReportListItem } from "./port";

export function reportPath(orgSlug: string, id?: string) {
  const root = `/crm/${encodeURIComponent(orgSlug)}/tab/Reports`;
  return id ? `${root}/${encodeURIComponent(id)}` : root;
}

/** Ready-made reports are named in the interface language; saved ones keep their own name. */
export const reportTitle = (
  item: Pick<ReportListItem, "id" | "name" | "systemFolder">,
  t: (key: MessageKey, values?: MessageValues) => string,
) => (item.systemFolder ? t(`reports.readyMade.${item.id}` as MessageKey) : item.name);

/** Ready-made reports are described one by one, like their names. */
export const reportDescription = (
  item: Pick<ReportListItem, "id" | "description" | "systemFolder">,
  t: (key: MessageKey, values?: MessageValues) => string,
) => (item.systemFolder ? t(`reports.descriptions.${item.id}` as MessageKey) : item.description);
