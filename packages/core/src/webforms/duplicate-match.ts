import type { Criteria, FieldValue } from "../records/contract";
import { fixtureModules } from "../records/fixture/registry";
import type { WebformModule } from "./types";

export function defaultModuleView(module: WebformModule): string {
  const views = fixtureModules[module]?.views ?? [];
  return (views.find((view) => view.isDefault) ?? views[0])?.id ?? `all-${module.toLowerCase()}`;
}

/**
 * The records a submission is a duplicate of: any unique field with the same value, and the
 * e-mail address of a person. Null when the submission has nothing to compare.
 */
export function duplicateCriteria(
  module: WebformModule,
  submitted: Readonly<Record<string, unknown>>,
  ignored: ReadonlySet<string> = new Set(),
): Criteria | null {
  const names = new Set(
    (fixtureModules[module]?.metadata.fields ?? [])
      .filter((field) => field.unique)
      .map((field) => field.apiName),
  );
  if (module === "Leads" || module === "Contacts") names.add("Email");
  const group: Criteria[] = [];
  for (const field of names) {
    const value = submitted[field];
    if (ignored.has(field) || value === undefined || value === null || value === "") continue;
    group.push({ field, comparator: "equal", value: value as FieldValue });
  }
  return group.length ? { groupOperator: "or", group } : null;
}
