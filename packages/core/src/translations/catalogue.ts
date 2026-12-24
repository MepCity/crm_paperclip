import { closedModules } from "../access/team-setup";
import type { EffectiveModuleDefinition, ModuleBaseline } from "../customization/types";
import {
  fixtureCustomizationPort,
  fixtureMetadataBaselines,
  isDeletedModule,
  madeMetadataBaselines,
} from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import { keyParts, nameKey, type TranslatableName } from "./model";

/** A name as it is stored, and where it belongs. */
export type StoredName = Pick<TranslatableName, "key" | "source"> & {
  /** The product's own wording, not one the organization typed. */
  builtIn: boolean;
} & (
    | { kind: "Modules"; module: string; form: "singular" | "plural" }
    | { kind: "Layouts"; module: string }
    | { kind: "Sections"; module: string }
    | { kind: "Fields"; module: string; field: string; custom: boolean }
    | { kind: "PicklistValues"; module: string; field: string; value: string }
  );

let baselines: readonly ModuleBaseline[] | undefined;

/** Every name of one module that can be translated, in the order a person reads them. */
export function moduleNamesOf(
  module: Pick<
    EffectiveModuleDefinition,
    "apiName" | "singularLabel" | "pluralLabel" | "layouts" | "fields"
  >,
  baseline: ModuleBaseline | undefined,
): StoredName[] {
  const own = { module: module.apiName };
  const names: StoredName[] = [];
  for (const form of ["singular", "plural"] as const) {
    const source = module[`${form}Label`];
    names.push({
      kind: "Modules",
      ...own,
      form,
      key: nameKey("Modules", module.apiName, form),
      source,
      builtIn: source === baseline?.[`${form}Label`],
    });
  }
  const sections = new Set<string>();
  for (const layout of module.layouts) {
    const before = baseline?.layouts.find(({ id }) => id === layout.id);
    if (layout.label)
      names.push({
        kind: "Layouts",
        ...own,
        key: nameKey("Layouts", module.apiName, layout.id),
        source: layout.label,
        builtIn: layout.label === before?.label,
      });
    for (const { id, label } of layout.sections) {
      // Screens know a section by its title, so sections with one title share a translation.
      if (!label || sections.has(label)) continue;
      sections.add(label);
      names.push({
        kind: "Sections",
        ...own,
        key: nameKey("Sections", module.apiName, id),
        source: label,
        builtIn: before?.sections.some((section) => section.label === label) === true,
      });
    }
  }
  const values: StoredName[] = [];
  for (const { apiName, id, label, lifecycle, picklist } of module.fields) {
    if (lifecycle !== "active") continue;
    const before = baseline?.fields.find((field) => field.id === id);
    names.push({
      kind: "Fields",
      ...own,
      field: apiName,
      custom: !before,
      key: nameKey("Fields", module.apiName, apiName),
      source: label,
      builtIn: label === before?.label,
    });
    const known = new Map(before?.picklist?.map((o) => [o.storedValue, o.displayValue]));
    for (const { displayValue, storedValue } of picklist ?? [])
      values.push({
        kind: "PicklistValues",
        ...own,
        field: apiName,
        value: storedValue,
        key: nameKey("PicklistValues", module.apiName, apiName, storedValue),
        source: displayValue,
        builtIn: known.get(storedValue) === displayValue,
      });
  }
  return [...names, ...values];
}

/** The names in use in the organization, and which keys belong to a field or module it deleted. */
export async function organizationNames(
  ctx: OrgContext,
): Promise<{ names: StoredName[]; gone(key: string): boolean }> {
  const port = fixtureCustomizationPort();
  await port.open(ctx.orgId);
  const names: StoredName[] = [];
  const retired = new Set<string>();
  baselines ??= fixtureMetadataBaselines();
  const closed = await closedModules(ctx);
  for (const baseline of [...baselines, ...madeMetadataBaselines(ctx.orgId)]) {
    const module = baseline.apiName;
    if (closed.has(module)) continue;
    names.push(...moduleNamesOf(port.readEffectiveSync(ctx.orgId, module), baseline));
    for (const { apiName } of port.retiredFields(ctx.orgId, module))
      retired.add(JSON.stringify([module, apiName]));
  }
  return {
    names,
    gone: (key) => {
      const [kind, module, field] = keyParts(key);
      if (kind !== "RelatedLists" && isDeletedModule(ctx.orgId, module ?? "")) return true;
      return (
        (kind === "Fields" || kind === "PicklistValues") &&
        retired.has(JSON.stringify([module, field]))
      );
    },
  };
}
