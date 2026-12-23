import { errorText, NotFoundError } from "../../../errors";
import type { FieldDefinition } from "../../contract";
import { isMadeModule, type MadeModule } from "../../made-modules";
import { type FixtureModuleBundle, fixtureModules, madeBundle } from "../registry";
import type { RecordState } from "../store";

type Made = RecordState["made"];

/** What the name of a module means in code; undefined for a name that is no module. */
export function bundleOf(module: string): FixtureModuleBundle | undefined {
  if (Object.hasOwn(fixtureModules, module)) return fixtureModules[module];
  return isMadeModule(module) ? madeBundle(module) : undefined;
}

/** The made modules an organization has, in the order of its menu. */
export function madeModulesOf(made: Made | undefined): readonly (readonly [string, MadeModule])[] {
  return [...(made ?? [])]
    .filter(([, entry]) => !entry.deletedTime)
    .sort(([, a], [, b]) => a.position - b.position || a.number - b.number);
}

/** The one answer to whether an organization has a module; a made one only it knows. */
export function hasModule(made: Made | undefined, module: string): boolean {
  if (Object.hasOwn(fixtureModules, module)) return true;
  const entry = made?.get(module);
  return entry !== undefined && !entry.deletedTime;
}

/** Every module an organization has: the built-in ones, then its own. */
export const moduleNamesOf = (made: Made | undefined): string[] => [
  ...Object.keys(fixtureModules),
  ...madeModulesOf(made).map(([name]) => name),
];

export function moduleBundleOf(made: Made | undefined, module: string): FixtureModuleBundle {
  const bundle = hasModule(made, module) ? bundleOf(module) : undefined;
  if (!bundle) throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
  return bundle;
}

/** The field that ties a note, a file or an activity to a record of nearly any module. */
const PARENT_FIELDS: Readonly<Record<string, string>> = {
  Notes: "Parent_Id",
  Attachments: "Parent_Id",
  Tasks: "What_Id",
  Events: "What_Id",
  Calls: "What_Id",
};

/** Lets those fields name the made modules of the organization as well. */
export function withMadeParents<Field extends FieldDefinition>(
  module: string,
  fields: readonly Field[],
  made: Made | undefined,
): readonly Field[] {
  const names = Object.hasOwn(PARENT_FIELDS, module)
    ? madeModulesOf(made).map(([name]) => name)
    : [];
  if (!names.length) return fields;
  return fields.map((field) =>
    field.apiName === PARENT_FIELDS[module] && field.lookup?.modules
      ? { ...field, lookup: { ...field.lookup, modules: [...field.lookup.modules, ...names] } }
      : field,
  );
}
