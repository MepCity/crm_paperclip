"use client";

import { useMemo } from "react";
import { english, type MessageKey } from "./catalogs";
import { useUiTranslations } from "./client-provider";

/** Explicit presentation map; IDs, routes and customized/unknown labels stay verbatim. */
const keys: Record<string, keyof typeof english.shell> = {
  home: "home",
  workqueue: "workqueue",
  reports: "reports",
  analytics: "analytics",
  teamspace: "teamspace",
  sales: "sales",
  activities: "activities",
  integrations: "integrations",
  leads: "leads",
  contacts: "contacts",
  accounts: "accounts",
  deals: "deals",
  tasks: "tasks",
  meetings: "meetings",
  calls: "calls",
  campaigns: "campaigns",
  solutions: "solutions",
  cases: "cases",
  products: "products",
  quotes: "quotes",
  invoices: "invoices",
  "price-books": "price-books",
  "sales-orders": "sales-orders",
  "purchase-orders": "purchase-orders",
  vendors: "vendors",
  documents: "documents",
  visits: "visits",
  social: "social",
  "my-jobs": "my-jobs",
  feeds: "feeds",
  general: "general",
  members: "members",
  users: "users",
  "personal-settings": "personal-settings",
  "company-details": "company-details",
  currencies: "currencies",
  taxes: "taxes",
  "calendar-booking": "calendar-booking",
  email: "email",
  webforms: "webforms",
  portals: "portals",
  "import-history": "import-history",
  "export-history": "export-history",
  "modules-and-fields": "modules-and-fields",
  "workflow-rules": "workflow-rules",
  "assignment-rules": "assignment-rules",
  "scoring-rules": "scoring-rules",
  "approval-processes": "approval-processes",
  "review-processes": "review-processes",
  cadences: "cadences",
  profiles: "profiles",
  "login-history": "login-history",
  "audit-log": "audit-log",
  roles: "roles",
  "field-permissions": "field-permissions",
  "Users and Control": "usersAndControl",
  Leads: "lead",
  Contacts: "contact",
  Accounts: "account",
  Deals: "deal",
  Tasks: "task",
  Events: "meeting",
  Meetings: "meeting",
  Calls: "call",
  Campaigns: "campaign",
  Solutions: "solution",
  Cases: "case",
  Products: "product",
  Quotes: "quote",
  Invoices: "invoice",
  Vendors: "vendor",
  Price_Books: "priceBook",
  Sales_Orders: "salesOrder",
  Purchase_Orders: "purchaseOrder",
};
export function useShellLabel() {
  const t = useUiTranslations();
  // Stable until the language changes, so it can sit in effect and memo dependencies.
  return useMemo(
    () => (id: string, label: string) => {
      const key = keys[id];
      return key && english.shell[key] === label ? t(`shell.${key}` as MessageKey) : label;
    },
    [t],
  );
}
