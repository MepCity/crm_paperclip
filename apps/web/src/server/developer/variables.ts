import { type OrgContext, readBoundedBody } from "@crm/core";
import { errorText, ValidationError } from "@crm/core/errors";
import {
  createVariable,
  deleteVariable,
  getVariable,
  listVariables,
  updateVariable,
  type Variable,
  type VariableGroup,
} from "@crm/core/variables";
import type { RoutePermission } from "@/lib/access/route-permission";
import { inWords } from "./problems";

/** The profile gate; the service itself then asks for the administrator profile. */
export const VARIABLES_PERMISSION: RoutePermission = { admin: "manageAutomation" };
const MOST_AT_ONCE = 100;
const WIRE_NAMES = { apiName: "api_name", groupId: "variable_group" };

type Item = Record<string, unknown>;

/** A variable as the REST API of the reference writes it: values are texts. */
const wire = (variable: Variable, group: Omit<VariableGroup, "variables"> | undefined) => ({
  id: variable.id,
  api_name: variable.apiName,
  name: variable.name,
  description: variable.description || null,
  type: variable.type,
  value: variable.value,
  variable_group: group ? { id: group.id, api_name: group.apiName } : null,
});

export async function readVariables(ctx: OrgContext, group?: string) {
  const groups = await listVariables(ctx);
  return {
    variables: groups
      .filter(({ id, apiName }) => !group || group === id || group === apiName)
      .flatMap((entry) => entry.variables.map((variable) => wire(variable, entry))),
  };
}

export async function readVariable(ctx: OrgContext, key: string) {
  const variable = await getVariable(ctx, key);
  const groups = await listVariables(ctx);
  return {
    variables: [
      wire(
        variable,
        groups.find(({ id }) => id === variable.groupId),
      ),
    ],
  };
}

export async function readVariableGroups(ctx: OrgContext) {
  return {
    variable_groups: (await listVariables(ctx)).map(({ id, name, apiName, description }) => ({
      id,
      name,
      api_name: apiName,
      display_label: name,
      description: description || null,
    })),
  };
}

async function itemsOf(request: Request): Promise<Item[]> {
  const refuse = () =>
    new ValidationError({
      variables: [
        errorText("variablesBody", `Send 1 to ${MOST_AT_ONCE} variables in the list "variables".`, {
          max: MOST_AT_ONCE,
        }),
      ],
    });
  const text = await readBoundedBody(request, 1_000_000);
  let body: unknown;
  try {
    body = JSON.parse(text ?? "");
  } catch {
    throw refuse();
  }
  const items = (body as { variables?: unknown } | null)?.variables;
  if (
    !Array.isArray(items) ||
    !items.length ||
    items.length > MOST_AT_ONCE ||
    items.some((item) => typeof item !== "object" || item === null)
  )
    throw refuse();
  return items as Item[];
}

const done = (id: string, message: string) => ({
  code: "SUCCESS",
  status: "success",
  message,
  details: { id },
});

export async function removeVariable(ctx: OrgContext, variable: string) {
  const { id } = await deleteVariable(ctx, variable);
  return { variables: [done(id, "variable deleted")] };
}

/** One after the other; the first that is refused ends the request and those before it stay. */
export async function addVariables(ctx: OrgContext, request: Request) {
  const items = await itemsOf(request);
  const groups = await listVariables(ctx);
  const variables = [];
  for (const item of items) {
    const { id, name } = (item.variable_group ?? {}) as { id?: unknown; name?: unknown };
    const group = groups.find((entry) => entry.id === id || entry.name === name);
    const saved = await inWords(
      createVariable(ctx, {
        name: item.name,
        apiName: item.api_name,
        description: item.description ?? "",
        type: item.type ?? "text",
        groupId: group?.id ?? "",
        value: item.value,
      }),
      WIRE_NAMES,
    );
    variables.push(done(saved.id, "variable added"));
  }
  return { variables };
}

/** Changes what an item names. The type and the group of a variable cannot be changed. */
export async function changeVariables(ctx: OrgContext, request: Request, key?: string) {
  const items = await itemsOf(request);
  const variables = [];
  for (const item of key === undefined ? items : items.slice(0, 1)) {
    const current = await getVariable(ctx, key ?? String(item.id ?? ""));
    const fixed = ["type", "variable_group"].filter((name) => name in item);
    if (fixed.length)
      throw new ValidationError(
        Object.fromEntries(
          fixed.map((name) => [
            name,
            [errorText("variableFixed", "The type and the group of a variable cannot be changed.")],
          ]),
        ),
      );
    const saved = await inWords(
      updateVariable(
        ctx,
        current.id,
        {
          name: item.name ?? current.name,
          apiName: item.api_name ?? current.apiName,
          description: "description" in item ? (item.description ?? "") : current.description,
          inTemplates: current.inTemplates,
          value: "value" in item ? item.value : current.value,
        },
        current.revision,
      ),
      WIRE_NAMES,
    );
    variables.push(done(saved.id, "variable updated"));
  }
  return { variables };
}
