import { MAX_MODULE_NAME } from "@crm/core/records/made-modules";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { errorLanguage } from "@/lib/api/server";
import { getCustomizationService } from "@/lib/customization";
import { getMadeModules } from "@/lib/made-modules";
import { defineTool } from "../tool";
import { builderWords } from "../tool-words";
import { executeSetup, moduleName } from "./module-setup";
import { changeEffect, idInput, newEffect, noted, schemaRevisionInput } from "./settings";

const label = z.string().trim().min(1).max(MAX_MODULE_NAME);

export const createModules = defineTool({
  name: "createModules",
  ...builderWords("createModules"),
  access: "execute",
  effect: newEffect,
  input: z.strictObject({
    singular: label,
    plural: label,
    profiles: z.array(idInput),
  }),
  async run({ ctx }, { singular, plural, profiles }) {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const made = await getMadeModules(ctx).create({
      singular,
      plural,
      profileIds: profiles,
      language: await errorLanguage(ctx.userId),
    });
    await noted(ctx, "modules_fields", "created", { id: made.apiName, name: made.plural });
    return { module: made.apiName, singular: made.singular, plural: made.plural };
  },
});

export const updateModules = defineTool({
  name: "updateModules",
  ...builderWords("updateModules"),
  access: "execute",
  effect: changeEffect,
  input: z
    .strictObject({
      module: moduleName,
      revision: schemaRevisionInput,
      singular: label.optional(),
      plural: label.optional(),
    })
    .refine(
      ({ singular, plural }) => Boolean(singular || plural),
      "Supply a singular or plural label.",
    ),
  module: ({ module }) => module,
  async run(tools, { module, revision, singular, plural }) {
    await requireActionPermission(tools.ctx, { configure: "$module" }, { query: { module } });
    await getMadeModules(tools.ctx).list();
    const service = await getCustomizationService(tools.ctx).prepare();
    const result = await executeSetup(tools, service, module, revision, {
      type: "module.patch",
      properties: {
        ...(singular ? { singularLabel: singular } : {}),
        ...(plural ? { pluralLabel: plural } : {}),
      },
    });
    return { module, singular, plural, ...result };
  },
});
