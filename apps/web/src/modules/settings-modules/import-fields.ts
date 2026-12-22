import { fieldOf, newDraft } from "./field-draft";
import { sendFieldCommand } from "./fields-api";

const FIELDS_PATH = "/crm/v2.2/settings/fields";
/** A field label longer than the field dialog allows is cut at this length. */
const MAX_LABEL = 100;

/**
 * Creates one single line field per label with the same commands as Modules and Fields. The
 * fields are not placed on the layout: an administrator places them there, as for any field
 * added without a section. Throws with the server's reason when a field is refused.
 */
export async function createImportFields(
  orgSlug: string,
  module: string,
  labels: readonly string[],
): Promise<{ apiName: string; label: string }[]> {
  const res = await fetch(`${FIELDS_PATH}?module=${encodeURIComponent(module)}`, {
    headers: { "X-CRM-ORG": orgSlug },
  });
  if (!res.ok) throw new Error("");
  const body = (await res.json()) as { fields?: { api_name?: string }[]; revision?: string };
  let revision = body.revision ?? "";
  const taken = new Set((body.fields ?? []).flatMap((field) => field.api_name ?? []));
  const created: { apiName: string; label: string }[] = [];
  for (const raw of labels) {
    const label = raw.trim().slice(0, MAX_LABEL);
    const field = fieldOf({ ...newDraft("", module), label }, taken);
    const result = await sendFieldCommand(orgSlug, module, "POST", "fields", revision, {
      type: "field.create",
      field,
    });
    if (!result.ok) throw new Error(result.message);
    revision = result.revision;
    taken.add(field.apiName);
    created.push({ apiName: field.apiName, label });
  }
  return created;
}
