import { errorText, type FieldErrorInput, ValidationError } from "../errors";
import { isAddress } from "../records/address-fields";
import { addressPartsOf } from "./address-fields";
import {
  type CustomizationCommand,
  customizationRequestSchema,
  type LayoutSaveCommand,
} from "./commands";
import { schemaRevision } from "./coordinator";
import type { GlobalSet } from "./global-sets";
import { sectionOf, withFieldPlaced, withFieldRemoved } from "./layout-placement";
import type { FieldSetPublication } from "./memory";
import { atField, errorField, refusal, refusalText } from "./refusals";
import { parse } from "./schema";
import type {
  CustomizationAuditEntry,
  CustomizationField,
  CustomizationPatch,
  EffectiveModuleDefinition,
  LayoutDefinition,
} from "./types";

export type FieldCommand = Exclude<
  Extract<CustomizationCommand, { type: `field.${string}` }>,
  { type: "field.rename" }
>;
type Audit = Omit<CustomizationAuditEntry, "revision">;

export type LayoutSaveResult = {
  layout: LayoutDefinition;
  fields: readonly CustomizationField[];
  created: Record<string, string>;
  sets?: { id: string; name: string }[];
};

const messageOf = (error: ValidationError) =>
  errorText(error.messageKey ?? "invalidChange", error.message, error.messageValues);

/** A malformed field payload still identifies its box, if it included an identity. */
export function parseRequest(input: unknown) {
  const command = (input as { command?: Partial<LayoutSaveCommand> } | null)?.command;
  if (command?.type !== "layout.save") return parse(customizationRequestSchema, input);
  const result = customizationRequestSchema.safeParse(input);
  if (result.success) return result.data;
  const errors: FieldErrorInput = Object.create(null);
  for (const { path } of result.error.issues) {
    const [root, group, index] = path;
    const id =
      root === "command" && typeof index === "number"
        ? group === "create" && Array.isArray(command.create)
          ? command.create[index]?.tempId
          : group === "patch" && Array.isArray(command.patch)
            ? command.patch[index]?.fieldId
            : undefined
        : undefined;
    errors[typeof id === "string" && id ? id : "customization"] = [refusalText("invalidChange")];
  }
  throw new ValidationError(errors);
}

export function remapLayout(layout: LayoutDefinition, ids: ReadonlyMap<string, string>) {
  const resolve = (id: string) => ids.get(id) ?? id;
  return {
    ...layout,
    sections: layout.sections.map((section) => ({
      ...section,
      fields: section.fields.map(resolve),
      columns: section.columns.map((column) => column.map(resolve)),
    })),
  };
}

export async function saveLayoutDraft({
  command,
  current,
  retired,
  actorId,
  timestamp,
  plan,
  publish,
  assertSetCapacity,
  createSet,
}: {
  command: LayoutSaveCommand;
  current: EffectiveModuleDefinition;
  retired: readonly CustomizationField[];
  actorId: string;
  timestamp: string;
  plan: (command: FieldCommand) => Promise<{
    id: string;
    patch: CustomizationPatch;
    guard?: () => void;
  }>;
  publish: (
    patch: CustomizationPatch,
    audit: readonly Audit[],
    guard: () => void,
    sets: readonly FieldSetPublication[],
  ) => Promise<EffectiveModuleDefinition>;
  assertSetCapacity: (changes: readonly [string, number, string][]) => void;
  createSet?: (field: CustomizationField, name: string) => GlobalSet;
}): Promise<{ revision: string; savedLayout: LayoutSaveResult }> {
  const known = new Map([...current.fields, ...retired].map((field) => [field.id, field]));
  const names = new Map<string, string>();
  const partOwners = new Map<string, string>();
  function reserveNames(field: CustomizationField, draftId?: string) {
    const parts = addressPartsOf(field);
    const all = [field, ...parts];
    if (draftId && all.some(({ apiName }) => names.has(apiName.toLowerCase())))
      throw refusal(draftId, "The API name is already in use.", "fieldNameTaken");
    for (const { apiName } of all) names.set(apiName.toLowerCase(), field.id);
    for (const { id } of parts) partOwners.set(id, field.id);
  }
  for (const field of known.values()) if (!field.addressPart) reserveNames(field);
  const edits: ReadonlyArray<readonly [string, FieldCommand, string?]> = [
    ...command.create.map(
      ({ tempId, ...input }) => [tempId, { type: "field.create", ...input }] as const,
    ),
    ...command.patch.map(
      ({ setName, ...input }) =>
        [input.fieldId, { type: "field.patch", ...input }, setName] as const,
    ),
    ...command.retire.map((fieldId) => [fieldId, { type: "field.retire", fieldId }] as const),
    ...(command.restore ?? []).map(
      (fieldId) => [fieldId, { type: "field.restore", fieldId }] as const,
    ),
  ];
  const restoring = new Set(command.restore);
  const retiring = new Set(command.retire);
  const seen = new Set<string>();
  const created = new Map<string, string>();
  const errors: FieldErrorInput = Object.create(null);
  const addError = (id: string, error: unknown) => {
    if (!(error instanceof ValidationError)) throw error;
    errors[id] = [messageOf(error)];
  };
  const audit: Audit[] = [
    { actorId, timestamp, operation: command.type, targetIds: [command.layout.id] },
  ];
  const patch: CustomizationPatch = {};
  const sets: FieldSetPublication[] = [];
  const savedSets: NonNullable<LayoutSaveResult["sets"]> = [];
  const guards: [string, () => void][] = [];
  const setChanges = new Map<string, { count: number; fieldId: string }>();
  const changeSet = (set: string | null | undefined, count: number, fieldId: string) => {
    if (!set) return;
    const previous = setChanges.get(set);
    setChanges.set(set, {
      count: (previous?.count ?? 0) + count,
      fieldId: count > 0 ? fieldId : (previous?.fieldId ?? fieldId),
    });
  };
  for (const [draftId, edit, setName] of edits) {
    const key = `${edit.type}:${draftId}`;
    if (seen.has(key)) {
      errors[draftId] = [refusalText("invalidChange")];
      continue;
    }
    seen.add(key);
    try {
      const before = known.get(draftId);
      if (edit.type === "field.create") {
        if (before || draftId in Object.prototype)
          throw refusal(draftId, "Temporary identity already exists.", "invalidChange");
      } else {
        const restore =
          edit.type === "field.restore" || (edit.type === "field.patch" && restoring.has(draftId));
        if (
          before?.lifecycle !== (restore ? "retired" : "active") ||
          before.addressPart ||
          (edit.type === "field.patch" && retiring.has(draftId))
        )
          throw refusal(draftId, "The field is no longer available.", "invalidChange");
      }

      const {
        id,
        patch: one,
        guard,
      } = edit.type === "field.patch" &&
      setName &&
      !Object.keys(edit.properties).length &&
      !edit.renumber
        ? { id: draftId, patch: {}, guard: undefined }
        : await plan(edit);
      if (setName) {
        if (
          !createSet ||
          !before ||
          before.lifecycle !== "active" ||
          before.id.startsWith("system:") ||
          before.globalSet ||
          one.fieldPatches?.[id]?.globalSet ||
          one.replaceValues
        )
          throw refusal(id, "The field cannot become a global set.", "globalSetField");
        sets.push({
          fieldId: id,
          create: () =>
            atField(id, () => {
              const changes = one.fieldPatches?.[id];
              const { globalSet: _, ...properties } = changes ?? {};
              const set = createSet({ ...before, ...properties }, setName);
              savedSets.push({ id: set.id, name: set.name });
              audit.push({
                actorId,
                timestamp,
                operation: "globalSet.createFromField",
                targetIds: [id],
              });
              return set;
            }),
        });
      }
      if (guard) guards.push([draftId, guard]);
      if (one.addFields) {
        for (const field of one.addFields) reserveNames(field, draftId);
        created.set(draftId, id);
        patch.addFields = [...(patch.addFields ?? []), ...one.addFields];
        changeSet(one.addFields[0]?.globalSet, 1, draftId);
      }
      if (one.fieldPatches) {
        patch.fieldPatches = { ...patch.fieldPatches, ...one.fieldPatches };
        const set = one.fieldPatches[id]?.globalSet;
        if (set !== undefined && set !== before?.globalSet) {
          changeSet(before?.globalSet, -1, draftId);
          changeSet(set, 1, draftId);
        }
      }
      if (one.replaceValues) patch.replaceValues = { ...patch.replaceValues, ...one.replaceValues };
      if (one.retireFields) {
        patch.retireFields = [...(patch.retireFields ?? []), id];
        changeSet(before?.globalSet, -1, draftId);
      }
      if (one.restoreFields) {
        patch.restoreFields = [...(patch.restoreFields ?? []), id];
        changeSet(before?.globalSet, 1, draftId);
      }
      if (one.renumber)
        patch.renumber = {
          ...one.renumber,
          fieldIds: [...(patch.renumber?.fieldIds ?? []), id],
        };
      audit.push({ actorId, timestamp, operation: edit.type, targetIds: [id] });
    } catch (error) {
      addError(draftId, error);
    }
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  let layout: LayoutDefinition = remapLayout(command.layout, created);
  for (const id of command.retire) {
    const field = known.get(id);
    if (field && isAddress(field)) layout = withFieldRemoved(layout, id);
  }
  for (const id of command.restore ?? []) {
    const field = known.get(id);
    if (field && isAddress(field) && !sectionOf(layout, id)) layout = withFieldPlaced(layout, id);
  }
  patch.layouts = [layout];
  const ids = new Map([...created].map(([draft, id]) => [id, draft]));
  const next = await publish(
    patch,
    audit,
    () => {
      assertSetCapacity([...setChanges].map(([set, { count, fieldId }]) => [set, count, fieldId]));
      for (const [id, guard] of guards) {
        try {
          guard();
        } catch (error) {
          addError(id, error);
        }
      }
      if (Object.keys(errors).length) throw new ValidationError(errors);
    },
    sets,
  ).catch((error: unknown) => {
    if (!(error instanceof ValidationError) || Object.keys(errors).length) throw error;
    const attributed = errorField(error);
    const field =
      attributed ??
      Object.keys(error.fieldErrors).find((key) => known.has(key) || names.has(key.toLowerCase()));
    if (!field || field === "customization") throw error;
    const id =
      partOwners.get(field) ??
      (known.has(field) || ids.has(field) ? field : (names.get(field.toLowerCase()) ?? field));
    throw new ValidationError({
      [ids.get(id) ?? id]: [messageOf(error)],
    });
  });
  return {
    revision: schemaRevision(next),
    savedLayout: {
      layout,
      fields: next.fields,
      created: Object.fromEntries(created),
      ...(savedSets.length ? { sets: savedSets } : {}),
    },
  };
}
