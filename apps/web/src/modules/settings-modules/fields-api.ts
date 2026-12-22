import type { LayoutDefinition } from "@crm/core/customization";

export type FieldsApiResult =
  | { ok: true; revision: string }
  /** `message` is what the server said; empty when it gave no reason. */
  | { ok: false; stale: boolean; message: string };

type Command = Record<string, unknown>;

const PATHS = {
  fields: "/crm/v2.2/settings/fields",
  layouts: "/crm/v2.1/settings/layouts",
  mapping: "/crm/v2.2/settings/conversion_mapping",
};

/** The reasons under `details.fields`; the message above them only points at a form. */
function reasons(details: unknown): string[] {
  const fields = (details as { fields?: unknown } | null | undefined)?.fields;
  if (!fields || typeof fields !== "object") return [];
  return Object.values(fields).flatMap((value) =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [],
  );
}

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
    const res = await fetch(`${PATHS[resource]}?module=${encodeURIComponent(module)}`, {
      method,
      headers: { "Content-Type": "application/json", "X-CRM-ORG": orgSlug },
      body: JSON.stringify({ expectedRevision, command }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      revision?: string;
      code?: string;
      message?: string;
      details?: unknown;
    };
    if (res.ok && typeof body.revision === "string") return { ok: true, revision: body.revision };
    if (body.code === "SCHEMA_REVISION_MISMATCH" || res.status === 409) {
      return { ok: false, stale: true, message: "" };
    }
    const why = reasons(body.details);
    return {
      ok: false,
      stale: false,
      message: why.length ? why.join(" ") : (body.message ?? ""),
    };
  } catch {
    return { ok: false, stale: false, message: "" };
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
  return layout.sections.filter((section) => !IMAGE_SECTION.test(section.label));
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
