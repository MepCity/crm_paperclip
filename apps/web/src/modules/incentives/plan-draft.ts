import type { PlanChoices } from "@crm/core/incentives";
import {
  EVENT_WHEN,
  ITEM_FIELDS,
  isEarnerField,
  type PlanInput,
  partnerPaths,
} from "@crm/core/incentives/model";
import { EMPTY_STRUCTURE } from "./structure-editor";

const fieldsOf = (choices: PlanChoices, module: string) =>
  choices.modules.find((one) => one.module === module)?.fields ?? [];

/** The questions about a module, from the start: its fields are not those of another one. */
export function eventOf(
  choices: PlanChoices,
  module: string,
  basis: PlanInput["basis"],
): PlanInput["event"] {
  const fields = fieldsOf(choices, module);
  const amounts = fields.filter(({ dataType }) => dataType === "currency");
  return {
    module,
    when: EVENT_WHEN[0],
    criteria: null,
    dateField: null,
    recipientField: choices.partners
      ? (partnerPaths(fields)[0] ?? "")
      : ((fields.find(({ apiName }) => apiName === "Owner") ?? fields.find(isEarnerField))
          ?.apiName ?? ""),
    amountField:
      (
        amounts.find(({ apiName }) => apiName === "Amount" || apiName === "Grand_Total") ??
        amounts[0]
      )?.apiName ?? null,
    itemsField: basis === "items" ? (ITEM_FIELDS[module] ?? null) : null,
    itemAmount: "Total_After_Discount",
  };
}

const nextYear = (day: string) => {
  const last = new Date(`${Number(day.slice(0, 4)) + 1}${day.slice(4)}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() - 1);
  return last.toISOString().slice(0, 10);
};

export function newPlan(choices: PlanChoices): PlanInput {
  const module =
    (choices.modules.find((one) => one.module === "Deals") ?? choices.modules[0])?.module ?? "";
  return {
    name: "",
    code: "",
    description: "",
    type: "transaction",
    basis: "total",
    event: eventOf(choices, module, "total"),
    adjustment: {
      days: 90,
      from: "event",
      clawback: { kind: "unmet" },
      clawbackApproval: true,
    },
    quota: null,
    sets: [{ name: "", products: null, structure: EMPTY_STRUCTURE }],
    recipients: [],
    ...(choices.partners
      ? {
          partners: {
            kind: "program" as const,
            programId: choices.partners.programs[0]?.id ?? "",
            tiers: [],
          },
        }
      : {}),
    approval: { steps: [], method: "all", order: "sequential", allowSelf: false },
    from: choices.today,
    to: nextYear(choices.today),
  };
}

/** The first two questions decide what the others are about. */
export function withKind(
  plan: PlanInput,
  { type, basis }: Pick<PlanInput, "type" | "basis">,
  choices: PlanChoices,
): PlanInput {
  const items = choices.modules.filter(({ module }) => ITEM_FIELDS[module]);
  const module =
    basis === "items" && !ITEM_FIELDS[plan.event.module]
      ? ((items.find((one) => one.module === "Invoices") ?? items[0])?.module ?? plan.event.module)
      : plan.event.module;
  const sets = plan.sets.map((set) => ({
    ...set,
    ...(basis === "total" ? { name: "", products: null } : {}),
  }));
  return {
    ...plan,
    type,
    basis,
    event:
      module === plan.event.module
        ? {
            ...plan.event,
            itemsField: basis === "items" ? (ITEM_FIELDS[module] ?? null) : null,
          }
        : eventOf(choices, module, basis),
    quota:
      type === "quota"
        ? (plan.quota ?? {
            period: "quarter",
            measure: "amount",
            target: { kind: "fixed", amount: null },
          })
        : null,
    sets: type === "quota" || basis === "total" ? sets.slice(0, 1) : sets,
  };
}
