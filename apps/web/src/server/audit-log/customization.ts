import type { SettingChange } from "@crm/core/audit-log";
import type { LayoutSaveCommand, LayoutSaveResult } from "@crm/core/customization";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";

type Named = ReadonlyMap<string, string>;
type Action = SettingChange["action"];

/** Fields and rules of a module by id, as an administrator knows them. */
export async function customizedNames(orgId: string, module: string): Promise<Named> {
  const definition = await fixtureCustomizationPort().readEffective(orgId, module);
  return new Map([
    ...definition.fields.map((field) => [field.id, field.label] as const),
    ...definition.validationRules.map((rule) => [rule.id, rule.message] as const),
    ...definition.layoutRules.map((rule) => [rule.id, rule.name] as const),
    ...definition.fieldDependencies.map(({ id, parent, child }) => {
      const label = (field: string) =>
        definition.fields.find((candidate) => candidate.id === field)?.label ?? field;
      return [id, `${label(parent)} → ${label(child)}`] as const;
    }),
  ]);
}

function actionOf(type: string, active: unknown, known: boolean): Action {
  const verb = type.split(".")[1];
  if (verb === "activate") return active ? "activated" : "deactivated";
  if (verb === "retire" || verb === "delete") return "deleted";
  if (verb === "restore") return "restored";
  if (type === "businessCard.save") return "updated";
  if (verb === "create" || (verb === "save" && !known)) return "created";
  return "updated";
}

/** What a customization command did; its own words name things only by id. */
export function customizationChange(
  body: unknown,
  before: Named,
  after: Named,
): Pick<SettingChange, "action" | "targetId" | "targetName"> | null {
  const command = (body as { command?: Record<string, unknown> } | null)?.command;
  if (typeof command?.type !== "string") return null;
  const id = command.fieldId ?? command.ruleId ?? command.listId;
  const known = typeof id === "string" ? id : null;
  const action = actionOf(command.type, command.active, known !== null);
  // A created field or rule is the one that was not there before.
  const targetId =
    known ?? (action === "created" ? [...after.keys()].find((key) => !before.has(key)) : undefined);
  return {
    action,
    targetId,
    targetName: targetId ? (after.get(targetId) ?? before.get(targetId)) : null,
  };
}

/** The successful batch supplies real ids, independent of any concurrent settings request. */
export function layoutSaveChanges(
  body: unknown,
  result: unknown,
  before: Named,
): Pick<SettingChange, "action" | "targetId" | "targetName">[] | null {
  const command = (body as { command?: LayoutSaveCommand } | null)?.command;
  const saved = (result as { savedLayout?: LayoutSaveResult } | null)?.savedLayout;
  if (command?.type !== "layout.save" || !saved) return null;
  const after = new Map(saved.fields.map(({ id, label }) => [id, label]));
  const field = (action: Action, targetId: string) => ({
    action,
    targetId,
    targetName: after.get(targetId) ?? before.get(targetId) ?? null,
  });
  return [
    { action: "updated", targetId: saved.layout.id, targetName: saved.layout.label },
    ...command.create.flatMap(({ tempId }) => {
      const id = saved.created[tempId];
      return id ? [field("created", id)] : [];
    }),
    ...command.patch.map(({ fieldId }) => field("updated", fieldId)),
    ...command.retire.map((id) => field("deleted", id)),
    ...(command.restore ?? []).map((id) => field("restored", id)),
  ];
}
