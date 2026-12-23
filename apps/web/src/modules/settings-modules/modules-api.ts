import type { ModuleDeletion } from "@crm/core/records/made";

/** What the server answered: the API name of the module, or a text for each refused entry. */
export type ModuleResult =
  | { ok: true; module: string }
  | { ok: false; message: string; fields: Readonly<Record<string, string>> };

const PATH = "/crm/v2.2/settings/modules";

async function send(
  orgSlug: string,
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<ModuleResult> {
  try {
    const response = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json", "X-CRM-ORG": orgSlug },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const answer = (await response.json().catch(() => ({}))) as {
      modules?: { api_name?: string }[];
      message?: unknown;
      details?: { fields?: Record<string, unknown> };
    };
    if (response.ok) return { ok: true, module: answer.modules?.[0]?.api_name ?? "" };
    const fields = Object.entries(answer.details?.fields ?? {}).flatMap(([field, texts]) =>
      Array.isArray(texts) && typeof texts[0] === "string" ? [[field, texts[0]] as const] : [],
    );
    return {
      ok: false,
      message: typeof answer.message === "string" ? answer.message : "",
      fields: Object.fromEntries(fields),
    };
  } catch {
    return { ok: false, message: "", fields: {} };
  }
}

export const createModule = (
  orgSlug: string,
  input: { singular: string; plural: string; profileIds: readonly string[] },
) =>
  send(orgSlug, "POST", PATH, {
    modules: [
      {
        singular_label: input.singular,
        plural_label: input.plural,
        profiles: input.profileIds.map((id) => ({ id })),
      },
    ],
  });

/** Shows, hides or reorders made modules; the ones named take their places in the given order. */
export const arrangeModules = (
  orgSlug: string,
  modules: readonly { api_name: string; visible?: boolean }[],
) => send(orgSlug, "PUT", PATH, { modules });

export const deleteModule = (orgSlug: string, module: string) =>
  send(orgSlug, "DELETE", `${PATH}/${module}`);

export async function moduleDeletion(
  orgSlug: string,
  module: string,
): Promise<ModuleDeletion | null> {
  try {
    const response = await fetch(`${PATH}/${module}/deletion`, {
      headers: { "X-CRM-ORG": orgSlug },
      cache: "no-store",
    });
    return response.ok ? ((await response.json()) as { deletion: ModuleDeletion }).deletion : null;
  } catch {
    return null;
  }
}
