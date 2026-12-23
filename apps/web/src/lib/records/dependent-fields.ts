"use client";

import type { FieldDefinition, FieldValue, ModuleMetadata } from "@crm/core/records";
import { dependentWrites, offeredField } from "@crm/core/records/field-dependencies";
import { useUiTranslations } from "@/i18n/client-provider";

type Values = Readonly<Record<string, FieldValue | undefined>>;

/** What a form needs to follow the field mappings of its module. */
export interface DependentFields {
  /** The field with only the options that the other values allow. */
  offered: <Field extends FieldDefinition>(field: Field, values: Values) => Field;
  /**
   * Child values that no longer fit once `writes` are made, among the fields the form shows, with
   * the note that says so next to each of them.
   */
  cleared: (
    values: Values,
    writes: Readonly<Record<string, FieldValue>>,
  ) => { writes: Record<string, FieldValue>; notes: Record<string, string> };
}

export function useDependentFields(
  metadata: Pick<ModuleMetadata, "fieldDependencies" | "fields"> | null | undefined,
): DependentFields {
  const t = useUiTranslations();
  const dependencies = metadata?.fieldDependencies;
  const label = (name: string) =>
    metadata?.fields.find((field) => field.apiName === name)?.label ?? name;
  return {
    offered: (field, values) => offeredField(dependencies, field, values),
    cleared: (values, writes) => {
      const cleared = dependentWrites(dependencies, { ...values, ...writes }, Object.keys(writes));
      const notes = Object.fromEntries(
        Object.keys(cleared).map((child) => [
          child,
          t("records.form.dependentCleared", {
            parent: label(dependencies?.find((item) => item.child === child)?.parent ?? ""),
          }),
        ]),
      );
      return { writes: cleared, notes };
    },
  };
}
