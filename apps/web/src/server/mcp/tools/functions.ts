import { functionCodeSchema, functionInputSchema } from "@crm/core/functions/model";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getFunctions } from "@/lib/functions";
import { defineTool, type ToolContext } from "../tool";
import { builderWords } from "../tool-words";
import {
  changeEffect,
  DEFINITION_ANSWER_LIMIT,
  idArgs,
  idInput,
  newEffect,
  noted,
  revisionInput,
} from "./settings";

async function service({ ctx }: ToolContext) {
  await requireActionPermission(ctx, { admin: "manageAutomation" });
  return getFunctions();
}

const code = functionCodeSchema.strict();
const details = functionInputSchema.strict();

export const functionTools = [
  defineTool({
    name: "getFunctions",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getFunctions"),
    access: "read",
    input: z.strictObject({}),
    run: async (tools) => (await service(tools)).list(tools.ctx),
  }),
  defineTool({
    name: "getFunctionCode",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getFunctionCode"),
    access: "read",
    input: idArgs,
    run: async (tools, { id }) => (await service(tools)).get(tools.ctx, id),
  }),
  defineTool({
    name: "createFunctions",
    ...builderWords("createFunctions"),
    access: "execute",
    effect: newEffect,
    input: z.strictObject({ ...details.shape, source: code.optional() }),
    async run(tools, { source, ...input }) {
      const saved = await (await service(tools)).create(tools.ctx, input, source);
      return noted(tools.ctx, "functions", "created", saved);
    },
  }),
  defineTool({
    name: "updateFunction",
    ...builderWords("updateFunction"),
    access: "execute",
    effect: changeEffect,
    input: z
      .strictObject({
        id: idInput,
        revision: revisionInput,
        details: details.optional(),
        source: code.optional(),
      })
      .refine(
        ({ details, source }) => Boolean(details || source),
        "Supply details, source or both.",
      ),
    async run(tools, { id, revision, details, source }) {
      const fn = await service(tools);
      const saved = source
        ? await fn.save(tools.ctx, id, source, revision, null, details)
        : await fn.rename(tools.ctx, id, details, revision);
      if (saved.revision !== revision) await noted(tools.ctx, "functions", "updated", saved);
      return saved;
    },
  }),
  defineTool({
    name: "deleteFunction",
    ...builderWords("deleteFunction"),
    access: "execute",
    effect: changeEffect,
    input: idArgs,
    async run(tools, { id }) {
      const fn = await service(tools);
      const gone = await fn.get(tools.ctx, id);
      await fn.remove(tools.ctx, id);
      await noted(tools.ctx, "functions", "deleted", gone);
      return { id };
    },
  }),
];
