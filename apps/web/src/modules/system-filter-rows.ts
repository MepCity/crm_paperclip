import type { FilterGroup, FilterItem } from "@/components/records/list/filter-panel";
import { systemFilterProps } from "./system-filter-props";

const common = [
  "Untouched Records",
  "Touched Records",
  "Record Action",
  "Locked",
  "Related Records Action",
] as const;
/** Modules whose records keep no lock filter. */
const unlocked = common.filter((label) => label !== "Locked");
const EMAIL = "Latest Email Status";

/**
 * The "System Defined Filters" of each module's list, as the reference offers them. The panel
 * sorts them by the name on screen.
 */
export const SYSTEM_FILTERS: Readonly<Record<string, readonly string[]>> = {
  Leads: ["Activities", "Campaigns", "Cadences", EMAIL, ...common],
  Contacts: ["Activities", "Campaigns", "Cadences", EMAIL, ...common],
  Accounts: ["Cadences", ...common],
  Deals: ["Activities", "Cadences", EMAIL, ...common],
  Campaigns: unlocked,
  Tasks: common,
  Events: unlocked,
  Calls: unlocked,
  Products: common,
  Quotes: ["Cadences", ...common],
  Sales_Orders: common,
  Purchase_Orders: common,
  Invoices: common,
  Vendors: ["Cadences", EMAIL, ...common],
  Price_Books: common,
  Cases: [EMAIL, ...common],
  Solutions: common,
  Services__s: common,
  Appointments__s: common,
};
const made = ["Activities", "Cadences", EMAIL, ...common];

export const systemFiltersOf = (module: string): readonly string[] =>
  SYSTEM_FILTERS[module] ?? (/^CustomModule\d+$/.test(module) ? made : common);

/**
 * Gives the system group of a list the rows of the table. A row its module cannot answer yet
 * stays visible and closed, so nobody expects a filter that would find nothing.
 */
export function withSystemRows(module: string, groups: readonly FilterGroup[]): FilterGroup[] {
  return groups.map((group) => {
    if (group.id !== "system") return group;
    const known = new Map(group.items.map((item) => [item.label, item]));
    const items = systemFiltersOf(module).map((label): FilterItem => {
      const own = known.get(label);
      if (own?.systemEditor) return own;
      const props = systemFilterProps(label, module);
      const id = own?.id ?? `system-${label.toLowerCase().replaceAll(" ", "-")}`;
      return { id, label, ...(props ?? { laterModule: "M10" as const }) };
    });
    return { ...group, items };
  });
}
