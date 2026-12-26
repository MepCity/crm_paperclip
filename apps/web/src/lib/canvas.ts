import type { OrgContext } from "@crm/core";
import { can, catalogueNameOf, getAccessSnapshot, permittedAccess } from "@crm/core/access";
import { type CanvasModule, type CanvasService, createCanvasService } from "@crm/core/canvas";
import { NotFoundError } from "@crm/core/errors";
import { isSystemGiven, type ModuleApiName } from "@crm/core/records";
import { moduleViewAllowed } from "@crm/core/records/access-policy";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { english, turkish } from "@/i18n/catalogs";
import { customListId, isMadeList, linkedListId, listModule } from "@/modules/canvas/list-modules";
import { requireActionPermission } from "./access/action-guard";
import { getCustomizationCoordinator } from "./customization";
import { getRecordService } from "./records";

const whole = (ctx: OrgContext, module: string) =>
  createFixtureRecordService(ctx, {
    system: true,
    schema: getCustomizationCoordinator(),
  }).getModule(module as ModuleApiName);

/** The names a field goes by: its own, and the translation of a built-in one. */
function fieldNames(label: string): string[] {
  const own: Readonly<Record<string, string>> = turkish.metadata.fields;
  return [
    label,
    ...Object.entries(english.metadata.fields).flatMap(([key, name]) =>
      name === label && own[key] ? [own[key]] : [],
    ),
  ];
}

/** What the caller may see of a module, next to all there is of it. */
async function readModule(ctx: OrgContext, module: string): Promise<CanvasModule | null> {
  const access = await getAccessSnapshot(ctx);
  if (!moduleViewAllowed(access, module)) return null;
  try {
    const [seen, all] = await Promise.all([
      getRecordService(ctx).getModuleProjection(module as ModuleApiName),
      whole(ctx, module),
    ]);
    const readable = new Set(seen.fields.map((field) => field.apiName));
    const hidden = all.fields.filter((field) => !readable.has(field.apiName));
    // Their ids name a module and a field, so somebody who may not see those gets no such part.
    const made = new Set([
      ...(seen.linkedLists ?? []).map(({ module: holder, field }) => linkedListId(holder, field)),
      ...fixtureCustomizationPort()
        .customLookups(ctx.orgId)
        .filter(
          ({ module: holder, field, targets }) =>
            targets.includes(module) &&
            can(access, catalogueNameOf(holder), "view") &&
            permittedAccess(access, catalogueNameOf(holder), field) !== "hidden",
        )
        .map(({ module: holder, field }) => customListId(holder, field)),
    ]);
    const formLayout = new Set(all.layout.flatMap((section) => section.fields));
    return {
      fields: seen.fields,
      label: seen.pluralLabel,
      formFields: all.fields.filter(
        (field) =>
          formLayout.has(field.apiName) &&
          !isSystemGiven(field) &&
          (field.views.create || field.views.edit),
      ),
      layoutIds: [seen.layoutId],
      readable,
      hidden: new Set(hidden.map((field) => field.apiName)),
      hiddenNames: hidden.flatMap((field) => fieldNames(field.label)),
      opensList: (id) => {
        if (isMadeList(id)) return made.has(id);
        const related = listModule(id);
        return related === null || moduleViewAllowed(access, related);
      },
    };
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

let service: CanvasService | undefined;

/** Page designs; who may do what is decided inside. */
export const getCanvas = (): CanvasService =>
  (service ??= createCanvasService({
    assertManager: (ctx) => requireActionPermission(ctx, { admin: "moduleCustomization" }),
    assertHomeManager: (ctx) => requireActionPermission(ctx, { admin: "customizeHome" }),
    module: readModule,
    fieldNames: async (ctx, module) =>
      (await whole(ctx, module)).fields.map((field) => field.apiName),
  }));

export const recordDesignPermission = { module: "$module", action: "view" } as const;
