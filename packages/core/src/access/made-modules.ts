import { schema } from "@crm/db";
import { and, eq } from "drizzle-orm";
import { errorText, NotFoundError, ValidationError } from "../errors";
import { sharedMadeModules } from "../records/fixture/made/service";
import { isMadeModule } from "../records/made-modules";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { type ModuleApiName, type ProfilePermissions, parseStoredPermissions } from "./catalogue";
import { bumpAccessVersion } from "./seed";

/**
 * Refuses the name of a made module the organization does not have, or of a team module, whose
 * rights its own profiles decide.
 */
export async function assertOwnModules(ctx: OrgContext, modules: readonly string[]): Promise<void> {
  if (!modules.some(isMadeModule)) return;
  const own = new Set<string>(await sharedMadeModules(ctx));
  if (modules.some((module) => isMadeModule(module) && !own.has(module)))
    throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
}

/** The profiles of the organization somebody can choose from. */
async function profilesOf(tx: Transaction, orgId: string) {
  return tx
    .select({
      id: schema.accessProfiles.id,
      name: schema.accessProfiles.name,
      kind: schema.accessProfiles.kind,
      permissions: schema.accessProfiles.permissions,
    })
    .from(schema.accessProfiles)
    .where(eq(schema.accessProfiles.organizationId, orgId));
}

/** For the people who may make modules; they need not be allowed to manage users. */
export async function profileChoices(ctx: OrgContext): Promise<
  {
    id: string;
    name: string;
    kind: string;
    /** Whether the profile may open a made module. */
    opens(module: string): boolean;
  }[]
> {
  const rows = await withOrg(ctx, (tx) => profilesOf(tx, ctx.orgId));
  return rows
    .map(({ id, name, kind, permissions }) => {
      const { modules } = parseStoredPermissions(permissions);
      return {
        id,
        name,
        kind,
        opens: (module: string) =>
          kind === "administrator" || Boolean(modules[module as ModuleApiName]?.view),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function assertProfiles(ctx: OrgContext, ids: readonly string[]): Promise<void> {
  const known = new Set((await profileChoices(ctx)).map((profile) => profile.id));
  if (ids.some((id) => !known.has(id)))
    throw new ValidationError({
      profileIds: [errorText("moduleProfileUnknown", "Choose profiles of this organization.")],
    });
}

/** Lead conversion and cadences know fixed modules; seeing every record is a separate decision. */
function withModule(
  permissions: ProfilePermissions,
  module: ModuleApiName,
  granted: boolean,
): ProfilePermissions {
  const next = structuredClone(permissions);
  delete (next.modules as Partial<ProfilePermissions["modules"]>)[module];
  if (granted) next.modules[module] = { view: true, create: true, edit: true, delete: true };
  // A tool the profile uses on some other module works on the new one, too.
  const tool = (list: readonly ModuleApiName[], follows = true) => {
    const others = list.filter((name) => name !== module);
    return granted && follows && others.length ? [...others, module] : others;
  };
  next.importModules = tool(next.importModules);
  next.exportModules = tool(next.exportModules);
  next.email = {
    send: tool(next.email.send),
    mass: tool(next.email.mass),
    delete: tool(next.email.delete),
  };
  next.tools = {
    ...next.tools,
    massUpdate: tool(next.tools.massUpdate),
    massDelete: tool(next.tools.massDelete),
    changeOwner: tool(next.tools.changeOwner),
    massTransfer: tool(next.tools.massTransfer),
    share: tool(next.tools.share),
    printView: tool(next.tools.printView),
    findAndMerge: tool(next.tools.findAndMerge),
    lock: tool(next.tools.lock),
    convert: tool(next.tools.convert, false),
    enrollInCadence: tool(next.tools.enrollInCadence, false),
  };
  next.admin = {
    ...next.admin,
    viewAllRecords: tool(next.admin.viewAllRecords, false),
    modifyAllRecords: tool(next.admin.modifyAllRecords, false),
  };
  return next;
}

/**
 * Sets the rights of a made module from nothing: records are private, the chosen profiles may use
 * it. Safe to repeat. Without profiles it removes every trace of the module.
 */
export async function setModuleAccess(
  ctx: OrgContext,
  module: string,
  profileIds: readonly string[] | null,
): Promise<void> {
  const name = module as ModuleApiName;
  await withOrg(ctx, async (tx) => {
    await tx
      .select({ id: schema.organizations.id })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.orgId))
      .for("no key update");
    for (const table of [
      schema.accessFieldPermissions,
      schema.accessSharingRules,
      schema.accessModuleDefaults,
    ])
      await tx
        .delete(table)
        .where(and(eq(table.organizationId, ctx.orgId), eq(table.module, module)));
    if (profileIds)
      await tx
        .insert(schema.accessModuleDefaults)
        .values({ organizationId: ctx.orgId, module, level: "private" });
    for (const profile of await profilesOf(tx, ctx.orgId)) {
      if (profile.kind === "administrator") continue;
      const next = withModule(
        parseStoredPermissions(profile.permissions),
        name,
        profileIds?.includes(profile.id) ?? false,
      );
      await tx
        .update(schema.accessProfiles)
        .set({ permissions: next })
        .where(
          and(
            eq(schema.accessProfiles.organizationId, ctx.orgId),
            eq(schema.accessProfiles.id, profile.id),
          ),
        );
    }
    await bumpAccessVersion(tx, ctx.orgId);
  });
}
