"use client";

import { useMemo } from "react";
import { english, type MessageKey } from "./catalogs";
import { useUiTranslations } from "./client-provider";

/** Explicit presentation map; IDs, routes and customized/unknown labels stay verbatim. */
export const shellLabelKeys: Record<string, keyof typeof english.shell> = {
  home: "home",
  workqueue: "workqueue",
  "my-requests": "my-requests",
  motivator: "motivator",
  incentives: "incentives",
  "partner-commissions": "partner-commissions",
  reports: "reports",
  analytics: "analytics",
  mcp: "mcp",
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
  services: "services",
  appointments: "appointments",
  "partner-companies": "partner-companies",
  "partner-contacts": "partner-contacts",
  "deal-registrations": "deal-registrations",
  projects: "projects",
  forecasts: "forecasts",
  abm: "abm",
  documents: "documents",
  visits: "visits",
  social: "social",
  "my-jobs": "my-jobs",
  feeds: "feeds",
  email: "email",
  "partner-programs": "partner-programs",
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
  Services__s: "service",
  Appointments__s: "appointment",
  Partner_Companies: "partnerCompany",
  Partner_Contacts: "partnerContact",
  Deal_Registrations: "dealRegistration",
  Projects: "project",
  Sales_Orders: "salesOrder",
  Purchase_Orders: "purchaseOrder",
};
export function useShellLabel() {
  const t = useUiTranslations();
  // Stable until the language changes, so it can sit in effect and memo dependencies.
  return useMemo(
    () => (id: string, label: string) => {
      const key = shellLabelKeys[id];
      return key && english.shell[key] === label ? t(`shell.${key}` as MessageKey) : label;
    },
    [t],
  );
}
