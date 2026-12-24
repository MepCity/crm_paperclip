import type { ViewCategory } from "@crm/core/records";
import type { MessageKey } from "@/i18n/catalogs";

/** The sections views are listed in, in their order. */
export const VIEW_GROUPS = [
  { id: "created", category: "created_by_me", heading: "records.chrome.createdByMe" },
  { id: "shared", category: "shared_with_me", heading: "records.chrome.sharedWithMe" },
  { id: "public", category: "public_views", heading: "records.chrome.publicViews" },
  { id: "others", category: "other_users_views", heading: "records.chrome.otherUsersViews" },
] as const satisfies readonly { id: string; category: ViewCategory; heading: MessageKey }[];

/** A ready-made view is everybody's. */
export const viewCategoryOf = (view: { category?: ViewCategory }): ViewCategory =>
  view.category ?? "public_views";
