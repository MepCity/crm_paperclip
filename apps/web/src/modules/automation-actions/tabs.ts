import type { RuleAction } from "@crm/core/automation/model";

/** The pages of Actions by their address; the first is the one without an address of its own. */
export const ACTION_TABS = {
  alerts: ["email"],
  tasks: ["create_task"],
  "field-updates": ["field_update"],
  webhooks: ["webhook"],
  functions: ["function"],
  circuits: ["circuit"],
  others: ["notification", "add_tags", "assign_owner"],
  rules: [],
  failures: [],
} as const satisfies Record<string, readonly RuleAction["kind"][]>;
export type ActionTab = keyof typeof ACTION_TABS;

/**
 * The tabs on the screen. The reference CRM has no others, so the rest of `ACTION_TABS` opens
 * only by its address, for the actions that organizations keep there.
 */
export const SHOWN_TABS = ["alerts", "tasks", "field-updates", "webhooks"] as const;

/** What a tab shows besides its actions. */
export type ActionView = "list" | "failures" | "usage";
export const ACTION_VIEWS: Partial<Record<ActionTab, readonly ActionView[]>> = {
  alerts: ["list", "usage"],
  webhooks: ["list", "failures", "usage"],
};

export const isActionTab = (value: string): value is ActionTab => Object.hasOwn(ACTION_TABS, value);

export const tabOf = (kind: RuleAction["kind"]): ActionTab =>
  (Object.keys(ACTION_TABS) as ActionTab[]).find((tab) =>
    (ACTION_TABS[tab] as readonly string[]).includes(kind),
  ) ?? "alerts";
