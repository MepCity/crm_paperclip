import { randomUUID } from "node:crypto";
import { errorText, NotFoundError, ValidationError } from "../../../errors";
import type { OrgContext } from "../../../tenancy/types";
import type { RecordData } from "../../contract";
import type { Tag, TagService } from "../../tags";
import {
  compareTags,
  TAG_CATALOGUE_CAPACITY,
  tagColor,
  tagMembership,
  tagName,
  tagNameKey,
} from "../../tags/policy";
import type { FixtureModuleStore } from "../hooks";

interface Dependencies {
  ctx: OrgContext;
  now: () => Date;
  moduleStore: (module: string) => FixtureModuleStore;
  assertModule: (module: string, write?: boolean) => Promise<void> | void;
  assertRecord: (module: string, id: string, write?: boolean) => void;
  atomic: <T>(module: string, write: () => T) => T | Promise<T>;
}

export interface FixtureTagService extends TagService {
  countTagRecords(
    module: string,
    tagId: string,
    isVisible?: (record: RecordData) => boolean,
  ): Promise<number>;
}

export function recordTags(store: FixtureModuleStore, id: string): Tag[] {
  return [...(store.tagLinks?.get(id) ?? [])]
    .map((tagId) => store.tags?.get(tagId))
    .filter((tag): tag is Tag => tag !== undefined)
    .sort(compareTags);
}
export function projectTags(store: FixtureModuleStore, record: RecordData): RecordData {
  const tags = recordTags(store, record.id).map(({ id, name }) => ({ id, name }));
  if (!tags.length && record.fields.Tag === null) return record;
  return { ...record, fields: { ...record.fields, Tag: tags.length ? tags : null } };
}
export function fixtureTagService(deps: Dependencies): FixtureTagService {
  const { ctx, now, moduleStore, assertModule, assertRecord, atomic } = deps;
  const getTag = (module: string, id: string): Tag => {
    const tag = moduleStore(module).tags?.get(id);
    if (!tag) throw new NotFoundError(errorText("tagNotFound", "Tag not found."));
    return tag;
  };
  const validateName = (module: string, name: string, id?: string): string => {
    const normalized = tagName(name);
    if (
      [...(moduleStore(module).tags?.values() ?? [])].some(
        (tag) => tag.id !== id && tagNameKey(tag.name) === tagNameKey(normalized),
      )
    )
      throw new ValidationError({
        name: [
          errorText("tagAlreadyExists", "A tag with this name already exists: {name}.", {
            name: normalized,
          }),
        ],
      });
    return normalized;
  };
  const edit = (module: string, id: string, values: Partial<Pick<Tag, "name" | "color">>) => {
    const tag = {
      ...getTag(module, id),
      ...values,
      modifiedBy: ctx.userId,
      modifiedAt: now().toISOString(),
    };
    const store = moduleStore(module);
    store.tags = new Map(store.tags).set(id, tag);
    return structuredClone(tag);
  };
  const memberships = async (
    module: string,
    recordId: string,
    ids: readonly string[],
    add: boolean,
  ) => {
    await assertModule(module, true);
    assertRecord(module, recordId, true);
    for (const id of ids) getTag(module, id);
    return atomic(module, () => {
      // Queued writes may have removed the record or a tag since the checks above.
      assertRecord(module, recordId, true);
      for (const id of ids) getTag(module, id);
      const store = moduleStore(module);
      const links = tagMembership([...(store.tagLinks?.get(recordId) ?? [])]);
      for (const id of ids) {
        if (add) links.add(id);
        else links.delete(id);
      }
      store.tagLinks = new Map(store.tagLinks);
      if (links.size) store.tagLinks.set(recordId, links);
      else store.tagLinks.delete(recordId);
    });
  };
  return {
    async listTags(module) {
      await assertModule(module);
      return structuredClone([...(moduleStore(module).tags?.values() ?? [])].sort(compareTags));
    },
    async createTag(module, input) {
      await assertModule(module, true);
      return atomic(module, () => {
        const name = validateName(module, input.name);
        const color = tagColor(input.color);
        const store = moduleStore(module);
        if ((store.tags?.size ?? 0) >= TAG_CATALOGUE_CAPACITY)
          throw new ValidationError(
            {
              tags: [
                errorText("tagCatalogueFull", "The module tag catalogue is full.", {
                  capacity: TAG_CATALOGUE_CAPACITY,
                }),
              ],
            },
            undefined,
            "limit",
          );
        const stamp = now().toISOString();
        const tag: Tag = {
          id: randomUUID(),
          module,
          name,
          color,
          createdBy: ctx.userId,
          createdAt: stamp,
          modifiedBy: ctx.userId,
          modifiedAt: stamp,
        };
        store.tags = new Map(store.tags).set(tag.id, tag);
        return structuredClone(tag);
      });
    },
    async createTags(module, inputs) {
      await assertModule(module, true);
      return atomic(module, () => {
        if (!inputs.length)
          throw new ValidationError({
            name: [errorText("tagNameLength", "Enter a tag name of 1 to 50 characters.")],
          });
        const store = moduleStore(module);
        const existing = new Set(
          [...(store.tags?.values() ?? [])].map((tag) => tagNameKey(tag.name)),
        );
        const seen = new Set<string>();
        const prepared: { name: string; color: string | null }[] = [];
        for (const input of inputs) {
          const name = tagName(input.name);
          const key = tagNameKey(name);
          if (seen.has(key))
            throw new ValidationError({
              name: [errorText("tagDuplicateInBatch", "Duplicate tag name: {name}.", { name })],
            });
          if (existing.has(key))
            throw new ValidationError({
              name: [
                errorText("tagAlreadyExists", "A tag with this name already exists: {name}.", {
                  name,
                }),
              ],
            });
          seen.add(key);
          prepared.push({ name, color: tagColor(input.color) });
        }
        const currentCount = store.tags?.size ?? 0;
        if (currentCount + prepared.length > TAG_CATALOGUE_CAPACITY)
          throw new ValidationError(
            {
              tags: [
                errorText(
                  "tagCatalogueLimit",
                  "You can have at most {capacity} tags per module. {remaining} remaining.",
                  {
                    capacity: TAG_CATALOGUE_CAPACITY,
                    remaining: Math.max(0, TAG_CATALOGUE_CAPACITY - currentCount),
                  },
                ),
              ],
            },
            undefined,
            "limit",
          );
        const stamp = now().toISOString();
        const nextTags = new Map(store.tags);
        const created: Tag[] = [];
        for (const item of prepared) {
          const tag: Tag = {
            id: randomUUID(),
            module,
            name: item.name,
            color: item.color,
            createdBy: ctx.userId,
            createdAt: stamp,
            modifiedBy: ctx.userId,
            modifiedAt: stamp,
          };
          nextTags.set(tag.id, tag);
          created.push(tag);
        }
        store.tags = nextTags;
        return structuredClone(created);
      });
    },
    async renameTag(module, id, name) {
      await assertModule(module, true);
      getTag(module, id);
      return atomic(module, () => edit(module, id, { name: validateName(module, name, id) }));
    },
    async recolorTag(module, id, color) {
      await assertModule(module, true);
      getTag(module, id);
      return atomic(module, () => edit(module, id, { color: tagColor(color) }));
    },
    async deleteTag(module, id) {
      await assertModule(module, true);
      getTag(module, id);
      await atomic(module, () => {
        const store = moduleStore(module);
        store.tags = new Map(store.tags);
        store.tags.delete(id);
        for (const key of ["tagLinks", "deletedTagLinks"] as const) {
          store[key] = new Map(
            [...(store[key] ?? [])].flatMap(([record, ids]) => {
              const links = new Set(ids);
              links.delete(id);
              return links.size ? [[record, links] as const] : [];
            }),
          );
        }
      });
    },
    async addTags(module, recordId, ids) {
      await memberships(module, recordId, ids, true);
    },
    async removeTags(module, recordId, ids) {
      await memberships(module, recordId, ids, false);
    },
    async listRecordTags(module, recordId) {
      await assertModule(module);
      assertRecord(module, recordId);
      return structuredClone(recordTags(moduleStore(module), recordId));
    },
    async countTagRecords(module, id, isVisible) {
      await assertModule(module);
      getTag(module, id);
      const store = moduleStore(module);
      let count = 0;
      for (const [recordId, tagIds] of store.tagLinks ?? []) {
        if (!tagIds.has(id)) continue;
        const record = store.records.get(recordId);
        if (!record) continue;
        if (isVisible && !isVisible(record)) continue;
        count += 1;
      }
      return count;
    },
  };
}
