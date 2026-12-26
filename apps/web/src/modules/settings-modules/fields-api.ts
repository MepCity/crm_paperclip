import type { LayoutSaveResult } from "@crm/core/customization";

export {
  fieldSections,
  sectionOf,
  withFieldPlaced,
  withFieldRemoved,
} from "@crm/core/customization/layout-placement";

export type FieldsApiResult =
  | { ok: true; revision: string; savedLayout?: LayoutSaveResult }
  /** Why the server refused it, in the user's language; empty when it gave no reason. */
  | { ok: false; stale: boolean; message: string; fields?: Record<string, string[]> };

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
      details?: { fields?: Record<string, string[]> };
      savedLayout?: LayoutSaveResult;
    };
    if (res.ok && typeof body.revision === "string")
      return {
        ok: true,
        revision: body.revision,
        ...(body.savedLayout ? { savedLayout: body.savedLayout } : {}),
      };
    if (body.code === "SCHEMA_REVISION_MISMATCH") {
      return { ok: false, stale: true, message: "" };
    }
    return {
      ok: false,
      stale: false,
      message: typeof body.message === "string" ? body.message : "",
      ...(body.details?.fields ? { fields: body.details.fields } : {}),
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
