import { VIEW_ACCESS } from "@crm/core/records";
import { assertViewUnused } from "@crm/core/records/view-states";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { decodeViewInput, encodeView, invalid } from "@/lib/api/wire/codec";
import { defineTool } from "../tool";
import { builderWords } from "../tool-words";
import { fieldInput, moduleName } from "./module-setup";
import { readModule } from "./modules";
import { changeEffect, DEFINITION_ANSWER_LIMIT, newEffect } from "./settings";

const target = { module: moduleName, id: z.string().min(1).max(120) };
const definition = {
  name: z.string().trim().min(1),
  columns: z.array(fieldInput).min(1),
  criteria: z
    .looseObject({})
    .nullable()
    .optional()
    .describe(
      "Criteria in wire format: field.api_name, comparator and value, or group_operator (AND/OR) and group.",
    ),
  related_modules: z.array(z.looseObject({})).optional(),
  sort_by: fieldInput.nullable().optional(),
  sort_order: z.enum(["asc", "desc"]).optional(),
  access_type: z.enum(VIEW_ACCESS).optional(),
  shared_to: z
    .array(z.strictObject({ type: z.enum(["users", "roles"]), id: z.string().min(1) }))
    .optional(),
  locked: z.boolean().optional(),
};
const viewOf = ({ columns, ...rest }: z.output<z.ZodObject<typeof definition>>) =>
  decodeViewInput({ fields: columns.map((api_name) => ({ api_name })), ...rest });

export const viewTools = [
  defineTool({
    name: "createCustomView",
    ...builderWords("createCustomView"),
    access: "execute",
    effect: newEffect,
    input: z.strictObject({ module: moduleName, ...definition }),
    module: ({ module }) => module,
    async run({ ctx, records }, { module, ...input }) {
      await requireActionPermission(ctx, { tool: "manageViews" });
      return encodeView(await (records.createView?.(module, viewOf(input)) ?? invalid("module")));
    },
  }),
  defineTool({
    name: "updateCustomView",
    ...builderWords("updateCustomView"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject({ ...target, ...definition }),
    module: ({ module }) => module,
    async run({ ctx, records }, { module, id, ...input }) {
      await requireActionPermission(ctx, { tool: "manageViews" });
      return encodeView(
        await (records.updateView?.(module, id, viewOf(input)) ?? invalid("module")),
      );
    },
  }),
  defineTool({
    name: "deleteCustomView",
    ...builderWords("deleteCustomView"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject(target),
    module: ({ module }) => module,
    async run({ ctx, records }, { module, id }) {
      await requireActionPermission(ctx, { tool: "manageViews" });
      await records.getView(module, id);
      await assertViewUnused(ctx, module, id);
      await (records.deleteView?.(module, id) ?? invalid("module"));
      return { id };
    },
  }),
  defineTool({
    name: "getCustomViewById",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getCustomViewById"),
    access: "read",
    input: z.strictObject(target),
    module: ({ module }) => module,
    async run(tools, { module, id }) {
      const { apiName } = await readModule(tools, module);
      return encodeView(await tools.records.getView(apiName, id));
    },
  }),
] as const;
