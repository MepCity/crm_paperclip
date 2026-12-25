import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import type { ReportListItem } from "./port";
import { READY_MADE_REPORTS, SYSTEM_FOLDERS, systemFolderKey, systemFolderOf } from "./ready-made";

export function reportPath(orgSlug: string, id?: string) {
  const root = `/crm/${encodeURIComponent(orgSlug)}/tab/Reports`;
  return id ? `${root}/${encodeURIComponent(id)}` : root;
}

export function reportQuarterPath(
  orgSlug: string,
  id: string,
  key: string | null,
  filter: Criteria | null,
) {
  const params = new URLSearchParams(key === null ? { empty: "1" } : { quarter: key });
  if (filter) params.set("filter", JSON.stringify(filter));
  return `${reportPath(orgSlug, id)}/records?${params}`;
}

/** Ready-made reports are named in the interface language; saved ones keep their own name. */
export const reportTitle = (
  item: Pick<ReportListItem, "id" | "name" | "ready">,
  t: (key: MessageKey, values?: MessageValues) => string,
) => (item.ready?.name ? t(`reports.readyMade.${item.id}` as MessageKey) : item.name);

/** Ready-made reports are described one by one, like their names. */
export const reportDescription = (
  item: Pick<ReportListItem, "id" | "description" | "ready">,
  t: (key: MessageKey, values?: MessageValues) => string,
) =>
  item.ready?.description ? t(`reports.descriptions.${item.id}` as MessageKey) : item.description;

type Translate = (key: MessageKey, values?: MessageValues) => string;
/** The folder of a stored report as people read it. */
export function folderName(folder: string, t: Translate): string {
  const ready = systemFolderOf(folder);
  return ready ? t(`reports.folders.${ready}`) : folder;
}
/** The stored folder of a typed name: a ready-made folder keeps its key in every language. */
export function folderOfName(name: string, t: Translate): string {
  const ready = SYSTEM_FOLDERS.find((folder) => t(`reports.folders.${folder}`) === name.trim());
  return ready ? systemFolderKey(ready) : name;
}
/** Texts of a ready-made report nobody typed over stay the delivered ones, in every language. */
export function storedTexts<T extends { name: string; description: string }>(
  id: string,
  input: T,
  t: Translate,
): T {
  const delivered = READY_MADE_REPORTS.find((report) => report.id === id)?.input;
  if (!delivered) return input;
  const same = (key: string, text: string) => t(`reports.${key}.${id}` as MessageKey) === text;
  return {
    ...input,
    ...(same("readyMade", input.name) ? { name: delivered.name } : {}),
    ...(same("descriptions", input.description) ? { description: delivered.description } : {}),
  };
}
/** The folder of a listed report as it is stored. */
export const storedFolder = (item: Pick<ReportListItem, "folder" | "systemFolder">) =>
  item.systemFolder ? systemFolderKey(item.systemFolder) : item.folder;

import type { Criteria } from "@crm/core/records";
