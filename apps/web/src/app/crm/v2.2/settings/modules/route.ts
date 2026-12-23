import { getAccessSnapshot, isClosedTeamModule, toClientPermissions } from "@crm/core/access";
import { ValidationError } from "@crm/core/errors";
import type { MadeModuleSummary } from "@crm/core/records/made-modules";
import { onlyKeys } from "@/lib/api/only-keys";
import { apiRoute, errorLanguage } from "@/lib/api/server";
import { getMadeModules } from "@/lib/made-modules";
import { jsonBody } from "@/server/access/route";

export const dynamic = "force-dynamic";

const encode = ({ apiName, singular, plural, hidden, team }: MadeModuleSummary) => ({
  api_name: apiName,
  singular_label: singular,
  plural_label: plural,
  generated_type: team ? "team" : "custom",
  visible: !hidden,
});

/** The modules administrators of the organization made, as far as the caller may see them. */
export const GET = apiRoute(
  async ({ ctx }) => {
    const [made, snapshot] = await Promise.all([
      getMadeModules(ctx).list(),
      getAccessSnapshot(ctx),
    ]);
    const { admin, modules } = toClientPermissions(
      snapshot,
      made.map(({ apiName }) => apiName),
    );
    return {
      modules: made
        .filter(
          ({ apiName }) =>
            !isClosedTeamModule(snapshot, apiName) &&
            (admin.moduleCustomization || modules[apiName]?.view),
        )
        .map(encode),
    };
  },
  { permission: { memberOnly: "Lists only the modules the caller's profile can view." } },
);

/** Body: `{ modules: [{ singular_label, plural_label, profiles: [{ id }] }] }`, one module a time. */
export const POST = apiRoute(
  async ({ ctx, request }) => {
    const { modules } = await jsonBody(request, ["modules"]);
    const [module] = Array.isArray(modules) && modules.length === 1 ? modules : [];
    if (!module || typeof module !== "object")
      throw new ValidationError({ modules: ["Send one module."] });
    const {
      singular_label,
      plural_label,
      profiles = [],
    } = onlyKeys(module as Record<string, unknown>, ["singular_label", "plural_label", "profiles"]);
    const ids = Array.isArray(profiles)
      ? profiles.map((profile: { id?: unknown } | null) => profile?.id)
      : [undefined];
    if (!ids.every((id) => typeof id === "string"))
      throw new ValidationError({ profileIds: ["Name each profile by its id."] });
    const created = await getMadeModules(ctx).create({
      singular: singular_label,
      plural: plural_label,
      profileIds: ids,
      language: await errorLanguage(ctx.userId),
    });
    return { modules: [encode(created)] };
  },
  { permission: { admin: "moduleCustomization" } },
);

/**
 * Body: `{ modules: [{ api_name, visible? }] }`. Shows or hides made modules; the ones named take
 * their places in the menu in the order they are sent. Names change with `PATCH` on one module.
 */
export const PUT = apiRoute(
  async ({ ctx, request }) => {
    const { modules } = await jsonBody(request, ["modules"]);
    const entries = Array.isArray(modules) ? (modules as Record<string, unknown>[]) : [];
    if (
      !entries.length ||
      !entries.every(
        (entry) =>
          typeof entry?.api_name === "string" &&
          (entry.visible === undefined || typeof entry.visible === "boolean"),
      )
    )
      throw new ValidationError({ modules: ["Send the API name of each module."] });
    for (const entry of entries) onlyKeys(entry, ["api_name", "visible"]);
    const service = getMadeModules(ctx);
    await service.arrange(
      entries.map(({ api_name, visible }) => ({
        apiName: String(api_name),
        ...(visible === undefined ? {} : { visible: visible === true }),
      })),
    );
    const snapshot = await getAccessSnapshot(ctx);
    return {
      modules: (await service.list())
        .filter(({ apiName }) => !isClosedTeamModule(snapshot, apiName))
        .map(encode),
    };
  },
  { permission: { configure: "$module" } },
);
