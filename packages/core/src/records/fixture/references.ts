import { errorText, ValidationError } from "../../errors";
import type { FieldDefinition, FieldValue, ModuleRecordReference, RecordData } from "../contract";
import { isMultiLookup, linkedRefs } from "../multi-lookup";
import { isSubform, shownRows, subformColumns } from "../subform";
import { checkRows } from "./subforms";
import { acceptsFieldValue } from "./validation";

/** Adapter configuration, deliberately separate from public module metadata. */
export interface FixtureReferenceModule {
  displayNameField: string;
  /** Resolves only records belonging to the service's bound organization. */
  getRecord: (id: string) => RecordData | undefined;
}

/**
 * The named records that exist, with their names. A deleted one keeps its place in the stored list,
 * so its link is there again when it is restored.
 */
function resolveLinks(
  field: FieldDefinition,
  refs: readonly ModuleRecordReference[],
  modules: Pick<ReadonlyMap<string, FixtureReferenceModule>, "get">,
  options?: { requireRegisteredTargets?: boolean },
): FieldValue {
  const resolved = refs.flatMap(({ module, id }) => {
    const target = modules.get(module);
    const name = target?.getRecord(id)?.fields[target.displayNameField];
    if (target?.getRecord(id)) return [{ module, id, name: typeof name === "string" ? name : "" }];
    if (options?.requireRegisteredTargets)
      throw new ValidationError({
        [field.apiName]: [
          errorText(
            "referenceNotInOrganization",
            "Referenced record does not exist in this organization.",
          ),
        ],
      });
    return [];
  });
  return resolved.length ? resolved : null;
}

const linking = new WeakMap<readonly FieldDefinition[], readonly FieldDefinition[]>();
/** The fields that can name records; most cannot, and a list asks this for every record. */
function linkingFields(fields: readonly FieldDefinition[]): readonly FieldDefinition[] {
  const known = linking.get(fields);
  if (known) return known;
  const found = fields.filter(
    (field) => isSubform(field) || isMultiLookup(field) || field.dataType === "lookup",
  );
  linking.set(fields, found);
  return found;
}

export function resolveRecordReferences(
  record: RecordData,
  fields: readonly FieldDefinition[],
  modules: Pick<ReadonlyMap<string, FixtureReferenceModule>, "get">,
  options?: { requireRegisteredTargets?: boolean },
): RecordData {
  const resolved = { ...record.fields };
  for (const field of linkingFields(fields)) {
    if (isSubform(field)) {
      // An input without the field leaves the rows alone; a record always shows its fixed rows.
      if (!Object.hasOwn(resolved, field.apiName)) continue;
      const columns = subformColumns(field).filter(({ dataType }) => dataType === "lookup");
      if (options?.requireRegisteredTargets) {
        const errors = checkRows(field, resolved[field.apiName], (cells) =>
          resolveRecordReferences({ id: "", fields: cells }, columns, modules, options),
        );
        if (Object.keys(errors).length) throw new ValidationError(errors);
        continue;
      }
      const rows = shownRows(field, resolved[field.apiName]);
      const linked = columns.length
        ? rows.map(
            (row) => resolveRecordReferences({ id: "", fields: row }, columns, modules).fields,
          )
        : rows;
      resolved[field.apiName] = linked.length ? (linked as FieldValue) : null;
      continue;
    }
    if (isMultiLookup(field)) {
      const value = resolved[field.apiName];
      if (value != null)
        resolved[field.apiName] = resolveLinks(field, linkedRefs(value), modules, options);
      continue;
    }
    const value = resolved[field.apiName];
    if (value == null) continue;
    if (
      typeof value !== "object" ||
      !("module" in value) ||
      !("id" in value) ||
      typeof value.module !== "string" ||
      typeof value.id !== "string" ||
      !acceptsFieldValue(field, value)
    )
      throw new ValidationError({
        [field.apiName]: [errorText("invalidReference", "Invalid record reference.")],
      });
    const targetModule = modules.get(value.module);
    if (!targetModule) continue;
    const target = targetModule.getRecord(value.id);
    if (!target) {
      if (options?.requireRegisteredTargets) {
        throw new ValidationError({
          [field.apiName]: [
            errorText(
              "referenceNotInOrganization",
              "Referenced record does not exist in this organization.",
            ),
          ],
        });
      }
      resolved[field.apiName] = null;
      continue;
    }
    const name = target.fields[targetModule.displayNameField];
    resolved[field.apiName] = {
      module: value.module,
      id: value.id,
      name: typeof name === "string" ? name : "",
    };
  }
  return { ...record, fields: resolved };
}
