import type { SettingChange } from "@crm/core/audit-log";
import {
  type CustomizationCommand,
  type CustomizationField,
  type CustomizationService,
  type EffectiveModuleDefinition,
  type LayoutDefinition,
  schemaRevision,
} from "@crm/core/customization";
import { ConflictError, isAppError, NotFoundError, ValidationError } from "@crm/core/errors";
import type { ModuleReadProjection } from "@crm/core/records";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { isMadeModule } from "@crm/core/records/made-modules";
import { sameText } from "@crm/core/text";
import { z } from "zod";
import { getCustomizationService } from "@/lib/customization";
import { isAllowedSettingsModule } from "@/modules/settings-modules/fields-model";
import { customizationChange, customizedNames } from "@/server/audit-log/customization";
import { noteSettings } from "@/server/audit-log/record";
import type { ToolContext } from "../tool";
import { readModule } from "./modules";
import { missingRight } from "./rights";

/** As the instructions of every server say it: by API name. Said once, not in every tool. */
export const moduleName = z.string().min(1).max(60);

export const fieldInput = z.string().min(1).max(120).describe("API name or id.");

/** A module as this person sees it, together with the layout and the definition behind it. */
export interface ModuleSetup {
  shown: ModuleReadProjection;
  effective: EffectiveModuleDefinition;
  layout: LayoutDefinition | undefined;
}

/** Reads a module. What the person may not see is in `effective`, never in an answer. */
export async function readSetup(tools: ToolContext, name: string): Promise<ModuleSetup> {
  const { apiName } = await readModule(tools, name);
  const [shown, effective] = await Promise.all([
    tools.records.getModuleProjection(apiName),
    fixtureCustomizationPort().readEffective(tools.ctx.orgId, apiName),
  ]);
  return { shown, effective, layout: effective.layouts[0] };
}

/** The same for a tool that changes the module: only for whoever may, before anything is read. */
export async function openSetup(tools: ToolContext, name: string) {
  const { apiName } = await readModule(tools, name);
  const service = await getCustomizationService(tools.ctx).prepare();
  if (!service.capabilities(apiName).fields) throw missingRight("moduleCustomization");
  if (!isMadeModule(apiName) && !isAllowedSettingsModule(apiName))
    throw new ValidationError({ module: [`Fields and layout of ${apiName} cannot be changed.`] });
  const setup = await readSetup(tools, apiName);
  const { layout } = setup;
  if (!layout) throw new ValidationError({ module: [`${apiName} has no layout to change.`] });
  return {
    ...setup,
    layout,
    service,
    execute: (command: SetupCommand) =>
      executeSetup(tools, service, apiName, schemaRevision(setup.effective), command),
  };
}

type SetupCommand = { type: CustomizationCommand["type"] } & Record<string, unknown>;

export async function executeSetup(
  { ctx }: ToolContext,
  service: CustomizationService,
  module: string,
  expectedRevision: string,
  command: SetupCommand,
  area: SettingChange["area"] = "modules_fields",
) {
  const body = { expectedRevision, command };
  const before = await customizedNames(ctx.orgId, module);
  const result = await service.execute(module, body, [command.type]).catch((error: unknown) => {
    if (!isAppError(error) || error.code !== "schema_stale") throw error;
    throw new ConflictError(
      `Somebody changed ${module} since it was read, and nothing of this call was saved. Read it again and repeat the call if it still fits.`,
    );
  });
  if (result.addedFields) {
    const names = await customizedNames(ctx.orgId, module);
    await noteSettings(
      ctx,
      ...result.addedFields.map((targetId) => ({
        area,
        module,
        action: "created" as const,
        targetId,
        targetName: names.get(targetId),
      })),
    );
  } else {
    const after = await customizedNames(ctx.orgId, module);
    const change = customizationChange(body, before, after);
    if (change) await noteSettings(ctx, { area, module, ...change });
  }
  return result;
}
export type OpenSetup = Awaited<ReturnType<typeof openSetup>>;

/** The field a person means; one that is hidden from them is not there. */
export function findField({ shown, effective }: ModuleSetup, name: string): CustomizationField {
  const visible = shown.fields.find((field) => field.apiName === name || field.id === name);
  const field = visible && effective.fields.find(({ id }) => id === visible.id);
  if (!field)
    throw new NotFoundError(
      `${shown.apiName} has no field "${name}" that this person may see. getFields gives the API names.`,
    );
  return field;
}

type Section = LayoutDefinition["sections"][number];

/**
 * A section by its id or its name; two of the same name can only be told apart by id. One that this
 * person does not see is not there either.
 */
export function findSection(
  { shown }: Pick<ModuleSetup, "shown">,
  layout: LayoutDefinition,
  name: string,
): Section {
  const visible = new Set(shownSections({ shown, layout }).map(({ id }) => id));
  const sections = layout.sections.filter(({ id }) => visible.has(id));
  const byId = sections.find(({ id }) => id === name);
  if (byId) return byId;
  const [section, other] = sections.filter(({ label }) => sameText(label, name));
  if (section && !other) return section;
  const known = sections.map(({ id, label }) => `"${label}" (${id})`).join(", ");
  throw new ValidationError({
    section: [`${section ? "Several sections are" : "No section is"} called "${name}": ${known}.`],
  });
}

/** The sections as this person sees them: one that holds nothing but hidden fields is left out. */
export function shownSections({ shown, layout }: Pick<ModuleSetup, "shown" | "layout">) {
  const names = new Map(shown.fields.map(({ id, apiName }) => [id, apiName]));
  return (layout?.sections ?? []).flatMap((section) => {
    const columns = section.columns.map((column) => column.flatMap((id) => names.get(id) ?? []));
    const hidden = section.columns.some(({ length }) => length) && !columns.flat().length;
    return hidden ? [] : [{ id: section.id, label: section.label, columns }];
  });
}
