import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { REPORT_MODULES } from "@crm/core/definitions/report-relations";
import { isAppError, NotFoundError } from "@crm/core/errors";
import {
  type FieldDefinition,
  isSystemGiven,
  type ModuleMetadata,
  subformColumns,
} from "@crm/core/records";
import { systemManagedFields } from "@crm/core/records/fixture/metadata-projection";
import { madeModuleNames } from "@crm/core/records/made";
import { z } from "zod";
import { permissionAllows } from "@/lib/access/route-permission";
import { defineTool, type ToolContext } from "../tool";

export const moduleInput = z
  .string()
  .min(1)
  .max(60)
  .describe('API name from getModules, such as "Leads".');

/** The record service leaves the rights on modules to whoever calls it. */
async function mayView(ctx: OrgContext): Promise<(module: string) => boolean> {
  const access = await getAccessSnapshot(ctx);
  return (module) => permissionAllows(access, { module, action: "view" });
}

/** The module as this person sees it. */
export async function readModule(
  { ctx, records }: ToolContext,
  name: string,
): Promise<ModuleMetadata> {
  try {
    const module = await records.getModule(name);
    if (!(await mayView(ctx))(module.apiName)) throw new NotFoundError();
    return module;
  } catch (error) {
    if (isAppError(error) && error.code === "not_found")
      throw new NotFoundError(
        `There is no module "${name}" that you may see. getModules gives the API names.`,
      );
    throw error;
  }
}

/** Every module this person may see. One that is closed to them is missing, not refused. */
export async function visibleModules({ ctx, records }: ToolContext): Promise<ModuleMetadata[]> {
  const [made, viewable] = await Promise.all([madeModuleNames(ctx), mayView(ctx)]);
  const names = [...REPORT_MODULES, ...made].filter(viewable);
  const found = await Promise.all(
    names.map((name) =>
      records.getModule(name).catch((error: unknown) => {
        if (isAppError(error)) return null;
        throw error;
      }),
    ),
  );
  return found.filter((module) => module !== null);
}

export const getModules = defineTool({
  name: "getModules",
  title: "List modules",
  description:
    "The modules (kinds of records) this person may see, with API name and labels, and who the person is: user id, organization, time zone, today's date. Start here when you do not know the API name of a module.",
  access: "read",
  input: z.strictObject({}),
  async run(tools) {
    const { ctx } = tools;
    const [modules, names, currency] = await Promise.all([
      visibleModules(tools),
      tools.names(),
      tools.records.getHomeCurrency(),
    ]);
    const timeZone = ctx.timeZone ?? "UTC";
    return {
      user: { id: ctx.userId, name: names.get(ctx.userId) ?? "" },
      organization: ctx.orgName,
      time_zone: timeZone,
      today: new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date()),
      home_currency: currency.isoCode,
      modules: modules.map(({ apiName, singularLabel, pluralLabel }) => ({
        module: apiName,
        singular: singularLabel,
        plural: pluralLabel,
      })),
    };
  },
});

const MAX_OPTIONS = 100;

export function describeField(field: FieldDefinition): Record<string, unknown> {
  const targets = field.lookup?.modules ?? (field.lookup ? [field.lookup.module] : []);
  const options = field.picklist ?? [];
  return {
    field: field.apiName,
    label: field.label,
    type: field.dataType,
    ...(field.required ? { required: true } : {}),
    ...(field.readOnly || isSystemGiven(field) ? { read_only: true } : {}),
    ...(field.unique ? { unique: true } : {}),
    ...(field.maxLength ? { max_length: field.maxLength } : {}),
    ...(targets.length ? { leads_to: targets } : {}),
    // A masked value stays masked here, whoever asks.
    ...(field.masked ? { masked: true } : {}),
    ...(options.length
      ? {
          options: options.slice(0, MAX_OPTIONS).map(({ storedValue, displayValue, stage }) =>
            storedValue === displayValue && !stage
              ? storedValue
              : {
                  value: storedValue,
                  ...(storedValue === displayValue ? {} : { label: displayValue }),
                  // Which stages are open is a setting, and their names do not tell it.
                  ...(stage ? { category: stage.category } : {}),
                },
          ),
          ...(options.length > MAX_OPTIONS ? { options_in_all: options.length } : {}),
        }
      : {}),
    ...(field.subform
      ? { max_rows: field.subform.maxRows, columns: subformColumns(field).map(describeField) }
      : {}),
  };
}

export const getFields = defineTool({
  name: "getFields",
  title: "Describe a module",
  description:
    "The fields of one module: API name, label, type, whether required or read-only, the options of pick lists (stages with their category Open, Closed Won or Closed Lost) and the modules a lookup leads to. Fields this person may not see are missing. Use it before you filter, sort or query by a field you have not seen yet.",
  access: "read",
  input: z.strictObject({
    module: moduleInput,
    fields: z
      .array(z.string().max(100))
      .max(200)
      .optional()
      .describe("Only these fields, by API name. Leave it out for all of them."),
  }),
  module: ({ module }) => module,
  async run(tools, input) {
    const { apiName, singularLabel, pluralLabel, fields } = await readModule(tools, input.module);
    // The metadata does not call these read-only, although no value for them is taken.
    const managed = systemManagedFields(apiName);
    const wanted = input.fields && new Set(input.fields);
    return {
      module: apiName,
      singular: singularLabel,
      plural: pluralLabel,
      fields: fields
        .filter((field) => !wanted || wanted.has(field.apiName))
        .map((field) =>
          describeField(managed.has(field.apiName) ? { ...field, readOnly: true } : field),
        ),
    };
  },
});
