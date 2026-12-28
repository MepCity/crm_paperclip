import { errorText, type FieldErrorInput, ValidationError } from "../../../errors";
import type { FieldValue, ModuleRecordReference } from "../../contract";
import { isNoteParent } from "../../delete-cascade";
import { sanitizeNoteHtml } from "../../note-html";
import type { FixtureHookContext, FixtureModuleHooks } from "../hooks";

function parentReference(value: FieldValue | undefined): ModuleRecordReference | undefined {
  if (
    value &&
    typeof value === "object" &&
    "module" in value &&
    "id" in value &&
    typeof value.module === "string" &&
    typeof value.id === "string"
  )
    return { module: value.module, id: value.id };
  return undefined;
}

export const notesHooks: FixtureModuleHooks = {
  applyRules(fields, _input, previous, ctx) {
    const errors: FieldErrorInput = {};
    const parent = parentReference(fields.Parent_Id);
    if (!parent || !isNoteParent(parent.module)) {
      errors.Parent_Id = [errorText("supportedParent", "Choose a supported parent record.")];
    } else if (
      !ctx.registeredModules.includes(parent.module) ||
      !ctx.moduleStore(parent.module).records.has(parent.id)
    ) {
      errors.Parent_Id = [
        errorText(
          "referenceNotInOrganization",
          "Referenced record does not exist in this organization.",
        ),
      ];
    }
    // Interim: reparenting has not been researched; retain the original binding.
    const oldParent = previous && parentReference(previous.Parent_Id);
    if (previous && (parent?.module !== oldParent?.module || parent?.id !== oldParent?.id)) {
      errors.Parent_Id = [errorText("fixedNoteParent", "The note parent cannot be changed.")];
    }
    for (const [field, limit] of [
      ["Note_Title", 120],
      ["Note_Content", 65_535],
    ] as const) {
      // Count the stored content, including any HTML markup.
      if (typeof fields[field] === "string" && fields[field].length > limit) {
        errors[field] = [errorText("valueTooLong", "Value is too long.")];
      }
    }
    // Stored markup is cleaned by the same allowlist the editor and display use.
    if (typeof fields.Note_Content === "string") {
      fields.Note_Content = sanitizeNoteHtml(fields.Note_Content);
    }
    if (Object.keys(errors).length) throw new ValidationError(errors);
  },
};

/** Preserve child identities while moving notes from duplicate parents. */
export function transferNotesToMaster(
  module: string,
  ids: readonly string[],
  masterId: string,
  ctx: FixtureHookContext,
): void {
  const notes = ctx.moduleStore("Notes").records;
  for (const [id, note] of notes) {
    const parent = parentReference(note.fields.Parent_Id);
    if (parent?.module === module && ids.includes(parent.id))
      notes.set(id, { id, fields: { ...note.fields, Parent_Id: { module, id: masterId } } });
  }
}
