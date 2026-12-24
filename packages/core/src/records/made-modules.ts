import { errorText, ValidationError } from "../errors";
import { foldCase } from "../text";

/**
 * Modules an administrator made (ADR 0025). Client-safe.
 *
 * The name says that a module is a made one, and so what it can do; it never says that an
 * organization has it. Only the record state of the organization knows that.
 */
const NAME = /^CustomModule([1-9]\d{0,3})$/;

/** Most modules one organization can have made at a time, as in the reference's large edition. */
export const MAX_MADE_MODULES = 200;
export const MAX_MODULE_NAME = 50;

export type MadeModuleName = `CustomModule${number}`;

export const madeModuleName = (number: number): MadeModuleName => `CustomModule${number}`;
export const isMadeModule = (module: string): module is MadeModuleName => NAME.test(module);
export const madeModuleNumber = (module: string): number => Number(NAME.exec(module)?.[1] ?? 0);
/** The same name in the letters the module is stored with; null when it is no made module. */
export function canonicalMadeModule(value: string): string | null {
  const number = /^custommodule([1-9]\d{0,3})$/i.exec(value)?.[1];
  return number ? madeModuleName(Number(number)) : null;
}
/** The lookup field of a made module that names its record. */
export const MADE_NAME_FIELD = "Name";
/** What stands in shared code where a module needs a plural; people see the organization's name. */
export const madePluralLabel = (module: string): string => `${module}s`;

/** A step outside the record state that still has to run, or to run again after a crash. */
export type MadeModuleStep =
  | { step: "access"; profileIds: readonly string[] }
  /** A team module (ADR 0046): its people and its place in the menu are still to be stored. */
  | { step: "team"; teamspaceId: string; folderId: string | null }
  | { step: "cleanup" };

/** One entry of the organization's record state. Its names are in the customization snapshot. */
export interface MadeModule {
  number: number;
  /** Not in the menu, the create menu and the pickers; its records stay as they are. */
  hidden: boolean;
  /** Set for a team module, where its own profiles decide instead of the organization's. */
  team?: true;
  /** Place among the made modules of the menu; the smallest comes first. */
  position: number;
  createdBy: string;
  createdTime: string;
  /** Set when the module was deleted for good: the number is never given out again. */
  deletedTime?: string;
  /** Its plural when it was deleted, for the lines of the audit log about it. */
  lastName?: string;
  pending?: MadeModuleStep;
}

/** What screens and pickers need to know about a made module. */
export interface MadeModuleSummary {
  apiName: string;
  singular: string;
  plural: string;
  hidden: boolean;
  team?: true;
}

/** A lookup field an organization added: the records of `module` belong to one of `targets`. */
export interface CustomLookup {
  module: string;
  field: string;
  label: string;
  targets: readonly string[];
}

export interface ModuleNamePair {
  singular: string;
  plural: string;
}

const ALLOWED = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _\-&'’().,/]*$/u;
export type ModuleNameProblem = "moduleNameMissing" | "moduleNameTooLong" | "moduleNameCharacters";
const NAME_TEXTS: Record<ModuleNameProblem, string> = {
  moduleNameMissing: "Enter a name.",
  moduleNameTooLong: `Use at most ${MAX_MODULE_NAME} characters.`,
  moduleNameCharacters:
    "Begin with a letter or a digit and use only letters, digits, spaces and _ - & ' ( ) . , /",
};
/** What is wrong with a name on its own; the form and the server ask the same question. */
export function moduleNameProblem(value: string): ModuleNameProblem | null {
  const name = value.normalize("NFC").trim();
  if (!name) return "moduleNameMissing";
  if ([...name].length > MAX_MODULE_NAME) return "moduleNameTooLong";
  // A name that reads like the internal one would point to another module in every message.
  if (!ALLOWED.test(name) || /^custommodule\d+s?$/i.test(name)) return "moduleNameCharacters";
  return null;
}

export function parseModuleNames(input: { singular: unknown; plural: unknown }): ModuleNamePair {
  const errors: Record<string, [ReturnType<typeof errorText>]> = {};
  const read = (key: keyof ModuleNamePair) => {
    const value = input[key];
    const name =
      typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim() : "";
    const problem = moduleNameProblem(name);
    if (problem) errors[key] = [errorText(problem, NAME_TEXTS[problem], { max: MAX_MODULE_NAME })];
    return name;
  };
  const names = { singular: read("singular"), plural: read("plural") };
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return names;
}

/** The names a module is shown with: in both languages, or the ones the organization gave it. */
export type ShownNames = ReadonlyMap<string, readonly string[]>;

/** The field whose name another module is shown with. Upper and lower case are the same. */
export function takenModuleName(
  names: ModuleNamePair,
  others: ShownNames,
  own?: string,
): keyof ModuleNamePair | null {
  const taken = new Set(
    [...others].flatMap(([module, shown]) => (module === own ? [] : shown.map(foldCase))),
  );
  if (taken.has(foldCase(names.plural))) return "plural";
  return taken.has(foldCase(names.singular)) ? "singular" : null;
}

/** View names of the shared template under the name the organization gave the module. */
export const withPlural = (name: string, module: string, plural: string): string =>
  name.replace(madePluralLabel(module), () => plural);
