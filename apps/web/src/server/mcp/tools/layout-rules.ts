import { layoutRuleInputSchema } from "@crm/core/customization";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getCustomizationService } from "@/lib/customization";
import { getMadeModules } from "@/lib/made-modules";
import { defineTool, type ToolContext } from "../tool";
import { builderWords } from "../tool-words";
import { executeSetup, findField, findSection, moduleName, readSetup } from "./module-setup";
import { changeEffect, newEffect, schemaRevisionInput } from "./settings";

async function rulesService({ ctx }: ToolContext, module: string) {
  await requireActionPermission(ctx, { configure: "$module" }, { query: { module } });
  await getMadeModules(ctx).list();
  return getCustomizationService(ctx).prepare();
}

const base = { module: moduleName, revision: schemaRevisionInput };
const id = z.string().min(1).max(120);
const rule = layoutRuleInputSchema.describe(
  "Fields by API name or id, sections by name or id. Criteria are {field,comparator,value} or {groupOperator,group}.",
);

type Rule = z.infer<typeof rule>;
type RuleCriteria = Rule["conditions"][number]["criteria"];

/** The rule with the ids it is stored under in place of the names a client knows. */
async function withIds(tools: ToolContext, module: string, rule: Rule): Promise<Rule> {
  const setup = await readSetup(tools, module);
  const { layout } = setup;
  if (!layout) return rule;
  const field = (name: string) => findField(setup, name).id;
  const criteria = (part: RuleCriteria): RuleCriteria =>
    "group" in part
      ? { ...part, group: part.group.map(criteria) }
      : { ...part, field: field(part.field) };
  return {
    ...rule,
    primaryField: field(rule.primaryField),
    conditions: rule.conditions.map((condition) => ({
      criteria: criteria(condition.criteria),
      showFields: condition.showFields.map(field),
      showSections: condition.showSections.map((name) => findSection(setup, layout, name).id),
      requireFields: condition.requireFields.map(field),
    })),
  };
}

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
        { type: "layoutRule.save", rule: await withIds(tools, module, rule) },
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
          ? { type: "layoutRule.save", ruleId: id, rule: await withIds(tools, module, rule) }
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
