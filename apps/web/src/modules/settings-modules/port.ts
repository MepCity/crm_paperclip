export type ModuleSummary = {
  apiName: string;
  /** The built-in name, which the interface translates unless the organization gave its own. */
  label: string;
  /** When the organization last changed the module. */
  lastModifiedAt: string | null;
  /** Present for a module whose names, fields and layout can be changed. */
  editor?: { module: string; revision: string };
  /** Present for a module the organization made. */
  made?: {
    hidden: boolean;
    profiles: readonly string[];
    /** Set for a team module; the name is empty for the ready-made teamspace. */
    team?: { teamspace: string };
  };
};

/** The modules of the settings list, in menu order. */
export const LISTED_MODULES = [
  "Home",
  "Workqueue",
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Meetings",
  "Calls",
  "Reports",
  "Analytics",
  "Products",
  "Quotes",
  "Sales Orders",
  "Purchase Orders",
  "Invoices",
  "Feeds",
  "SalesInbox",
  "Campaigns",
  "Vendors",
  "Price Books",
  "Cases",
  "Solutions",
  "Documents",
  "Forecasts",
  "Visits",
  "Social",
  "Google Ads",
  "My Jobs",
  "Services",
  "Appointments",
  "Partner Companies",
  "Partner Contacts",
  "Deal Registrations",
  "Projects",
] as const;
