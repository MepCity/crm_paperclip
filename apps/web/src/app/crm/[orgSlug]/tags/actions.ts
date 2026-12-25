"use server";

import { userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { Tag } from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { revalidatePath } from "next/cache";
import { DEFAULT_TAG_COLOR } from "@/components/records/tags/tag-colors";
import { requireActionPermission } from "@/lib/access/action-guard";
import { permissionAllows } from "@/lib/access/route-permission";
import { actionErrorState } from "@/lib/action-language";
import { getTagService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

const TAG_CATALOGUE_CAPACITY = 100;

export type RecordTagResult =
  | { status: "success"; tags: readonly Tag[]; catalogue: readonly Tag[] }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[]> };

const nameKey = (name: string) => foldCase(name.trim());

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

export type CatalogueTag = Tag & { modifiedByName?: string };

export type TagCatalogueResult =
  | { status: "success"; tags: readonly CatalogueTag[]; capacity: number; canManage: boolean }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[]> };

export type TagCountResult =
  | { status: "success"; count: number }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[]> };

export async function readTagCatalogueAction(
  orgSlug: string,
  module: string,
): Promise<TagCatalogueResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { module, action: "view" });
    const [tags, snapshot] = await Promise.all([
      getTagService(ctx).listTags(module),
      getAccessSnapshot(ctx),
    ]);
    const names = tags.length ? await userNameMap(ctx) : new Map<string, string>();
    return {
      status: "success",
      tags: tags.map((tag) => ({
        ...tag,
        modifiedByName: names.get(tag.modifiedBy) ?? tag.modifiedBy,
      })),
      capacity: TAG_CATALOGUE_CAPACITY,
      canManage: permissionAllows(snapshot, { configure: "$module" }, { params: { module } }),
    };
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw error;
    return state;
  }
}

export async function countTagRecordsAction(
  orgSlug: string,
  module: string,
  tagId: string,
): Promise<TagCountResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { module, action: "view" });
    const count = await getTagService(ctx).countTagRecords(module, tagId);
    return { status: "success", count };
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
    | { kind: "createMany"; names: readonly string[] }
    | { kind: "rename"; id: string; name: string }
    | { kind: "recolor"; id: string; color: string | null }
    | { kind: "delete"; id: string },
): Promise<TagCatalogueResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { configure: "$module" }, { params: { module } });
    const service = getTagService(ctx);
    if (mutation.kind === "createMany") {
      const created = await service.createTags(
        module,
        mutation.names.map((name) => ({ name, color: DEFAULT_TAG_COLOR })),
      );
      await noteSettings(
        ctx,
        ...created.map((tag) => ({
          area: "tags" as const,
          action: "created" as const,
          module,
          targetId: tag.id,
          targetName: tag.name,
        })),
      );
    } else if (mutation.kind === "create") {
      const created = await service.createTag(module, {
        name: mutation.name,
        color: DEFAULT_TAG_COLOR,
      });
      await noteSettings(ctx, {
        area: "tags",
        action: "created",
        module,
        targetId: created.id,
        targetName: created.name,
      });
    } else if (mutation.kind === "rename") {
      const updated = await service.renameTag(module, mutation.id, mutation.name);
      await noteSettings(ctx, {
        area: "tags",
        action: "updated",
        module,
        targetId: updated.id,
        targetName: updated.name,
      });
    } else if (mutation.kind === "recolor") {
      const updated = await service.recolorTag(module, mutation.id, mutation.color);
      await noteSettings(ctx, {
        area: "tags",
        action: "updated",
        module,
        targetId: updated.id,
        targetName: updated.name,
      });
    } else {
      // A deleted tag is named from the catalogue as it was.
      const before = await service.listTags(module);
      await service.deleteTag(module, mutation.id);
      await noteSettings(ctx, {
        area: "tags",
        action: "deleted",
        module,
        targetId: mutation.id,
        targetName: before.find((tag) => tag.id === mutation.id)?.name,
      });
    }
    revalidatePath(`/crm/${orgSlug}/tab/${module}`, "layout");
    return await readTagCatalogueAction(orgSlug, module);
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw error;
    return state;
  }
}
