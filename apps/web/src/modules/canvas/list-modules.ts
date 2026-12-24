/** Which module the entries of a related list belong to. */
const LIST_MODULES: Readonly<Record<string, string>> = {
  notes: "Notes",
  attachments: "Attachments",
  deals: "Deals",
  contacts: "Contacts",
  "reporting-contacts": "Contacts",
  "contact-roles": "Contacts",
  "member-accounts": "Accounts",
  leads: "Leads",
  cases: "Cases",
  solutions: "Solutions",
  quotes: "Quotes",
  invoices: "Invoices",
  "sales-orders": "Sales_Orders",
  "purchase-orders": "Purchase_Orders",
  projects: "Projects",
  products: "Products",
  "price-books": "Price_Books",
  price_books: "Price_Books",
  campaigns: "Campaigns",
  "child-campaigns": "Campaigns",
  "open-tasks": "Tasks",
  "closed-tasks": "Tasks",
  "open-meetings": "Events",
  "closed-meetings": "Events",
  "invited-meetings": "Events",
};

/** Null when the list is not made of the records of one module. */
export const listModule = (id: string): string | null =>
  Object.hasOwn(LIST_MODULES, id) ? (LIST_MODULES[id] ?? null) : null;

/** The lists that lookup fields an organization added put on a page, under the ids they have there. */
export const customListId = (module: string, field: string) => `custom-${module}-${field}`;
export const linkedListId = (module: string, field: string) =>
  `linked-${module}-${field}`.toLowerCase();
export const isMadeList = (id: string) => /^(custom|linked)-/.test(id);
