import type { DashboardListItem } from "./port";

export const CATEGORIES = ["all", "favorites", "mine", "shared", "public", "others"] as const;
export type Category = (typeof CATEGORIES)[number];

export function inCategory(item: DashboardListItem, category: Category, userId: string): boolean {
  const mine = item.createdBy?.id === userId;
  if (category === "favorites") return item.favorite;
  if (category === "mine") return mine;
  if (category === "public") return item.access === "everyone";
  if (category === "shared") return !mine && item.access === "selected";
  if (category === "others") return !mine && item.createdBy !== null && item.access === "private";
  return true;
}
