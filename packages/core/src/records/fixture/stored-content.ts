import type { OrgContext } from "../../tenancy/types";
import { moduleNamesOf } from "./made/store";
import { openRecordStore, readyStore } from "./open-store";

const now = () => new Date();

async function storeOf(ctx: OrgContext) {
  await openRecordStore(ctx, now);
  const store = readyStore(ctx, now);
  if (!store) throw new Error("Organization records are not open.");
  return store;
}

/** Every module that holds records, those without a page of their own included. */
export async function storedModuleNames(ctx: OrgContext): Promise<string[]> {
  return moduleNamesOf((await storeOf(ctx)).made);
}

export interface StoredAttachmentFile {
  id: string;
  name: string;
  size: number;
  storageKey: string;
}

/** The uploaded files of records and notes, without any access check: the caller decides that. */
export async function storedAttachmentFiles(ctx: OrgContext): Promise<StoredAttachmentFile[]> {
  const records = (await storeOf(ctx)).modules.get("Attachments")?.records.values() ?? [];
  return [...records].flatMap(({ id, fields }) =>
    fields.$type === "file" && fields.$state === "ready" && typeof fields.$storage_key === "string"
      ? [
          {
            id,
            name: String(fields.File_Name ?? ""),
            size: Number(fields.Size) || 0,
            storageKey: fields.$storage_key,
          },
        ]
      : [],
  );
}

/** Pairs of linked records, as `[module, id, module, id]`. */
export async function storedLinkRows(ctx: OrgContext): Promise<string[][]> {
  return [...(await storeOf(ctx)).links.values()].map(({ holder, item }) => [
    holder.module,
    holder.id,
    item.module,
    item.id,
  ]);
}
