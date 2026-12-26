import { customButtonInputSchema, customLinkInputSchema } from "@crm/core/custom-actions";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { customButtons, customLinks } from "@/server/custom-actions/service";
import { defineTool } from "../tool";
import { builderWords } from "../tool-words";
import { moduleName } from "./module-setup";
import {
  changeEffect,
  DEFINITION_ANSWER_LIMIT,
  idInput,
  newEffect,
  noted,
  revisionInput,
} from "./settings";

const base = { module: moduleName };
const target = { ...base, id: idInput };
const button = customButtonInputSchema.describe(
  "Pick the matching action. Use layout IDs for create, edit or details.",
);
const link = customLinkInputSchema;

export const buttonLinkTools = [
  defineTool({
    name: "getCustomButtons",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getCustomButtons"),
    access: "read",
    input: z.strictObject(base),
    module: ({ module }) => module,
    run: async ({ ctx }, { module }) => customButtons().list(ctx, module),
  }),
  defineTool({
    name: "createCustomButton",
    ...builderWords("createCustomButton"),
    access: "execute",
    effect: newEffect,
    input: z.strictObject({ ...base, button }),
    module: ({ module }) => module,
    async run({ ctx }, { module, button }) {
      await requireActionPermission(ctx, { configure: "$module" });
      const id = await customButtons().create(ctx, module, button);
      await noted(ctx, "custom_buttons", "created", { id, module, name: button.name });
      return { id };
    },
  }),
  defineTool({
    name: "updateCustomButton",
    ...builderWords("updateCustomButton"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject({ ...target, revision: revisionInput, button }),
    module: ({ module }) => module,
    async run({ ctx }, { module, id, revision, button }) {
      await requireActionPermission(ctx, { configure: "$module" });
      await customButtons().update(ctx, module, id, revision, button);
      await noted(ctx, "custom_buttons", "updated", { id, module, name: button.name });
      return { id, revision: revision + 1 };
    },
  }),
  defineTool({
    name: "deleteCustomButton",
    ...builderWords("deleteCustomButton"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject(target),
    module: ({ module }) => module,
    async run({ ctx }, { module, id }) {
      await requireActionPermission(ctx, { configure: "$module" });
      const name = await customButtons().remove(ctx, module, id);
      await noted(ctx, "custom_buttons", "deleted", { id, module, name });
      return { id };
    },
  }),
  defineTool({
    name: "getCustomLinks",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getCustomLinks"),
    access: "read",
    input: z.strictObject(base),
    module: ({ module }) => module,
    run: async ({ ctx }, { module }) => customLinks().list(ctx, module),
  }),
  defineTool({
    name: "createCustomLink",
    ...builderWords("createCustomLink"),
    access: "execute",
    effect: newEffect,
    input: z.strictObject({ ...base, link }),
    module: ({ module }) => module,
    async run({ ctx }, { module, link }) {
      await requireActionPermission(ctx, { configure: "$module" });
      const id = await customLinks().create(ctx, module, link);
      await noted(ctx, "custom_links", "created", { id, module, name: link.name });
      return { id };
    },
  }),
  defineTool({
    name: "updateCustomLink",
    ...builderWords("updateCustomLink"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject({ ...target, revision: revisionInput, link }),
    module: ({ module }) => module,
    async run({ ctx }, { module, id, revision, link }) {
      await requireActionPermission(ctx, { configure: "$module" });
      await customLinks().update(ctx, module, id, revision, link);
      await noted(ctx, "custom_links", "updated", { id, module, name: link.name });
      return { id, revision: revision + 1 };
    },
  }),
  defineTool({
    name: "deleteCustomLinkWithParameterId",
    ...builderWords("deleteCustomLinkWithParameterId"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject(target),
    module: ({ module }) => module,
    async run({ ctx }, { module, id }) {
      await requireActionPermission(ctx, { configure: "$module" });
      const name = await customLinks().remove(ctx, module, id);
      await noted(ctx, "custom_links", "deleted", { id, module, name });
      return { id };
    },
  }),
];
