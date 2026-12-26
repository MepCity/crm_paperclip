import {
  type ComponentDefinition,
  componentDefinitionSchema,
  componentHeadSchema,
  createComponentSchema,
  UI_COMPONENT_LIMITS,
} from "@crm/core/ui-components/model";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getUiComponents } from "@/lib/ui-components";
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
  await requireActionPermission(ctx, { admin: "moduleCustomization" });
  return getUiComponents();
}

const definition = componentDefinitionSchema
  .transform(
    (value): ComponentDefinition => ({
      ...value,
      design: { ...value.design, rules: [] },
    }),
  )
  .describe(
    "Version 1 component with design, variables and queries. Read an existing definition with getComponents.",
  );
const draft = { ...componentHeadSchema.shape, definition, id: idInput, revision: revisionInput };

export const componentTools = [
  defineTool({
    name: "getComponents",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getComponents"),
    access: "read",
    input: z.strictObject({ id: idInput.optional() }),
    async run(tools, { id }) {
      const components = await service(tools);
      return id ? components.get(tools.ctx, id) : components.list(tools.ctx);
    },
  }),
  defineTool({
    name: "createComponent",
    ...builderWords("createComponent"),
    access: "execute",
    effect: newEffect,
    input: createComponentSchema.extend({ definition: definition.optional() }).strict(),
    async run(tools, { definition, ...input }) {
      const made = await (await service(tools)).create(tools.ctx, input, definition ?? null);
      return noted(tools.ctx, "ui_components", "created", made);
    },
  }),
  defineTool({
    name: "updateComponent",
    ...builderWords("updateComponent"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject(draft),
    async run(tools, { id, revision, ...input }) {
      const saved = await (await service(tools)).saveDraft(tools.ctx, id, revision, input);
      return noted(tools.ctx, "ui_components", "updated", saved);
    },
  }),
  defineTool({
    name: "publishComponent",
    ...builderWords("publishComponent"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject({ ...draft, note: z.string().max(UI_COMPONENT_LIMITS.note).default("") }),
    async run(tools, { id, revision, note, ...input }) {
      const saved = await (await service(tools)).publish(tools.ctx, id, revision, input, note);
      return noted(tools.ctx, "ui_components", "published", saved);
    },
  }),
  defineTool({
    name: "deleteComponent",
    ...builderWords("deleteComponent"),
    access: "execute",
    effect: changeEffect,
    input: idArgs,
    async run(tools, { id }) {
      const gone = await (await service(tools)).remove(tools.ctx, id);
      await noted(tools.ctx, "ui_components", "deleted", gone);
      return { id };
    },
  }),
];
