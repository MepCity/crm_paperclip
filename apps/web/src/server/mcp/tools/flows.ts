import { loggedModule } from "@crm/core/access";
import {
  createKioskSchema,
  type Kiosk,
  kioskDefinitionSchema,
  kioskHeadSchema,
  kioskModulesOf,
} from "@crm/core/kiosks";
import { wizardInputSchema } from "@crm/core/wizards/model";
import { z } from "zod";
import { getKioskSetup } from "@/lib/kiosks";
import { noteSettings } from "@/server/audit-log/record";
import { getWizards } from "@/server/wizards";
import { defineTool, type ToolContext } from "../tool";
import { builderWords } from "../tool-words";
import { brief } from "./brief";
import { moduleName } from "./module-setup";
import {
  changeEffect,
  DEFINITION_ANSWER_LIMIT,
  idArgs,
  idInput,
  newEffect,
  noted,
  revisionInput,
} from "./settings";

const kioskDefinition = brief(
  kioskDefinitionSchema.strict(),
  z.looseObject({}),
  "Graph of screen, decision, action or loop elements. start points to an element ID; null next ends it.",
);
const target = { id: idInput, revision: revisionInput };
const kioskInput = { head: kioskHeadSchema.strict(), definition: kioskDefinition };

async function noteKiosk(
  { ctx }: ToolContext,
  action: "created" | "updated" | "published" | "activated" | "deactivated" | "deleted",
  kiosk: Kiosk,
) {
  const module = await loggedModule(ctx, [kiosk.module, ...kioskModulesOf(kiosk)]);
  await noteSettings(ctx, {
    area: "kiosks",
    action,
    targetId: kiosk.id,
    targetName: kiosk.name,
    ...(module ? { module } : {}),
  });
  return kiosk;
}

export const kioskTools = [
  defineTool({
    name: "getAllKiosks",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getAllKiosks"),
    access: "read",
    input: z.strictObject({}),
    async run({ ctx }) {
      return (await getKioskSetup().list(ctx)).map(({ draft, published, ...row }) => ({
        ...row,
        draft: draft !== null,
        published: published !== null,
      }));
    },
  }),
  defineTool({
    name: "getKiosk",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getKiosk"),
    access: "read",
    input: idArgs,
    run: async ({ ctx }, { id }) => getKioskSetup().get(ctx, id),
  }),
  defineTool({
    name: "createKiosk",
    ...builderWords("createKiosk"),
    access: "execute",
    effect: newEffect,
    input: createKioskSchema
      .extend({
        module: brief(
          createKioskSchema.shape.module,
          moduleName.nullable(),
          "Module API name or null for a standalone kiosk.",
        ),
        definition: kioskDefinition,
      })
      .strict(),
    module: ({ module }) => module ?? undefined,
    async run(tools, { definition, ...input }) {
      return noteKiosk(
        tools,
        "created",
        await getKioskSetup().create(tools.ctx, input, definition),
      );
    },
  }),
  defineTool({
    name: "updateKiosk",
    ...builderWords("updateKiosk"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject({ ...target, ...kioskInput }),
    async run(tools, { id, revision, ...input }) {
      return noteKiosk(
        tools,
        "updated",
        await getKioskSetup().saveDraft(tools.ctx, id, revision, input),
      );
    },
  }),
  defineTool({
    name: "activateKiosk",
    ...builderWords("activateKiosk"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject(target),
    async run(tools, { id, revision }) {
      const setup = getKioskSetup();
      const kiosk = await setup.get(tools.ctx, id);
      const { draft, name, description } = kiosk;
      return draft
        ? noteKiosk(
            tools,
            "published",
            await setup.publish(tools.ctx, id, revision, {
              head: { name, description },
              definition: draft,
            }),
          )
        : noteKiosk(tools, "activated", await setup.setEnabled(tools.ctx, id, true, revision));
    },
  }),
  defineTool({
    name: "deactivateKiosk",
    ...builderWords("deactivateKiosk"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject(target),
    async run(tools, { id, revision }) {
      return noteKiosk(
        tools,
        "deactivated",
        await getKioskSetup().setEnabled(tools.ctx, id, false, revision),
      );
    },
  }),
  defineTool({
    name: "deleteKiosk",
    ...builderWords("deleteKiosk"),
    access: "execute",
    effect: changeEffect,
    input: idArgs,
    async run(tools, { id }) {
      await noteKiosk(tools, "deleted", await getKioskSetup().remove(tools.ctx, id));
      return { id };
    },
  }),
];

const wizard = wizardInputSchema.extend({
  definition: wizardInputSchema.shape.definition.describe(
    "Use a layout ID from getLayouts and include its required fields. home and button links point to screen IDs.",
  ),
});

export const wizardTools = [
  defineTool({
    name: "getAllWizards",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getAllWizards"),
    access: "read",
    input: z.strictObject({}),
    async run({ ctx }) {
      return (await getWizards().list(ctx)).map(({ definition, ...row }) => ({
        ...row,
        screenCount: definition.screens.length,
      }));
    },
  }),
  defineTool({
    name: "getWizardDetails",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getWizardDetails"),
    access: "read",
    input: idArgs,
    run: async ({ ctx }, { id }) => getWizards().get(ctx, id),
  }),
  defineTool({
    name: "createWizard",
    ...builderWords("createWizard"),
    access: "execute",
    effect: newEffect,
    input: wizard,
    module: ({ module }) => module,
    async run({ ctx }, input) {
      return noted(ctx, "wizards", "created", await getWizards().save(ctx, input));
    },
  }),
  defineTool({
    name: "updateWizard",
    ...builderWords("updateWizard"),
    access: "execute",
    effect: changeEffect,
    input: wizard.extend(target),
    module: ({ module }) => module,
    async run({ ctx }, { id, revision, ...input }) {
      return noted(
        ctx,
        "wizards",
        "updated",
        await getWizards().save(ctx, input, { id, revision }),
      );
    },
  }),
  defineTool({
    name: "deleteWizards",
    ...builderWords("deleteWizards"),
    access: "execute",
    effect: changeEffect,
    input: idArgs,
    async run({ ctx }, { id }) {
      await noted(ctx, "wizards", "deleted", await getWizards().remove(ctx, id));
      return { id };
    },
  }),
];
