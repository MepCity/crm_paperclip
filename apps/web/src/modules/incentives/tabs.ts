import type { CommissionFilter } from "@crm/core/incentives";
import type { Audience, CommissionState } from "@crm/core/incentives/model";

export const INCENTIVE_TABS = ["mine", "team", "approvals", "payments", "plans"] as const;
export type IncentiveTab = (typeof INCENTIVE_TABS)[number] | "partners";

/** The commissions of partners have no "mine": a partner sees its own in the portal. */
export const PARTNER_TABS = [
  "partners",
  "approvals",
  "payments",
  "plans",
] as const satisfies readonly IncentiveTab[];

export const areaPath = (orgSlug: string, audience: Audience) =>
  `/crm/${orgSlug}/${audience === "partners" ? "partner-commissions" : "incentives"}`;

export const COMMISSION_STATES: readonly CommissionState[] = [
  "collecting",
  "pending",
  "approved",
  "rejected",
  "offset",
];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PARTNER = /^[\w-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The filter an address asks for; whatever it does not know is left out. */
export function filterFrom(
  who: CommissionFilter["who"],
  query: Readonly<Record<string, string | string[] | undefined>>,
): CommissionFilter {
  const text = (name: string, pattern: RegExp) => {
    const value = query[name];
    return typeof value === "string" && pattern.test(value) ? value : undefined;
  };
  return {
    who,
    person: text("person", who === "partners" ? PARTNER : UUID),
    planId: text("plan", UUID),
    state: COMMISSION_STATES.find((state) => state === query.state),
    from: text("from", DAY),
    to: text("to", DAY),
    page: Number(text("page", /^[1-9]\d{0,5}$/) ?? 1),
  };
}

export function addressOf(
  orgSlug: string,
  tab: IncentiveTab,
  { person, planId, state, from, to, page }: Omit<CommissionFilter, "who">,
): string {
  const query = new URLSearchParams({ tab });
  for (const [name, value] of Object.entries({
    person,
    plan: planId,
    state,
    from,
    to,
    page: page && page > 1 ? String(page) : undefined,
  }))
    if (value) query.set(name, value);
  return `${areaPath(orgSlug, tab === "partners" ? "partners" : "users")}?${query}`;
}
