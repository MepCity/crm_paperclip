import type {
  CustomizationField,
  FieldProperties,
  LayoutDefinition,
} from "@crm/core/customization";
import {
  MAX_FILE_FIELDS,
  MAX_MULTI_LOOKUPS,
  MAX_ROLLUPS,
  MAX_SUBFORMS,
  NO_SUBFORM_MODULES,
} from "@crm/core/customization/field-types";
import { addressPartNames, isAddress } from "@crm/core/records";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import {
  draftError,
  type FieldDraft,
  type FieldKind,
  fieldOf,
  kindOf,
  type RelatedModule,
} from "./field-draft";

export type LayoutText = (key: string, values?: MessageValues) => string;
export type FieldEdit = {
  properties: Partial<FieldProperties>;
  replaceValues?: Record<string, string>;
  renumber?: true;
  setName?: string;
};
export type LayoutDraft = {
  layout: LayoutDefinition;
  create: Record<string, FieldDraft>;
  patch: Record<string, FieldEdit>;
  retire: string[];
  restore: string[];
};

export const startDraft = (layout: LayoutDefinition): LayoutDraft => ({
  layout,
  create: {},
  patch: {},
  retire: [],
  restore: [],
});

export const CONFIGURED_KINDS: ReadonlySet<FieldKind> = new Set([
  "picklist",
  "multiselectpicklist",
  "radio",
  "lookup",
  "multiselectlookup",
  "formula",
  "rollup",
  "autonumber",
  "subform",
]);

const limits: Partial<Record<FieldKind, number>> = {
  multiselectlookup: MAX_MULTI_LOOKUPS,
  imageupload: MAX_FILE_FIELDS,
  fileupload: MAX_FILE_FIELDS,
  rollup: MAX_ROLLUPS,
  subform: MAX_SUBFORMS,
};

export function kindDisabled(
  kind: FieldKind,
  module: string,
  active: readonly CustomizationField[],
  related: readonly RelatedModule[],
) {
  if (kind === "rollup") {
    if (!related.length) return true;
    if (related.some((source) => source.subform)) return false;
  }
  if (kind === "subform" && NO_SUBFORM_MODULES.has(module)) return true;
  const limit = limits[kind];
  return (
    limit !== undefined &&
    active.filter(
      (field) => kindOf(field) === kind && (kind !== "rollup" || !field.rollup?.subform),
    ).length >= limit
  );
}

export function fieldPreviews(
  draft: LayoutDraft,
  fields: readonly CustomizationField[],
  retired: readonly CustomizationField[],
): CustomizationField[] {
  const retiring = new Set(
    fields.filter(({ id }) => draft.retire.includes(id)).map(({ apiName }) => apiName),
  );
  const live = [
    ...fields.filter(
      (field) =>
        !retiring.has(field.apiName) &&
        (!field.addressPart || !retiring.has(field.addressPart.parent)),
    ),
    ...retired.filter(({ id }) => draft.restore.includes(id)),
  ];
  const names = new Set(
    [...fields, ...retired].flatMap((field) => [
      field.apiName,
      ...(isAddress(field) ? addressPartNames(field.apiName) : []),
    ]),
  );
  const added = Object.entries(draft.create).map(([id, field]) => {
    const next = fieldOf(field, names);
    names.add(next.apiName);
    if (isAddress(next)) for (const part of addressPartNames(next.apiName)) names.add(part);
    return { ...next, id, label: field.label, lifecycle: "active" as const };
  });
  return [
    ...live.map((field) => {
      const edit = draft.patch[field.id];
      if (!edit) return field;
      const { globalSet, ...changes } = edit.properties;
      const next = { ...field, ...changes };
      if (globalSet === null) delete next.globalSet;
      if (globalSet) next.globalSet = globalSet;
      return next;
    }),
    ...added,
  ];
}

export function draftCommand(draft: LayoutDraft, fields: readonly CustomizationField[]) {
  const byId = new Map(fields.map((field) => [field.id, field]));
  return {
    type: "layout.save" as const,
    layout: {
      ...draft.layout,
      sections: draft.layout.sections.map((section) => ({
        ...section,
        label: section.label.trim(),
      })),
    },
    create: Object.entries(draft.create).flatMap(([tempId, field]) => {
      const preview = byId.get(tempId);
      if (!preview) return [];
      const { id: _id, lifecycle: _lifecycle, ...input } = preview;
      return [
        {
          tempId,
          field: { ...input, label: input.label.trim() },
          ...(field.renumber ? { renumber: true as const } : {}),
        },
      ];
    }),
    patch: Object.entries(draft.patch).map(([fieldId, edit]) => ({ fieldId, ...edit })),
    retire: draft.retire,
    restore: draft.restore,
  };
}

export function draftIssues(
  draft: LayoutDraft,
  module: string,
  active: readonly CustomizationField[],
  related: readonly RelatedModule[],
  translate: (key: MessageKey, values?: MessageValues) => string,
) {
  const errors: Record<string, string[]> = {};
  for (const [id, field] of Object.entries(draft.create)) {
    const invalid = draftError(
      field,
      active.filter((field) => field.id !== id),
      module,
      related,
    );
    if (invalid)
      errors[id] = [
        (invalid.column ? `${invalid.column}: ` : "") + translate(invalid.key, invalid.values),
      ];
  }
  for (const field of active) {
    const label = draft.patch[field.id]?.properties.label?.trim();
    if (label === undefined) continue;
    if (!label) errors[field.id] = [translate("settings.fieldEditor.errors.label")];
    else if (
      active.some(
        (other) =>
          other.id !== field.id &&
          other.label.trim().toLocaleLowerCase("tr") === label.toLocaleLowerCase("tr"),
      )
    )
      errors[field.id] = [translate("settings.fieldEditor.errors.labelExists")];
  }
  for (const section of draft.layout.sections)
    if (!section.label.trim())
      errors[section.id] = [translate("settings.layoutEditor.sectionRequired")];
  return errors;
}

export const isCustomField = (id: string) => !id.startsWith("field:") && !id.startsWith("system:");
