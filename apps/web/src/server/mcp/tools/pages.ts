import { homeComponentsSchema, homePageInputSchema } from "@crm/core/home-pages";
import { webTabInputSchema } from "@crm/core/web-tabs";
import { z } from "zod";
import { getHomePages } from "@/lib/home-pages";
import { getWebTabs } from "@/lib/web-tabs";
import { defineTool } from "../tool";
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

export const webTabTools = [
  defineTool({
    name: "getWebTabs",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getWebTabs"),
    access: "read",
    input: z.strictObject({}),
    run: async ({ ctx }) => getWebTabs().list(ctx),
  }),
  defineTool({
    name: "postWebTabs",
    ...builderWords("postWebTabs"),
    access: "execute",
    effect: newEffect,
    input: z.strictObject({ tab: webTabInputSchema }),
    async run({ ctx }, { tab }) {
      return noted(ctx, "web_tabs", "created", await getWebTabs().create(ctx, tab));
    },
  }),
  defineTool({
    name: "putWebTabs",
    ...builderWords("putWebTabs"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject({ id: idInput, revision: revisionInput, tab: webTabInputSchema }),
    async run({ ctx }, { id, revision, tab }) {
      return noted(ctx, "web_tabs", "updated", await getWebTabs().update(ctx, id, revision, tab));
    },
  }),
  defineTool({
    name: "deleteWebTabs",
    ...builderWords("deleteWebTabs"),
    access: "execute",
    effect: changeEffect,
    input: idArgs,
    async run({ ctx }, { id }) {
      await getWebTabs().assertUnused(ctx, id);
      await noted(ctx, "web_tabs", "deleted", await getWebTabs().remove(ctx, id));
      return { id };
    },
  }),
];

const page = homePageInputSchema.strict();
const pageId = z.union([idInput, z.literal("manager")]);

export const homePageTools = [
  defineTool({
    name: "getHomePages",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getHomePages"),
    access: "read",
    input: z.strictObject({}),
    async run({ ctx }) {
      return (await getHomePages().list(ctx)).map(({ components, ...row }) => ({
        ...row,
        componentCount: components.length,
      }));
    },
  }),
  defineTool({
    name: "getHomePageById",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getHomePageById"),
    access: "read",
    input: z.strictObject({ id: pageId }),
    run: async ({ ctx }, { id }) => getHomePages().get(ctx, id),
  }),
  defineTool({
    name: "postHomePages",
    ...builderWords("postHomePages"),
    access: "execute",
    effect: newEffect,
    input: z.strictObject({ page }),
    async run({ ctx }, { page }) {
      return noted(ctx, "home_pages", "created", await getHomePages().create(ctx, page));
    },
  }),
  defineTool({
    name: "putHomePages",
    ...builderWords("putHomePages"),
    access: "execute",
    effect: changeEffect,
    input: z
      .strictObject({
        id: pageId,
        revision: revisionInput,
        page: z.union([page, z.strictObject({ components: homeComponentsSchema })]),
      })
      .refine(({ id, page }) => id === "manager" || "name" in page, "Supply all page settings."),
    async run({ ctx }, { id, revision, page }) {
      return noted(
        ctx,
        "home_pages",
        "updated",
        await getHomePages().update(ctx, id, revision, page),
      );
    },
  }),
  defineTool({
    name: "deleteHomePage",
    ...builderWords("deleteHomePage"),
    access: "execute",
    effect: changeEffect,
    input: idArgs,
    async run({ ctx }, { id }) {
      await noted(ctx, "home_pages", "deleted", await getHomePages().remove(ctx, id));
      return { id };
    },
  }),
];
