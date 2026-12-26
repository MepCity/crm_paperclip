import { layoutRuleInputSchema } from "@crm/core/customization";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getCustomizationService } from "@/lib/customization";
import { getMadeModules } from "@/lib/made-modules";
import { defineTool, type ToolContext } from "../tool";
import { builderWords } from "../tool-words";
import { executeSetup, moduleName } from "./module-setup";
import { changeEffect, newEffect, schemaRevisionInput } from "./settings";

async function rulesService({ ctx }: ToolContext, module: string) {
  await requireActionPermission(ctx, { configure: "$module" }, { query: { module } });
  await getMadeModules(ctx).list();
  return getCustomizationService(ctx).prepare();
}

const base = { module: moduleName, revision: schemaRevisionInput };
const id = z.string().min(1).max(120);
const rule = layoutRuleInputSchema.describe(
  "Use field and section IDs. Criteria are {field,comparator,value} or {groupOperator,group}.",
);

export const layoutRuleTools = [
  defineTool({
    name: "createLayoutRules",
    ...builderWords("createLayoutRules"),
    access: "execute",
    effect: newEffect,
    input: z.strictObject({ ...base, rule }),
    module: ({ module }) => module,
    async run(tools, { module, revision, rule }) {
      const service = await rulesService(tools, module);
      await executeSetup(
        tools,
        service,
        module,
        revision,
        { type: "layoutRule.save", rule },
        "layout_rules",
      );
      return service.layoutRules(module);
    },
  }),
  defineTool({
    name: "getLayoutRules",
    ...builderWords("getLayoutRules"),
    access: "read",
    input: z.strictObject({ module: moduleName }),
    module: ({ module }) => module,
    run: async (tools, { module }) => (await rulesService(tools, module)).layoutRules(module),
  }),
  defineTool({
    name: "updateLayoutRuleById",
    ...builderWords("updateLayoutRuleById"),
    access: "execute",
    effect: changeEffect,
    input: z
      .strictObject({ ...base, id, rule: rule.optional(), active: z.boolean().optional() })
      .refine(
        ({ rule, active }) => (rule === undefined) !== (active === undefined),
        "Supply rule or active.",
      ),
    module: ({ module }) => module,
    async run(tools, { module, revision, id, rule, active }) {
      const service = await rulesService(tools, module);
      return executeSetup(
        tools,
        service,
        module,
        revision,
        rule
          ? { type: "layoutRule.save", ruleId: id, rule }
          : { type: "layoutRule.activate", ruleId: id, active: active === true },
        "layout_rules",
      );
    },
  }),
  defineTool({
    name: "deleteLayoutRuleById",
    ...builderWords("deleteLayoutRuleById"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject({ ...base, id }),
    module: ({ module }) => module,
    async run(tools, { module, revision, id }) {
      const service = await rulesService(tools, module);
      return executeSetup(
        tools,
        service,
        module,
        revision,
        { type: "layoutRule.delete", ruleId: id },
        "layout_rules",
      );
    },
  }),
];
