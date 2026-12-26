import {
  CLIENT_CODE_LIMITS,
  packWidgetText,
  scriptInputSchema,
  widgetInputSchema,
} from "@crm/core/client-code";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getClientScripts, getWidgets } from "@/lib/client-code";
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

const manage = ({ ctx }: ToolContext) =>
  requireActionPermission(ctx, { admin: "moduleCustomization" });

const files = z
  .array(z.strictObject({ path: z.string().min(1).max(500), content: z.string() }))
  .min(1)
  .max(CLIENT_CODE_LIMITS.widgetFiles);
const widget = widgetInputSchema.strict();
type WidgetSettings = z.output<typeof widget>;
const hostedFiles = ({ widget, files }: { widget: WidgetSettings; files?: unknown }) =>
  widget.hosting === "internal" || files === undefined;

export const widgetTools = [
  defineTool({
    name: "getWidgets",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getWidgets"),
    access: "read",
    input: z.strictObject({}),
    async run(tools) {
      await manage(tools);
      return getWidgets().list(tools.ctx);
    },
  }),
  defineTool({
    name: "postWidgets",
    ...builderWords("postWidgets"),
    access: "execute",
    effect: newEffect,
    input: z
      .strictObject({ widget, files: files.optional() })
      .refine(
        ({ widget, files }) => (widget.hosting === "internal" ? Boolean(files) : !files),
        "Supply files for internal hosting only.",
      ),
    async run(tools, { widget, files }) {
      await manage(tools);
      const saved = await getWidgets().create(tools.ctx, widget, files && packWidgetText(files));
      return noted(tools.ctx, "widgets", "created", saved);
    },
  }),
  defineTool({
    name: "putWidgets",
    ...builderWords("putWidgets"),
    access: "execute",
    effect: changeEffect,
    input: z
      .strictObject({ id: idInput, revision: revisionInput, widget, files: files.optional() })
      .refine(hostedFiles, "Supply files for internal hosting only."),
    async run(tools, { id, revision, widget, files }) {
      await manage(tools);
      const saved = await getWidgets().save(
        tools.ctx,
        id,
        widget,
        revision,
        files && packWidgetText(files),
      );
      return noted(tools.ctx, "widgets", "updated", saved);
    },
  }),
  defineTool({
    name: "deleteWidgets",
    ...builderWords("deleteWidgets"),
    access: "execute",
    effect: changeEffect,
    input: idArgs,
    async run(tools, { id }) {
      await manage(tools);
      const { name } = await getWidgets().remove(tools.ctx, id);
      await noted(tools.ctx, "widgets", "deleted", { id, name });
      return { id };
    },
  }),
];

const script = scriptInputSchema.strict();

export const clientScriptTools = [
  defineTool({
    name: "getClientScripts",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getClientScripts"),
    access: "read",
    input: z.strictObject({}),
    async run(tools) {
      await manage(tools);
      return (await getClientScripts().list(tools.ctx)).map(({ code: _code, ...row }) => row);
    },
  }),
  defineTool({
    name: "getClientScriptCode",
    answerLimit: DEFINITION_ANSWER_LIMIT,
    ...builderWords("getClientScriptCode"),
    access: "read",
    input: idArgs,
    async run(tools, { id }) {
      await manage(tools);
      return getClientScripts().get(tools.ctx, id);
    },
  }),
  defineTool({
    name: "postClientScripts",
    ...builderWords("postClientScripts"),
    access: "execute",
    effect: newEffect,
    input: z.strictObject({ script }),
    module: ({ script }) => script.module || undefined,
    async run(tools, { script }) {
      await manage(tools);
      const saved = await getClientScripts().create(tools.ctx, script);
      return noted(tools.ctx, "client_scripts", "created", saved);
    },
  }),
  defineTool({
    name: "putClientScripts",
    ...builderWords("putClientScripts"),
    access: "execute",
    effect: changeEffect,
    input: z.strictObject({ id: idInput, revision: revisionInput, script }),
    module: ({ script }) => script.module || undefined,
    async run(tools, { id, revision, script }) {
      await manage(tools);
      const saved = await getClientScripts().save(tools.ctx, id, script, revision);
      return noted(tools.ctx, "client_scripts", "updated", saved);
    },
  }),
  defineTool({
    name: "deleteClientScripts",
    ...builderWords("deleteClientScripts"),
    access: "execute",
    effect: changeEffect,
    input: idArgs,
    async run(tools, { id }) {
      await manage(tools);
      await noted(
        tools.ctx,
        "client_scripts",
        "deleted",
        await getClientScripts().remove(tools.ctx, id),
      );
      return { id };
    },
  }),
];
