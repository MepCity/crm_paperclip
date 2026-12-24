import {
  type ActionItem,
  actionProblem,
  type RuleBranch,
  type RuleTrigger,
} from "@crm/core/automation";
import { ValidationError } from "@crm/core/errors";
import { type Comparator, type FieldDefinition, sameValue } from "@crm/core/records";
import { criteriaFit } from "@crm/core/records/criteria-fit";
import type { EditorChoices } from "@/modules/automation-rules/types";

/**
 * What the page prevents by offering a choice: names of fields that are not there, and values no
 * record can ever hold. A rule with one of them would be stored and never do anything.
 */

type Row = NonNullable<RuleBranch["criteria"]>["rows"][number];
interface Rule {
  trigger?: RuleTrigger;
  branches: readonly RuleBranch[];
}

const FEW = 30;
const isEmptiness = (comparator: Comparator) =>
  comparator === "is_empty" || comparator === "is_not_empty";

export const everyAction = (branches: readonly RuleBranch[]): ActionItem[] =>
  branches.flatMap(({ actions, scheduled }) => [
    ...actions,
    ...scheduled.flatMap((block) => block.actions),
  ]);

/** The conditions a field takes, for a model that chose another one. */
function conditionHelp(dataType: string): string {
  if (dataType === "date" || dataType === "datetime")
    return "equal, not_equal, less_than or greater_than with a day as YYYY-MM-DD, or between with two of them, the earlier one first";
  if (["integer", "double", "currency", "bigint"].includes(dataType))
    return "equal, not_equal, less_than, less_equal, greater_than or greater_equal with a number, or between with two of them, the smaller one first";
  if (dataType === "boolean") return "equal with true or false";
  if (dataType.includes("picklist")) return "equal or not_equal with stored values";
  if (dataType === "ownerlookup") return "equal or not_equal with a list of user ids";
  if (dataType.endsWith("lookup")) return "equal or not_equal with the name or id of a record";
  return "equal, not_equal, contains, not_contains, starts_with or ends_with with a text";
}

/** What a field update takes. */
function valueHelp({ dataType, lookup, maxLength }: FieldDefinition): string {
  if (dataType === "date") return "a day as YYYY-MM-DD";
  if (dataType === "datetime") return "a moment as 2026-01-31T09:00:00+03:00";
  if (dataType === "integer") return "a whole number";
  if (dataType === "double" || dataType === "currency") return "a number";
  if (dataType === "bigint") return 'digits as a text, "123"';
  if (dataType === "boolean") return "true or false";
  if (dataType === "multiselectpicklist") return "a list of stored values";
  if (dataType === "lookup")
    return `a record as {"id":"…","module":"${lookup?.modules?.join(" or ") ?? lookup?.module}"}`;
  return `a text${maxLength ? ` of at most ${maxLength} characters` : ""}`;
}

export function ruleCheck({ module, fields, users }: EditorChoices) {
  const byName = new Map(fields.map((field) => [field.apiName, field]));
  const missing = (name: string) =>
    `${module} has no field "${name}" that this person may see. getFields gives the API names.`;

  /** A value that is none of the choices of a pick list or no member of the organization. */
  const unknownValue = (
    { apiName, dataType, picklist = [] }: FieldDefinition,
    value: unknown,
  ): string | null => {
    const given = (Array.isArray(value) ? value : [value]).filter((one) => one !== null);
    if (dataType === "ownerlookup") {
      const wrong = given.find((one) => !users.some(({ id }) => id === one));
      return wrong === undefined
        ? null
        : `There is no user "${wrong}" for ${apiName}. getWorkflowConfigurations gives the ids.`;
    }
    if (!dataType.includes("picklist")) return null;
    const wrong = given.find((one) => !picklist.some(({ storedValue }) => storedValue === one));
    if (wrong === undefined) return null;
    const known = picklist.slice(0, FEW).map(({ storedValue }) => storedValue);
    const more = picklist.length > FEW ? " and more, see getFields" : "";
    return `"${wrong}" is no stored value of ${apiName}: ${known.join(", ")}${more}.`;
  };

  const condition = (row: Row): string | null => {
    const field = byName.get(row.field);
    if (!field) return missing(row.field);
    const wrong = isEmptiness(row.comparator) ? null : unknownValue(field, row.value);
    if (wrong) return wrong;
    return criteriaFit(row, fields)
      ? null
      : `The condition on ${row.field} (${field.dataType}) does not fit. It takes ${conditionHelp(field.dataType)}; is_empty and is_not_empty without a value.`;
  };

  const watched = ({ field: name, to }: { field: string; to?: unknown }): string | null => {
    const field = byName.get(name);
    if (!field) return missing(name);
    return to === undefined ? null : unknownValue(field, to);
  };

  const action = (one: ActionItem): string | null => {
    if (one.kind === "field_update") {
      const field = byName.get(one.field);
      if (!field) return missing(one.field);
      const wrong = one.value === "" ? null : unknownValue(field, one.value);
      if (wrong) return wrong;
      const problem = actionProblem(one, byName);
      if (problem === "field")
        return `${one.field} cannot be set by a rule. getWorkflowConfigurations gives fields_to_set.`;
      return problem === "value"
        ? `${one.field} (${field.dataType}) takes ${valueHelp(field)}.`
        : null;
    }
    if (one.kind === "webhook") {
      const name = one.fields.find((given) => !byName.has(given));
      return name === undefined ? null : missing(name);
    }
    const texts =
      one.kind === "create_task"
        ? [one.subject, one.description]
        : one.kind === "notification"
          ? [one.message]
          : one.kind === "email"
            ? [one.subject, one.body]
            : [];
    // An unknown name in a text would leave a gap that nobody notices.
    const names = [...texts.join("\n").matchAll(/\$\{([\w.]+)\}/g)].map(([, name = ""]) => name);
    const name = names.find((given) => !byName.has(given));
    return name === undefined ? null : `In a text: ${missing(name)}`;
  };

  const refuse = (problems: Record<string, string[]>) => {
    if (Object.keys(problems).length)
      throw new ValidationError(problems, "The CRM did not accept this. Change these parts:");
  };

  return {
    /** `before` is the rule that is changed: what it holds already may stay as it is. */
    rule({ trigger, branches }: Rule, before?: Rule): void {
      const kept: readonly unknown[] = [
        ...(before?.branches ?? []).flatMap(({ criteria }) => criteria?.rows ?? []),
        ...everyAction(before?.branches ?? []),
        ...(before?.trigger?.kind === "field" ? before.trigger.fields : []),
      ];
      const problems: Record<string, string[]> = {};
      const check = <T>(place: string, items: readonly T[], of: (item: T) => string | null) => {
        for (const [index, item] of items.entries()) {
          const problem = kept.some((old) => sameValue(old, item)) ? null : of(item);
          if (problem) problems[`${place}.${index}`] = [problem];
        }
      };
      if (trigger?.kind === "field") check("trigger.fields", trigger.fields, watched);
      branches.forEach(({ criteria, actions, scheduled }, index) => {
        const at = `branches.${index}`;
        check(`${at}.when.conditions`, criteria?.rows ?? [], condition);
        check(`${at}.actions`, actions, action);
        scheduled.forEach((block, position) => {
          check(`${at}.scheduled.${position}.actions`, block.actions, action);
        });
      });
      refuse(problems);
    },
    /** An action kept by itself. */
    action(next: ActionItem, before?: ActionItem): void {
      const problem = sameValue(next, before) ? null : action(next);
      refuse(problem ? { action: [problem] } : {});
    },
  };
}
