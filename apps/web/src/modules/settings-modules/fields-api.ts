import type { LayoutDefinition } from "@crm/core/customization";

export type FieldsApiResult =
  | { ok: true; revision: string }
  /** Why the server refused it, in the user's language; empty when it gave no reason. */
  | { ok: false; stale: boolean; message: string };

type Command = Record<string, unknown>;

const PATHS = {
  fields: "/crm/v2.2/settings/fields",
  layouts: "/crm/v2.1/settings/layouts",
  module: "/crm/v2.2/settings/modules",
  layoutRules: "/crm/v2.2/settings/layout_rules",
  fieldDependencies: "/crm/v2.2/settings/map_dependency",
  validationRules: "/crm/v2.2/settings/validation_rules",
  mapping: "/crm/v2.2/settings/conversion_mapping",
};

/** Sends one revisioned customization command to the existing settings routes. */
export async function sendFieldCommand(
  orgSlug: string,
  module: string,
  method: "POST" | "PATCH" | "DELETE",
  resource: keyof typeof PATHS,
  expectedRevision: string,
  command: Command,
): Promise<FieldsApiResult> {
  try {
    const name = encodeURIComponent(module);
    const path = PATHS[resource];
    const res = await fetch(resource === "module" ? `${path}/${name}` : `${path}?module=${name}`, {
      method,
      headers: { "Content-Type": "application/json", "X-CRM-ORG": orgSlug },
      body: JSON.stringify({ expectedRevision, command }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      revision?: string;
      code?: string;
      message?: unknown;
    };
    if (res.ok && typeof body.revision === "string") return { ok: true, revision: body.revision };
    if (body.code === "SCHEMA_REVISION_MISMATCH") {
      return { ok: false, stale: true, message: "" };
    }
    return {
      ok: false,
      stale: false,
      message: typeof body.message === "string" ? body.message : "",
    };
  } catch {
    return { ok: false, stale: false, message: "" };
  }
}

export interface FieldUse {
  kind: string;
  /** Empty for an assignment threshold: `module` names it. */
  name: string;
  module?: string;
}
/** What uses the field; null when the server gave no answer. */
export async function loadFieldUses(
  orgSlug: string,
  module: string,
  fieldId: string,
): Promise<FieldUse[] | null> {
  try {
    const query = new URLSearchParams({ module, id: fieldId });
    const res = await fetch(`${PATHS.fields}/uses?${query}`, { headers: { "X-CRM-ORG": orgSlug } });
    return res.ok ? ((await res.json()) as { uses: FieldUse[] }).uses : null;
  } catch {
    return null;
  }
}

function shortestColumn(columns: readonly (readonly string[])[]): number {
  let best = 0;
  columns.forEach((column, i) => {
    if (column.length < (columns[best]?.length ?? 0)) best = i;
  });
  return best;
}

/** The section holding the record's picture; the record page draws it without its fields. */
const IMAGE_SECTION = / Image$/;

/** Sections that can take a field, in layout order. */
export function fieldSections(layout: LayoutDefinition) {
  return layout.sections.filter(
    (section) =>
      !IMAGE_SECTION.test(section.label) && !section.fields.includes("field:Record_Image"),
  );
}

/** The section a field is drawn in; empty when it is unused. */
export function sectionOf(layout: LayoutDefinition, id: string): string {
  return layout.sections.find((s) => s.columns.some((column) => column.includes(id)))?.id ?? "";
}

/** Drops a field from the layout, which makes it an unused field. */
export function withFieldRemoved(layout: LayoutDefinition, id: string): LayoutDefinition {
  return {
    ...layout,
    sections: layout.sections.map((section) => ({
      ...section,
      fields: section.fields.filter((v) => v !== id),
      columns: section.columns.map((column) => column.filter((v) => v !== id)),
    })),
  };
}

/** Places a field at the end of a section's shortest column, and nowhere else. */
export function withFieldPlaced(
  layout: LayoutDefinition,
  id: string,
  sectionId = fieldSections(layout)[0]?.id,
): LayoutDefinition {
  const rest = withFieldRemoved(layout, id);
  return {
    ...rest,
    sections: rest.sections.map((section) => {
      if (section.id !== sectionId) return section;
      const target = shortestColumn(section.columns);
      return {
        ...section,
        fields: [...section.fields, id],
        columns: section.columns.map((column, c) => (c === target ? [...column, id] : column)),
      };
    }),
  };
}
