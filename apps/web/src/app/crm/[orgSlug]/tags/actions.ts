"use server";

import type { Tag } from "@crm/core/records";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import { actionErrorState } from "@/lib/action-language";
import { getTagService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

export type RecordTagResult =
  | { status: "success"; tags: readonly Tag[]; catalogue: readonly Tag[] }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[]> };

const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

export async function readRecordTagsAction(
  orgSlug: string,
  module: string,
  recordId: string,
): Promise<RecordTagResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { module, action: "view" });
    const service = getTagService(ctx);
    const tags = await service.listRecordTags(module, recordId);
    return { status: "success", tags, catalogue: await service.listTags(module) };
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw error;
    return state;
  }
}

export async function saveRecordTagsAction(
  orgSlug: string,
  module: string,
  recordId: string,
  names: readonly string[],
  /** Takes every other tag off the record. */
  overwrite = false,
): Promise<RecordTagResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { allOf: [{ tool: "tags" }, { module, action: "edit" }] });
    const service = getTagService(ctx);
    // Check record visibility, write permission and lock before creating catalogue entries.
    await service.addTags(module, recordId, []);
    const catalogue = [...(await service.listTags(module))];
    const ids: string[] = [];
    for (const name of names) {
      let tag = catalogue.find((candidate) => nameKey(candidate.name) === nameKey(name));
      if (!tag) {
        tag = await service.createTag(module, { name });
        catalogue.push(tag);
      }
      ids.push(tag.id);
    }
    await service.addTags(module, recordId, ids);
    if (overwrite) {
      const others = (await service.listRecordTags(module, recordId)).flatMap(({ id }) =>
        ids.includes(id) ? [] : [id],
      );
      if (others.length) await service.removeTags(module, recordId, others);
    }
    revalidatePath(`/crm/${orgSlug}/tab/${module}/${recordId}`);
    return { status: "success", tags: await service.listRecordTags(module, recordId), catalogue };
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw error;
    return state;
  }
}

/** Takes these tags off a record; those it does not carry are left alone. */
export async function removeRecordTagsAction(
  orgSlug: string,
  module: string,
  recordId: string,
  tagIds: readonly string[],
): Promise<RecordTagResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { allOf: [{ tool: "tags" }, { module, action: "edit" }] });
    const service = getTagService(ctx);
    await service.removeTags(module, recordId, tagIds);
    revalidatePath(`/crm/${orgSlug}/tab/${module}/${recordId}`);
    return {
      status: "success",
      tags: await service.listRecordTags(module, recordId),
      catalogue: await service.listTags(module),
    };
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw error;
    return state;
  }
}

export async function removeRecordTagAction(
  orgSlug: string,
  module: string,
  recordId: string,
  tagId: string,
): Promise<RecordTagResult> {
  return removeRecordTagsAction(orgSlug, module, recordId, [tagId]);
}

/** A list marks at most this many records at once. */
const MAX_SELECTION = 1000;

/** The tags carried by at least one of the records, by name. */
export async function readSelectionTagsAction(
  orgSlug: string,
  module: string,
  recordIds: readonly string[],
): Promise<readonly Pick<Tag, "id" | "name">[]> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, { allOf: [{ tool: "tags" }, { module, action: "view" }] });
  const service = getTagService(ctx);
  const found = new Map<string, string>();
  for (const id of recordIds.slice(0, MAX_SELECTION))
    for (const tag of await service.listRecordTags(module, id)) found.set(tag.id, tag.name);
  return [...found]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type TagCatalogueResult =
  | { status: "success"; tags: readonly Tag[]; capacity: number; canManage: boolean }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[]> };

export async function readTagCatalogueAction(
  orgSlug: string,
  module: string,
): Promise<TagCatalogueResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { module, action: "view" });
    const tags = await getTagService(ctx).listTags(module);
    // ADR 0007 T2/T7: all four supported modules are writable for authenticated
    // members in the current adapter; no administrator-only grant is inferred.
    return {
      status: "success",
      tags,
      capacity: 100,
      canManage: ["Leads", "Contacts", "Accounts", "Deals", "Cases", "Solutions"].includes(module),
    };
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw error;
    return state;
  }
}

export async function mutateTagCatalogueAction(
  orgSlug: string,
  module: string,
  mutation:
    | { kind: "create"; name: string }
    | { kind: "rename"; id: string; name: string }
    | { kind: "delete"; id: string },
): Promise<TagCatalogueResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { configure: "$module" }, { params: { module } });
    const service = getTagService(ctx);
    // A deleted tag is named from the catalogue as it was.
    const before = mutation.kind === "delete" ? await service.listTags(module) : [];
    if (mutation.kind === "create") await service.createTag(module, { name: mutation.name });
    else if (mutation.kind === "rename")
      await service.renameTag(module, mutation.id, mutation.name);
    else await service.deleteTag(module, mutation.id);
    await noteSettings(ctx, {
      area: "tags",
      action: ({ create: "created", rename: "updated", delete: "deleted" } as const)[mutation.kind],
      module,
      targetId: mutation.kind === "create" ? null : mutation.id,
      targetName:
        mutation.kind === "delete"
          ? before.find((tag) => tag.id === mutation.id)?.name
          : mutation.name,
    });
    revalidatePath(`/crm/${orgSlug}/tab/${module}`, "layout");
    return await readTagCatalogueAction(orgSlug, module);
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw error;
    return state;
  }
}
